package config

import (
	"os"
	"path/filepath"

	"github.com/utmstack/UTMStack/shared/fs"
)

const (
	SERVICE_UPDATER_NAME = "UTMStackUpdater"
)

// DataType identifies the log source type reported to the engine.
type DataType string

const (
	DataTypeLinuxAgent   DataType = "linux"
	DataTypeWindowsAgent DataType = "wineventlog"
	DataTypeMacOs        DataType = "macos"
)

var (
	REPLACE_KEY string

	DependUrl        = "https://%s:%s/private/dependencies/agent/%s"
	AgentManagerPort = "443"
	LogAuthProxyPort = "443"
	DependenciesPort = "443"

	ServiceLogFile      = filepath.Join(fs.GetExecutablePath(), "logs", "utmstack_agent.log")
	ModulesServName     = "UTMStackModulesLogsCollector"
	UUIDFileName        = filepath.Join(fs.GetExecutablePath(), "uuid.yml")
	ConfigurationFile   = filepath.Join(fs.GetExecutablePath(), "config.yml")
	RetentionConfigFile = filepath.Join(fs.GetExecutablePath(), "retention.json")
	ConfigStateFile     = filepath.Join(fs.GetExecutablePath(), "config_state.json")
	UpdateHoldFile      = filepath.Join(fs.GetExecutablePath(), "update_hold.json")
	LogsDBFile          = filepath.Join(fs.GetExecutablePath(), "logs_process", "logs.db")
	VersionPath         = filepath.Join(fs.GetExecutablePath(), "version.json")

	// WindowsEventChannelsFile holds client-added Windows event channels. The
	// agent creates it next to the executable on first start if missing; the
	// collector watches it and reconciles live, so a new channel is subscribed
	// without a restart. It can only add to DefaultWindowsEventChannels, never
	// remove one.
	WindowsEventChannelsFile = filepath.Join(fs.GetExecutablePath(), "windows-event-channels.yml")
)

// DefaultWindowsEventChannels are always collected and cannot be disabled from
// WindowsEventChannelsFile. TaskScheduler and PrintService are disabled on a
// stock Windows install; dependency.configureWindowsAuditPolicy enables them at
// startup, or subscribing would just never see any events. Sysmon is present
// only if installed; a missing channel fails gracefully on subscribe.
var DefaultWindowsEventChannels = []string{
	"Security", "Application", "System", "Windows Powershell", "Microsoft-Windows-Powershell/Operational", "ForwardedEvents",
	"Microsoft-Windows-WinLogon/Operational", "Microsoft-Windows-Windows Firewall With Advanced Security/Firewall",
	"Microsoft-Windows-Windows Defender/Operational",
	"Microsoft-Windows-TaskScheduler/Operational",
	"Microsoft-Windows-TerminalServices-RDPClient/Operational",
	"Microsoft-Windows-TerminalServices-LocalSessionManager/Operational",
	"Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational",
	"Microsoft-Windows-WinRM/Operational",
	"Microsoft-Windows-NTLM/Operational",
	"Microsoft-Windows-CodeIntegrity/Operational",
	"Microsoft-Windows-WMI-Activity/Operational",
	"Microsoft-Windows-GroupPolicy/Operational",
	"Microsoft-Windows-SmbClient/Security",
	"Microsoft-Windows-PrintService/Operational",
	"Microsoft-Windows-Sysmon/Operational",
}

// In production all three ports are 443, fronted by a single reverse proxy
// that routes by path/ALPN to agent-manager and log-input. Overridable so
// the agent can talk to those services directly — e.g. a local dev stack
// with no proxy in front, where agent-manager's gRPC and dependencies
// server and log-input's gRPC are each on their own plain port.
func init() {
	if v := os.Getenv("UTMSTACK_AGENT_MANAGER_PORT"); v != "" {
		AgentManagerPort = v
	}
	if v := os.Getenv("UTMSTACK_LOG_AUTH_PROXY_PORT"); v != "" {
		LogAuthProxyPort = v
	}
	if v := os.Getenv("UTMSTACK_DEPENDENCIES_PORT"); v != "" {
		DependenciesPort = v
	}
}
