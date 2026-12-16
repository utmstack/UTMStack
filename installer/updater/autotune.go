package updater

import (
	"strconv"
	"strings"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/docker"
	"github.com/utmstack/UTMStack/installer/system"
	"github.com/utmstack/UTMStack/installer/utils"
)

const (
	autoTuneSampleEvery = time.Minute
	autoTuneCheckEvery  = 10 * time.Minute
	// autoTuneCooldown is the least time between two redeployments. A redeploy restarts the stack, so
	// the tuner must not turn one bad hour into a loop of them.
	autoTuneCooldown = 6 * time.Hour
)

type autoTuneState struct {
	LastApplied time.Time `json:"lastApplied"`
}

type memSample struct {
	usedMB, limitMB int
}

// autoTuner watches how much memory each service uses against what it was given, and when one is
// killed for going over, or stays at its limit, raises what it gets and balances again. It also follows
// a host whose memory was resized, which the allocation made at install time cannot. It does nothing
// unless the autotune.on file exists next to the memory allocation.
type autoTuner struct {
	peak      map[string]int
	high      map[string]int
	oom       map[string]int
	limit     map[string]int
	lastEvent time.Time
}

func newAutoTuner() *autoTuner {
	t := &autoTuner{lastEvent: time.Now()}
	t.reset()
	return t
}

func (t *autoTuner) reset() {
	t.peak = map[string]int{}
	t.high = map[string]int{}
	t.oom = map[string]int{}
	t.limit = map[string]int{}
}

func autoTuneEnabled() bool {
	return utils.CheckIfPathExist(config.AutoTuneOnPath)
}

// StartAutoTune runs the tuner for as long as the updater lives.
func StartAutoTune() {
	// Loads the service list the container names are matched against.
	docker.GetStackConfig()

	t := newAutoTuner()
	sample := time.NewTicker(autoTuneSampleEvery)
	check := time.NewTicker(autoTuneCheckEvery)
	defer sample.Stop()
	defer check.Stop()

	for {
		select {
		case <-sample.C:
			if autoTuneEnabled() {
				t.sample()
			}
		case <-check.C:
			if autoTuneEnabled() {
				t.evaluate()
			}
		}
	}
}

func (t *autoTuner) sample() {
	lines, err := utils.RunCmdWithOutput("docker", "stats", "--no-stream", "--format", "{{.Name}}|{{.MemUsage}}")
	if err != nil {
		return
	}

	seen := map[string]bool{}
	for _, line := range lines {
		name, usage, ok := strings.Cut(line, "|")
		if !ok {
			continue
		}
		svc := serviceOfContainer(name)
		s, ok := parseMemUsage(usage)
		if svc == "" || !ok || s.limitMB == 0 {
			continue
		}

		// The two event processor containers share one allocation: judge the busier one.
		if seen[svc] && s.usedMB <= t.peak[svc] {
			continue
		}
		seen[svc] = true

		if s.usedMB > t.peak[svc] {
			t.peak[svc] = s.usedMB
		}
		t.limit[svc] = s.limitMB

		if float64(s.usedMB) >= float64(s.limitMB)*system.PressureThreshold(svc) {
			t.high[svc]++
		} else {
			t.high[svc] = 0
		}
	}

	t.collectKills()
}

func (t *autoTuner) collectKills() {
	now := time.Now()
	lines, err := utils.RunCmdWithOutput("docker", "events",
		"--since", t.lastEvent.Format(time.RFC3339), "--until", now.Format(time.RFC3339),
		"--filter", "type=container", "--filter", "event=oom",
		"--format", "{{.Actor.Attributes.name}}")
	t.lastEvent = now
	if err != nil {
		return
	}
	for _, name := range lines {
		if svc := serviceOfContainer(name); svc != "" {
			t.oom[svc]++
		}
	}
}

func (t *autoTuner) evaluate() {
	defer t.reset()

	if p, err := GetPendingUpdate(); err != nil || p != nil {
		return
	}

	var state autoTuneState
	_ = utils.ReadJson(config.AutoTuneStatePath, &state)
	if time.Since(state.LastApplied) < autoTuneCooldown {
		return
	}

	obs := make(map[string]system.Observation, len(t.peak))
	for svc, peak := range t.peak {
		obs[svc] = system.Observation{PeakMB: peak, LimitMB: t.limit[svc], OOMKills: t.oom[svc], HighSamples: t.high[svc]}
	}
	for svc, n := range t.oom {
		if _, ok := obs[svc]; !ok {
			obs[svc] = system.Observation{OOMKills: n}
		}
	}

	changed, reasons, err := docker.Retune(obs)
	if err != nil {
		config.Logger().ErrorF("auto-tune: cannot rebalance memory (%s): %v", strings.Join(reasons, "; "), err)
		return
	}
	if !changed {
		return
	}

	config.Logger().Info("auto-tune: rebalancing memory: %s", strings.Join(reasons, "; "))

	version, err := GetVersion()
	if err != nil {
		config.Logger().ErrorF("auto-tune: cannot read the version to redeploy: %v", err)
		return
	}
	if err := docker.StackUP(version.Version); err != nil {
		config.Logger().ErrorF("auto-tune: redeploy failed: %v", err)
		return
	}

	state.LastApplied = time.Now()
	if err := utils.WriteJSON(config.AutoTuneStatePath, state); err != nil {
		config.Logger().ErrorF("auto-tune: cannot record the redeploy: %v", err)
	}
	config.Logger().Info("auto-tune: memory limits applied")
}

// serviceOfContainer maps a swarm container name (utmstack_clickhouse.1.xyz) to the service name used in
// the memory allocation.
func serviceOfContainer(name string) string {
	name = strings.TrimPrefix(name, "utmstack_")
	svc, _, _ := strings.Cut(name, ".")
	if strings.HasPrefix(svc, "event-processor") {
		return "event-processor"
	}
	for _, known := range docker.Services {
		if known.Name == svc {
			return svc
		}
	}
	return ""
}

// parseMemUsage reads docker's "2.387GiB / 12GiB".
func parseMemUsage(s string) (memSample, bool) {
	used, limit, ok := strings.Cut(s, "/")
	if !ok {
		return memSample{}, false
	}
	u, ok1 := toMB(used)
	l, ok2 := toMB(limit)
	return memSample{usedMB: u, limitMB: l}, ok1 && ok2
}

func toMB(s string) (int, bool) {
	s = strings.TrimSpace(s)
	units := []struct {
		suffix string
		mb     float64
	}{{"GiB", 1024}, {"MiB", 1}, {"KiB", 1.0 / 1024}, {"GB", 1000}, {"MB", 1}, {"kB", 1.0 / 1000}, {"B", 1.0 / (1024 * 1024)}}
	for _, u := range units {
		if strings.HasSuffix(s, u.suffix) {
			n, err := strconv.ParseFloat(strings.TrimSuffix(s, u.suffix), 64)
			if err != nil {
				return 0, false
			}
			return int(n * u.mb), true
		}
	}
	return 0, false
}
