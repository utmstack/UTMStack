package serv

import (
	"context"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/kardianos/service"

	collectorpkg "github.com/utmstack/UTMStack/collectors/forwarder/collector"
	"github.com/utmstack/UTMStack/collectors/forwarder/config"
	"github.com/utmstack/UTMStack/collectors/forwarder/upstream"
	"github.com/utmstack/UTMStack/collectors/forwarder/utils"
	"github.com/utmstack/UTMStack/shared/svc"
	"google.golang.org/grpc/metadata"
)

const shutdownTimeout = 30 * time.Second

type program struct {
	cancel context.CancelFunc
	wg     sync.WaitGroup
	mu     sync.Mutex
}

func (p *program) Start(_ service.Service) error {
	go p.run()
	return nil
}

func (p *program) Stop(_ service.Service) error {
	utils.Logger.Info("Stopping UTMStack Forwarder...")

	p.mu.Lock()
	cancel := p.cancel
	p.mu.Unlock()

	if cancel != nil {
		cancel()
	}

	done := make(chan struct{})
	go func() {
		p.wg.Wait()
		close(done)
	}()

	select {
	case <-done:
		utils.Logger.Info("All goroutines stopped gracefully")
	case <-time.After(shutdownTimeout):
		utils.Logger.ErrorF("Shutdown timeout after %v", shutdownTimeout)
	}

	collectorpkg.StopAll()
	utils.Logger.Info("UTMStack Forwarder stopped")
	return nil
}

func (p *program) goSafe(name string, fn func()) {
	p.wg.Add(1)
	go func() {
		defer p.wg.Done()
		defer func() {
			if r := recover(); r != nil {
				utils.Logger.ErrorF("panic in %s: %v", name, r)
			}
		}()
		fn()
	}()
}

// setupCrashOutput redirects unrecovered Go runtime crash/panic traces to a
// dedicated crash log next to CollectorLogFile so fatal exits under Windows SCM
// (which discards stderr) leave actionable stack traces on disk.
func setupCrashOutput(logFile string) error {
	logDir := filepath.Dir(logFile)
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return err
	}
	crashPath := filepath.Join(logDir, "utmstack_forwarder_crash.log")
	f, err := os.OpenFile(crashPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	return debug.SetCrashOutput(f, debug.CrashOptions{})
}

func (p *program) run() {
	utils.InitLogger(config.CollectorLogFile)
	if err := setupCrashOutput(config.CollectorLogFile); err != nil {
		utils.Logger.ErrorF("warning setting up crash output log: %v", err)
	}
	if err := svc.EnsureRecovery(GetConfigServ().Name); err != nil {
		utils.Logger.ErrorF("warning configuring service recovery: %v", err)
	}

	cnf, err := config.GetCurrentConfig()
	if err != nil {
		utils.Logger.Fatal("error getting config: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	p.mu.Lock()
	p.cancel = cancel
	p.mu.Unlock()

	ctx = metadata.AppendToOutgoingContext(ctx, "key", cnf.CollectorKey)
	ctx = metadata.AppendToOutgoingContext(ctx, "id", strconv.Itoa(int(cnf.CollectorID)))
	ctx = metadata.AppendToOutgoingContext(ctx, "type", "collector")

	p.goSafe("StartPing", func() {
		upstream.StartPing(cnf, ctx)
	})
	p.goSafe("StartCollectorConfigStream", func() {
		upstream.StartCollectorConfigStream(cnf, ctx)
	})
	p.goSafe("ProcessLogs", func() {
		logProcessor, err := upstream.GetLogProcessor()
		if err != nil {
			utils.Logger.ErrorF("error initializing log processor: %v", err)
			return
		}
		logProcessor.ProcessLogs(cnf, ctx)
	})

	if err := collectorpkg.SyncCollectorConfig(); err != nil {
		utils.Logger.ErrorF("error syncing collector config: %v", err)
	}

	collectorpkg.StartAll(ctx)

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-signals:
		utils.Logger.Info("Received signal: %v", sig)
	case <-ctx.Done():
		utils.Logger.Info("Context cancelled")
	}
}
