package dependency

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/agent/utils"
	"github.com/utmstack/UTMStack/shared/exec"
	"github.com/utmstack/UTMStack/shared/fs"
	"github.com/utmstack/UTMStack/shared/svc"
)

// ForwarderVersion is the version of the forwarder this agent build installs
// when it takes over legacy syslog listeners or updates an existing forwarder.
const ForwarderVersion = "1.0.1"

const forwarderServiceName = "UTMStackForwarder"
const forwarderConfigName = "collector-config.yml"
const forwarderVersionFileName = "version.json"

const legacyCollectorConfigName = "log-collector-config.json"

// legacyCerts maps the TLS material an older agent kept in its certs directory
// to the name the forwarder reads it under. Only the CA differs: the agent
// names it integration-ca.crt, the forwarder integration_ca.crt. The agent's
// own utm.crt/utm.key stay behind on purpose — they are not the integration
// listeners' material.
var legacyCerts = []struct{ from, to string }{
	{"integration.crt", "integration.crt"},
	{"integration.key", "integration.key"},
	{"integration-ca.crt", "integration_ca.crt"},
}

// legacyCertKey is the private key among legacyCerts; it is forced to 0600 the
// way load-tls-certs installs it, so a migration never widens access to it.
const legacyCertKey = "integration.key"

// legacyCollectorConfig is the subset of the integrations file older agents
// kept next to the executable, enough to tell whether anything was listening.
type legacyCollectorConfig struct {
	Integrations map[string]struct {
		TCP struct {
			Enabled bool `json:"enabled"`
		} `json:"tcp_port"`
		UDP struct {
			Enabled bool `json:"enabled"`
		} `json:"udp_port"`
	} `json:"integrations"`
	FileIntegrations map[string]struct {
		Enabled bool `json:"enabled"`
	} `json:"file_integrations"`
}

// forwarderDir is where the forwarder binary and its data live. It is fixed
// per platform, not relative to the agent, and matches what the UI and the
// README publish for a manual install. The forwarder resolves its own config
// and certificate paths next to its executable, so living apart from the agent
// is what keeps the two from overwriting each other.
func forwarderDir() string {
	return forwarderDirFor(runtime.GOOS)
}

func forwarderDirFor(goos string) string {
	if goos == "windows" {
		// The agent runs as a service and so can write here; the installer
		// creates the same directory from an elevated prompt.
		if base := os.Getenv("ProgramFiles"); base != "" {
			return filepath.Join(base, "UTMStack", "UTMStack Forwarder")
		}
		return `C:\Program Files\UTMStack\UTMStack Forwarder`
	}
	return "/opt/utmstack-forwarder"
}

// forwarderCertsDir is where the forwarder reads the integration listeners'
// TLS material from.
func forwarderCertsDir() string {
	return filepath.Join(forwarderDir(), "certs")
}

func forwarderBinaryName() string {
	if runtime.GOOS == "windows" {
		return "utmstack_forwarder.exe"
	}
	return "utmstack_forwarder"
}

// forwarderRemoteName is how the server publishes the binary for this platform.
func forwarderRemoteName() string {
	return forwarderRemoteNameFor(runtime.GOOS, runtime.GOARCH)
}

func forwarderRemoteNameFor(goos, goarch string) string {
	switch goos {
	case "windows":
		return fmt.Sprintf("utmstack_forwarder_windows_%s.exe", goarch)
	case "darwin":
		return fmt.Sprintf("utmstack_forwarder_darwin_%s", goarch)
	case "linux":
		if goarch == "arm64" {
			return "utmstack_forwarder_linux_arm64"
		}
		// Keep the legacy unsuffixed name on linux/amd64 so older servers that
		// only publish utmstack_forwarder continue to serve amd64 agents.
		return "utmstack_forwarder"
	default:
		return "utmstack_forwarder"
	}
}

// hasLegacyIntegrations reports whether an older agent had any syslog, netflow
// or file listener enabled on this host. Anything unreadable counts as none.
func hasLegacyIntegrations() bool {
	enabled, err := legacyIntegrationsEnabled(filepath.Join(fs.GetExecutablePath(), legacyCollectorConfigName))
	if err != nil {
		utils.Logger.ErrorF("could not read legacy collector config: %v", err)
	}
	return enabled
}

func legacyIntegrationsEnabled(path string) (bool, error) {
	if !fs.Exists(path) {
		return false, nil
	}
	var cnf legacyCollectorConfig
	if err := fs.ReadJSON(path, &cnf); err != nil {
		return false, err
	}
	for _, i := range cnf.Integrations {
		if i.TCP.Enabled || i.UDP.Enabled {
			return true, nil
		}
	}
	for _, f := range cnf.FileIntegrations {
		if f.Enabled {
			return true, nil
		}
	}
	return false, nil
}

// hasInstalledForwarder reports whether a forwarder installation is already
// complete (both the binary and its collector-config.yml exist). Checking only
// binary existence raced with manual `utmstack_forwarder install` invocations:
// the moment `curl` wrote the binary, the agent ran `adopt` concurrently and
// corrupted collector-uuid.yml vs collector-config.yml.
func hasInstalledForwarder(binary string) bool {
	return fs.Exists(binary) && fs.Exists(filepath.Join(filepath.Dir(binary), forwarderConfigName))
}

func installedForwarderVersion() string {
	return readForwarderVersion(forwarderDir())
}

func readForwarderVersion(dir string) string {
	var v struct {
		Version string `json:"version"`
	}
	path := filepath.Join(dir, forwarderVersionFileName)
	if !fs.Exists(path) {
		return ""
	}
	if err := fs.ReadJSON(path, &v); err != nil {
		return ""
	}
	return v.Version
}

func writeForwarderVersion(dir, version string) error {
	return fs.WriteJSON(filepath.Join(dir, forwarderVersionFileName), struct {
		Version string `json:"version"`
	}{Version: version})
}

// forwarderDependencies returns the forwarder as a dependency only for hosts
// that need it: those whose previous agent listened for syslog/netflow itself,
// or that already have a completed forwarder installation. The agent no longer
// carries those listeners, so without this the hosts would silently go quiet.
func forwarderDependencies() []Dependency {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if !hasInstalledForwarder(binary) && !hasLegacyIntegrations() {
		return nil
	}
	return []Dependency{{
		Name:             "forwarder",
		Version:          ForwarderVersion,
		BinaryPath:       binary,
		InstalledVersion: installedForwarderVersion,
		DownloadURL: func(server string) string {
			return fmt.Sprintf("https://%s:%s/private/dependencies/collector/forwarder/%s",
				server, config.DependenciesPort, forwarderRemoteName())
		},
		DownloadName: forwarderBinaryName(),
		Critical:     false,
		PreDownload:  preDownloadForwarder,
		Configure:    adoptForwarder,
		Update:       updateForwarder,
		Uninstall:    uninstallForwarder,
	}}
}

// preDownloadForwarder stops the running forwarder service before replacing its
// binary (avoiding ETXTBSY on Linux and locked-file errors on Windows) and
// returns a rollback cleanup that restarts the previous binary on failure.
func preDownloadForwarder() (func(), error) {
	if err := svc.Stop(forwarderServiceName); err != nil {
		utils.Logger.Info("could not stop %s before update (may already be stopped): %v", forwarderServiceName, err)
	}
	return func() {
		_ = svc.Start(forwarderServiceName)
	}, nil
}

// updateForwarder restores executable permissions, updates version.json, and
// starts the existing forwarder service (falling back to adoptForwarder if the
// service was never registered).
func updateForwarder() error {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if runtime.GOOS != "windows" {
		if err := os.Chmod(binary, 0755); err != nil {
			return fmt.Errorf("error setting permissions on forwarder: %v", err)
		}
	}
	if err := writeForwarderVersion(forwarderDir(), ForwarderVersion); err != nil {
		utils.Logger.ErrorF("warning updating forwarder version.json: %v", err)
	}
	return startOrInstallUpdater(forwarderServiceName, adoptForwarder)
}

// adoptForwarder installs the forwarder service with the agent's own
// credentials and carries the legacy integrations and TLS material over. It is
// idempotent.
func adoptForwarder() error {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if runtime.GOOS != "windows" {
		if err := os.Chmod(binary, 0755); err != nil {
			return fmt.Errorf("error setting permissions on forwarder: %v", err)
		}
	}
	if err := copyLegacyTLS(filepath.Join(fs.GetExecutablePath(), "certs")); err != nil {
		return fmt.Errorf("error carrying over TLS certificates: %v", err)
	}
	if err := exec.Run(binary, forwarderDir(), "adopt", fs.GetExecutablePath()); err != nil {
		return fmt.Errorf("error installing forwarder: %v", err)
	}
	return nil
}

// copyLegacyTLS copies the integration listeners' certificate, key and CA from
// the agent's certs directory into the forwarder's, under the names the
// forwarder reads. It is idempotent: a file already in place is left alone, so
// a certificate the forwarder loaded afterwards is never overwritten.
func copyLegacyTLS(srcDir string) error {
	return copyLegacyTLSInto(srcDir, forwarderCertsDir())
}

func copyLegacyTLSInto(srcDir, destDir string) error {
	if err := fs.CreateDirIfNotExist(destDir); err != nil {
		return err
	}

	// Read the directory first, so a source without TLS material is a no-op
	// rather than three open failures.
	entries, err := os.ReadDir(srcDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	found := make(map[string]bool, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			found[e.Name()] = true
		}
	}

	for _, c := range legacyCerts {
		dst := filepath.Join(destDir, c.to)
		if !found[c.from] || fs.Exists(dst) {
			continue
		}
		info, err := os.Stat(filepath.Join(srcDir, c.from))
		if err != nil {
			return err
		}
		// Keep the source's own permissions, never widening them, and force the
		// private key to 0600 the way load-tls-certs installs it.
		mode := info.Mode().Perm()
		if c.from == legacyCertKey {
			mode = 0600
		}
		if err := copyFileWithMode(filepath.Join(srcDir, c.from), dst, mode); err != nil {
			return err
		}
	}
	return nil
}

// copyFileWithMode writes dst with exactly mode, never looser than what the
// umask would otherwise allow, and without ever creating it world-readable
// first.
func copyFileWithMode(src, dst string, mode os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer out.Close()
	if _, err := out.Write(data); err != nil {
		return err
	}
	return os.Chmod(dst, mode)
}

func uninstallForwarder() error {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if !fs.Exists(binary) {
		return nil
	}
	return exec.Run(binary, forwarderDir(), "uninstall")
}
