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
)

// ForwarderVersion is the version of the forwarder this agent build installs
// when it takes over legacy syslog listeners.
const ForwarderVersion = "1.0.0"

const legacyCollectorConfigName = "log-collector-config.json"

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

func forwarderDir() string {
	return filepath.Join(fs.GetExecutablePath(), "forwarder")
}

func forwarderBinaryName() string {
	if runtime.GOOS == "windows" {
		return "utmstack_forwarder.exe"
	}
	return "utmstack_forwarder"
}

// forwarderRemoteName is how the server publishes the binary for this platform.
func forwarderRemoteName() string {
	if runtime.GOOS == "windows" {
		return fmt.Sprintf("utmstack_forwarder_windows_%s.exe", runtime.GOARCH)
	}
	return "utmstack_forwarder"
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

// forwarderDependencies returns the forwarder as a dependency only for hosts
// that need it: those whose previous agent listened for syslog/netflow itself,
// or that already got the forwarder from an earlier run. The agent no longer
// carries those listeners, so without this the hosts would silently go quiet.
func forwarderDependencies() []Dependency {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if !fs.Exists(binary) && !hasLegacyIntegrations() {
		return nil
	}
	return []Dependency{{
		Name:       "forwarder",
		Version:    ForwarderVersion,
		BinaryPath: binary,
		DownloadURL: func(server string) string {
			return fmt.Sprintf("https://%s:%s/private/dependencies/collector/forwarder/%s",
				server, config.DependenciesPort, forwarderRemoteName())
		},
		DownloadName: forwarderBinaryName(),
		Critical:     false,
		Configure:    adoptForwarder,
		Update:       adoptForwarder,
		Uninstall:    uninstallForwarder,
	}}
}

// adoptForwarder installs the forwarder service with the agent's own
// credentials and carries the legacy integrations over. It is idempotent.
func adoptForwarder() error {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if runtime.GOOS != "windows" {
		if err := os.Chmod(binary, 0755); err != nil {
			return fmt.Errorf("error setting permissions on forwarder: %v", err)
		}
	}
	if err := exec.Run(binary, forwarderDir(), "adopt", fs.GetExecutablePath()); err != nil {
		return fmt.Errorf("error installing forwarder: %v", err)
	}
	return nil
}

func uninstallForwarder() error {
	binary := filepath.Join(forwarderDir(), forwarderBinaryName())
	if !fs.Exists(binary) {
		return nil
	}
	return exec.Run(binary, forwarderDir(), "uninstall")
}
