package updates

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/utmstack/UTMStack/agent/updater/config"
	"github.com/utmstack/UTMStack/shared/exec"
	"github.com/utmstack/UTMStack/shared/fs"
	"github.com/utmstack/UTMStack/shared/http"
	"github.com/utmstack/UTMStack/shared/logger"
	"github.com/utmstack/UTMStack/shared/svc"
)

const (
	checkEvery = 5 * time.Minute
)

// Version represents the version info from version.json
type Version struct {
	Version string `json:"version"`
}

// updateHoldState mirrors updateHoldState in agent/agent/updatehold.go —
// the file is the only thing shared between the two, since they are
// separate binaries/modules.
type updateHoldState struct {
	Hold bool `json:"hold"`
}

// updateHeld reads config.UpdateHoldFile fresh on every call rather than
// caching it, unlike the rest of Config (see the field comment on
// config.UpdateHoldFile for why). A missing or unreadable file means "not
// held" — the same default as before this existed — so a fleet where
// agent-manager has never called SetAgentConfig for "update_hold" behaves
// exactly as it did before this feature.
func updateHeld() bool {
	var state updateHoldState
	if err := fs.ReadJSON(config.UpdateHoldFile, &state); err != nil {
		return false
	}
	return state.Hold
}

// legacyServiceFiles returns candidate old naming conventions for the agent
// binary, ordered from most specific to generic, used when migrating agents
// installed before the full <os>_<arch> naming scheme (including legacy arm64
// installs that used either _arm64 or the unsuffixed name).
func legacyServiceFiles() []string {
	return legacyServiceFilesFor(runtime.GOOS, runtime.GOARCH)
}

func legacyServiceFilesFor(goos, goarch string) []string {
	switch goos {
	case "windows":
		if goarch == "arm64" {
			return []string{"utmstack_agent_service_arm64.exe", "utmstack_agent_service.exe"}
		}
		return []string{"utmstack_agent_service.exe"}
	case "linux":
		if goarch == "arm64" {
			return []string{"utmstack_agent_service_arm64", "utmstack_agent_service"}
		}
		return []string{"utmstack_agent_service"}
	default:
		return []string{"utmstack_agent_service"}
	}
}

var (
	currentVersion  = Version{}
	svcIsActiveFunc = svc.IsActive
	svcStartFunc    = svc.Start
	fsExistsFunc    = fs.Exists
)

// ensureAgentRunning checks whether the agent service is active when the agent
// binary is installed, and attempts to restart it if it stopped unexpectedly.
func ensureAgentRunning(basePath string) {
	agentBin := filepath.Join(basePath, config.ServiceFile(""))
	if !fsExistsFunc(agentBin) {
		return
	}

	active, err := svcIsActiveFunc(config.SERV_AGENT_NAME)
	if err != nil {
		logger.Error("error checking agent service status: %v", err)
		return
	}
	if active {
		return
	}

	logger.Info("Agent service %s is not running; attempting restart...", config.SERV_AGENT_NAME)
	if err := svcStartFunc(config.SERV_AGENT_NAME); err != nil {
		logger.Error("error restarting stopped agent service %s: %v", config.SERV_AGENT_NAME, err)
		return
	}
	logger.Info("Agent service %s restarted successfully", config.SERV_AGENT_NAME)
}

func UpdateDependencies(cnf *config.Config) {
	basePath := fs.GetExecutablePath()

	if fs.Exists(config.VersionPath) {
		if err := fs.ReadJSON(config.VersionPath, &currentVersion); err != nil {
			logger.Error("error reading version file: %v", err)
		}
	}

	autoUpdatePausedLogged := false
	remoteHoldLogged := false

	for {
		time.Sleep(checkEvery)

		ensureAgentRunning(basePath)

		if cnf.PauseAutoUpdate {
			if !autoUpdatePausedLogged {
				logger.Info("auto-update is paused (pause-auto-update), staying on version %s", currentVersion.Version)
				autoUpdatePausedLogged = true
			}
			continue
		}
		autoUpdatePausedLogged = false

		if updateHeld() {
			if !remoteHoldLogged {
				logger.Info("update held by agent-manager (update_hold config), staying on version %s", currentVersion.Version)
				remoteHoldLogged = true
			}
			continue
		}
		remoteHoldLogged = false

		if err := http.DownloadFile(fmt.Sprintf(config.DependUrl, cnf.Server, config.DependenciesPort, "version.json"), nil, "version_new.json", basePath, cnf.SkipCertValidation); err != nil {
			logger.Error("error downloading version.json: %v", err)
			continue
		}

		newVersion := Version{}
		if err := fs.ReadJSON(filepath.Join(basePath, "version_new.json"), &newVersion); err != nil {
			logger.Error("error reading version file: %v", err)
			continue
		}

		if newVersion.Version != currentVersion.Version {
			logger.Info("New version of agent found: %s", newVersion.Version)

			agentBinary := config.ServiceFile("")
			verified, err := http.DownloadFileAndVerify(fmt.Sprintf(config.DependUrl, cnf.Server, config.DependenciesPort, agentBinary), nil, config.ServiceFile("_new"), basePath, cnf.SkipCertValidation)
			if err != nil {
				logger.Error("error downloading or verifying agent: %v", err)
				os.Remove(filepath.Join(basePath, config.ServiceFile("_new")))
				os.Remove(filepath.Join(basePath, "version_new.json"))
				continue
			}
			if verified {
				logger.Info("checksum verified for %s", agentBinary)
			} else {
				// No checksum published by this server yet — install
				// unverified rather than block every update until the
				// server side catches up (see C1 in
				// GAPS_AND_IMPROVEMENTS.md).
				logger.Info("no checksum published for %s, installing unverified", agentBinary)
			}

			if runtime.GOOS == "linux" || runtime.GOOS == "darwin" {
				if err := exec.Run("chmod", basePath, "-R", "755", filepath.Join(basePath, config.ServiceFile("_new"))); err != nil {
					logger.Error("error executing chmod: %v", err)
				}
			}

			logger.Info("Starting update process...")
			if err := runUpdateProcess(basePath); err != nil {
				logger.Error("error updating service: %v", err)
				os.Remove(filepath.Join(basePath, "version_new.json"))
				os.Remove(filepath.Join(basePath, config.ServiceFile("_new")))
			} else {
				logger.Info("Update completed successfully")
				if fs.Exists(config.VersionPath) {
					if err := fs.ReadJSON(config.VersionPath, &currentVersion); err != nil {
						logger.Error("error reading updated version file: %v", err)
					}
				}
			}
		} else {
			os.Remove(filepath.Join(basePath, "version_new.json"))
		}
	}
}

func runUpdateProcess(basePath string) error {
	newBin := config.ServiceFile("_new")
	oldBin := config.ServiceFile("")
	backupBin := config.ServiceFile(".old")

	agentNew := filepath.Join(basePath, newBin)
	if _, err := os.Stat(agentNew); err != nil {
		return fmt.Errorf("no _new binary found to update")
	}

	if err := svc.Stop(config.SERV_AGENT_NAME); err != nil {
		return fmt.Errorf("error stopping agent: %v", err)
	}

	// Migration: check if an old naming convention exists and migrate to new naming
	oldBinPath := filepath.Join(basePath, oldBin)
	if !fs.Exists(oldBinPath) {
		for _, legacyBin := range legacyServiceFiles() {
			legacyBinPath := filepath.Join(basePath, legacyBin)
			if fs.Exists(legacyBinPath) {
				logger.Info("Migrating legacy binary from %s to %s", legacyBin, oldBin)
				if err := os.Rename(legacyBinPath, oldBinPath); err != nil {
					return fmt.Errorf("error migrating legacy binary: %v", err)
				}
				break
			}
		}
	}

	backupPath := filepath.Join(basePath, backupBin)
	if fs.Exists(backupPath) {
		logger.Info("Removing previous backup: %s", backupPath)
		if err := os.Remove(backupPath); err != nil {
			logger.Error("could not remove old backup: %v", err)
		}
	}

	if err := os.Rename(filepath.Join(basePath, oldBin), backupPath); err != nil {
		return fmt.Errorf("error backing up old binary: %v", err)
	}

	if err := os.Rename(filepath.Join(basePath, newBin), filepath.Join(basePath, oldBin)); err != nil {
		os.Rename(backupPath, filepath.Join(basePath, oldBin))
		return fmt.Errorf("error renaming new binary: %v", err)
	}

	// Promote version.json BEFORE starting the agent so that the new agent's
	// dependency.Reconcile() sees the new updater_version on first boot.
	// If anything fails after this, rollback restores the previous version.json.
	versionNewPath := filepath.Join(basePath, "version_new.json")
	versionPath := filepath.Join(basePath, "version.json")
	versionBackupPath := filepath.Join(basePath, "version.json.old")

	os.Remove(versionBackupPath)
	versionBackedUp := false
	if fs.Exists(versionPath) {
		if err := os.Rename(versionPath, versionBackupPath); err != nil {
			os.Rename(filepath.Join(basePath, oldBin), filepath.Join(basePath, newBin))
			os.Rename(backupPath, filepath.Join(basePath, oldBin))
			return fmt.Errorf("error backing up version.json: %v", err)
		}
		versionBackedUp = true
	}
	if err := os.Rename(versionNewPath, versionPath); err != nil {
		if versionBackedUp {
			os.Rename(versionBackupPath, versionPath)
		}
		os.Rename(filepath.Join(basePath, oldBin), filepath.Join(basePath, newBin))
		os.Rename(backupPath, filepath.Join(basePath, oldBin))
		return fmt.Errorf("error promoting version.json: %v", err)
	}

	if err := svc.Start(config.SERV_AGENT_NAME); err != nil {
		rollbackAgent(oldBin, backupBin, basePath)
		return fmt.Errorf("error starting agent: %v", err)
	}

	time.Sleep(30 * time.Second)

	isHealthy, err := svc.IsActive(config.SERV_AGENT_NAME)
	if err != nil || !isHealthy {
		logger.Info("New version failed health check, rolling back...")
		rollbackAgent(oldBin, backupBin, basePath)
		return fmt.Errorf("rollback completed: new version failed health check")
	}

	logger.Info("Health check passed for agent")
	os.Remove(versionBackupPath)

	return nil
}

func rollbackAgent(currentBin, backupBin, basePath string) {
	logger.Info("Rolling back agent to previous version...")

	svc.Stop(config.SERV_AGENT_NAME)

	os.Remove(filepath.Join(basePath, currentBin))
	os.Rename(filepath.Join(basePath, backupBin), filepath.Join(basePath, currentBin))

	// Restore previous version.json if it was backed up during promotion.
	versionPath := filepath.Join(basePath, "version.json")
	versionBackupPath := filepath.Join(basePath, "version.json.old")
	if fs.Exists(versionBackupPath) {
		os.Remove(versionPath)
		os.Rename(versionBackupPath, versionPath)
	}

	svc.Start(config.SERV_AGENT_NAME)
	os.Remove(filepath.Join(basePath, "version_new.json"))

	logger.Info("Rollback completed for agent")
}
