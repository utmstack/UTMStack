package config

import (
	"path/filepath"
	"time"
)

const (
	RegisterInstanceEndpoint      = "/api/v1/instances/register"
	GetInstanceDetailsEndpoint    = "/api/v1/instances"
	UpdateInstanceDetailsEndpoint = "/api/v1/instances/details"
	HeartbeatEndpoint             = "/api/v1/instances/heartbeat"
	GetUpdatesInfoEndpoint        = "/api/v1/updates"
	SetUpdateSentEndpoint         = "/api/v1/updates/sent"
	GetLicenseEndpoint            = "/api/v1/licenses"
	HealthEndpoint                = "/api/v1/health"
	UsageReportEndpoint           = "/api/v1/usage"

	GitHubReleasesURL = "https://github.com/utmstack/UTMStack/releases/download/%s/installer"

	ImagesPath         = "/utmstack/images"
	InstallerBinPath   = "/usr/local/bin/utmstack_installer"
	InstallerAliasPath = "/usr/local/bin/utmstack"

	RequiredMinCPUCores  = 2
	RequiredMinDiskSpace = 30
	RequiredDistroUbuntu = "ubuntu"
	RequiredDistroDebian = "debian"
	RequiredDistroRHEL   = "redhat"
)

var (
	DEFAULT_BRANCH    string
	INSTALLER_VERSION string
	REPLACE           string
	PUBLIC_KEY        string

	ConfigPath             = filepath.Join("/root", "utmstack.yml")
	InstanceConfigPath     = filepath.Join(GetConfig().UpdatesFolder, "instance-config.yml")
	ServiceLogPath         = filepath.Join(GetConfig().UpdatesFolder, "logs", "utmstack-updater.log")
	VersionFilePath        = filepath.Join(GetConfig().UpdatesFolder, "version.json")
	OldVersionFilePath     = filepath.Join(GetConfig().UpdatesFolder, "version-old.json")
	LicenseFilePath        = filepath.Join(GetConfig().UpdatesFolder, "LICENSE")
	PendingUpdatesPath     = filepath.Join(GetConfig().UpdatesFolder, "pending-updates.json")
	MaintenanceWindowsPath = filepath.Join(GetConfig().UpdatesFolder, "maintenance-windows.json")
	MemoryAllocationPath   = filepath.Join(GetConfig().UpdatesFolder, "memory-allocation.json")
	MemoryFloorsPath       = filepath.Join(GetConfig().UpdatesFolder, "memory-floors.json")
	AutoTuneStatePath      = filepath.Join(GetConfig().UpdatesFolder, "autotune-state.json")
	AutoTuneOnPath         = filepath.Join(GetConfig().UpdatesFolder, "autotune.on")
	LastAdminEmailPath     = filepath.Join(GetConfig().UpdatesFolder, "last-admin-email.txt")
	EventProcessorLogsPath = filepath.Join(GetConfig().DataDir, "events-engine-workdir", "logs")
	CheckUpdatesEvery      = 5 * time.Minute
	ConnectedToInternet    = false
)

func GetCMServer() string {
	cnf := GetConfig()
	if cnf.Branch == "dev" {
		return "https://cm.dev.utmstack.com"
	}
	return "https://cm.utmstack.com"
}

func GetProductSlug() string {
	if GetConfig().Branch == "dev" {
		return "utmstack-v12-dev"
	}
	return "utmstack-v12"
}
