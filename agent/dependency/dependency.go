package dependency

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"github.com/utmstack/UTMStack/agent/utils"
	"github.com/utmstack/UTMStack/shared/fs"
	"github.com/utmstack/UTMStack/shared/http"
	"github.com/utmstack/UTMStack/shared/svc"
)

const (
	updaterBaseName = "utmstack_updater_service"

	// Dependency versions - single source of truth
	UpdaterVersion        = "11.2.3"
	BeatsVersion          = "11.2.3"
	MacosCollectorVersion = "11.2.3"
)

// getUpdaterVersion reads the desired updater version from version.json
// (the updater_version field). Falls back to UpdaterVersion if the
// file is missing, unreadable, or the field is empty.
//
// The source of truth for this value is version.json shipped by the server,
// which the updater promotes on each successful agent update.
func getUpdaterVersion() string {
	var v struct {
		UpdaterVersion string `json:"updater_version"`
	}
	versionPath := filepath.Join(fs.GetExecutablePath(), "version.json")
	if !fs.Exists(versionPath) {
		return UpdaterVersion
	}
	if err := fs.ReadJSON(versionPath, &v); err != nil {
		return UpdaterVersion
	}
	if v.UpdaterVersion == "" {
		return UpdaterVersion
	}
	return v.UpdaterVersion
}

// UpdaterFile returns the updater binary name with OS and architecture suffix.
// Format: utmstack_updater_service_<os>_<arch>[.exe]
// Examples:
//   - utmstack_updater_service_linux_amd64
//   - utmstack_updater_service_windows_amd64.exe
//   - utmstack_updater_service_darwin_arm64
func UpdaterFile(suffix string) string {
	name := fmt.Sprintf("%s_%s_%s%s", updaterBaseName, runtime.GOOS, runtime.GOARCH, suffix)
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// Dependency represents a dependency that the agent needs.
type Dependency struct {
	Name             string                             // Unique identifier
	Version          string                             // Current version in this agent build
	BinaryPath       string                             // Path to check if already exists
	InstalledVersion func() string                      // Optional: detects on-disk version before first tracking entry
	DownloadURL      func(server string) string         // URL template to download from
	DownloadName     string                             // Filename to save as (if different from BinaryPath basename)
	Critical         bool                               // If true, failure blocks agent startup
	PreDownload      func() (cleanup func(), err error) // Called before download, returns cleanup for rollback
	PostDownload     func() error                       // Run after download (e.g., unzip). Can be nil.
	Configure        func() error                       // Run on first install (can be nil)
	Update           func() error                       // Run on version change (can be nil, uses Configure)
	Uninstall        func() error                       // Run when dependency is removed (can be nil)
}

// Exists checks if the dependency binary exists on disk.
func (d *Dependency) Exists() bool {
	return fs.Exists(d.BinaryPath)
}

// InstalledDep represents a dependency that has been installed and tracked.
type InstalledDep struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// InstalledDeps is the list of installed dependencies (persisted to JSON).
type InstalledDeps struct {
	Dependencies []InstalledDep `json:"dependencies"`
}

func (i *InstalledDeps) Get(name string) *InstalledDep {
	for idx := range i.Dependencies {
		if i.Dependencies[idx].Name == name {
			return &i.Dependencies[idx]
		}
	}
	return nil
}

func (i *InstalledDeps) Add(name, version string) {
	i.Dependencies = append(i.Dependencies, InstalledDep{Name: name, Version: version})
}

func (i *InstalledDeps) Update(name, version string) {
	for idx := range i.Dependencies {
		if i.Dependencies[idx].Name == name {
			i.Dependencies[idx].Version = version
			return
		}
	}
}

func (i *InstalledDeps) Remove(name string) {
	for idx := range i.Dependencies {
		if i.Dependencies[idx].Name == name {
			i.Dependencies = append(i.Dependencies[:idx], i.Dependencies[idx+1:]...)
			return
		}
	}
}

func (i *InstalledDeps) Has(name string) bool {
	return i.Get(name) != nil
}

var (
	installedDepsFile = filepath.Join(fs.GetExecutablePath(), "dependencies.json")
	reconcileMu       sync.Mutex
)

// readInstalledDeps reads the installed dependencies from disk.
func readInstalledDeps() (*InstalledDeps, error) {
	installed := &InstalledDeps{Dependencies: []InstalledDep{}}
	if !fs.Exists(installedDepsFile) {
		return installed, nil
	}
	if err := fs.ReadJSON(installedDepsFile, installed); err != nil {
		return nil, fmt.Errorf("error reading dependencies file: %v", err)
	}
	return installed, nil
}

// writeInstalledDeps writes the installed dependencies to disk.
func writeInstalledDeps(installed *InstalledDeps) error {
	return fs.WriteJSON(installedDepsFile, installed)
}

// Reconcile ensures all dependencies are installed and up-to-date.
// This should be called at agent startup, before starting collectors.
func Reconcile(server string, skipCertValidation bool) error {
	reconcileMu.Lock()
	defer reconcileMu.Unlock()

	utils.Logger.Info("Starting dependency reconciliation...")

	installed, err := readInstalledDeps()
	if err != nil {
		return fmt.Errorf("failed to read installed dependencies: %v", err)
	}

	desired := GetDependencies()
	var criticalErrors []error

	// Process each desired dependency
	for _, dep := range desired {
		inst := installed.Get(dep.Name)

		// If an existing untracked binary reports an older on-disk version,
		// seed tracking with that version so it runs the version-update path
		// (PreDownload -> Download -> Update) instead of stamping dep.Version
		// onto an outdated binary.
		if inst == nil && dep.Exists() && dep.InstalledVersion != nil {
			if curVer := dep.InstalledVersion(); curVer != "" && curVer != dep.Version {
				installed.Add(dep.Name, curVer)
				inst = installed.Get(dep.Name)
			}
		}

		if inst == nil {
			// Not tracked yet
			if dep.Exists() {
				// MIGRATION: Already installed by previous version, configure and track it
				utils.Logger.Info("Migrating existing dependency: %s (version %s)", dep.Name, dep.Version)
				if dep.Configure != nil {
					if err := dep.Configure(); err != nil {
						errMsg := fmt.Errorf("failed to configure migrated dependency %s: %v", dep.Name, err)
						utils.Logger.ErrorF("%v", errMsg)
						if dep.Critical {
							criticalErrors = append(criticalErrors, errMsg)
						}
						continue
					}
				}
				installed.Add(dep.Name, dep.Version)
			} else {
				// FRESH INSTALL: Download (if needed) and configure
				utils.Logger.Info("Installing new dependency: %s (version %s)", dep.Name, dep.Version)
				if dep.DownloadURL != nil {
					if err := downloadDependency(dep, server, skipCertValidation); err != nil {
						errMsg := fmt.Errorf("failed to download dependency %s: %v", dep.Name, err)
						utils.Logger.ErrorF("%v", errMsg)
						if dep.Critical {
							criticalErrors = append(criticalErrors, errMsg)
						}
						continue
					}
				}

				if dep.Configure != nil {
					if err := dep.Configure(); err != nil {
						errMsg := fmt.Errorf("failed to configure dependency %s: %v", dep.Name, err)
						utils.Logger.ErrorF("%v", errMsg)
						if dep.Critical {
							criticalErrors = append(criticalErrors, errMsg)
						}
						continue
					}
				}
				installed.Add(dep.Name, dep.Version)
				utils.Logger.Info("Dependency %s installed successfully", dep.Name)
			}
		} else if inst.Version != dep.Version {
			// VERSION CHANGED: Download (if needed) and update
			utils.Logger.Info("Updating dependency: %s (%s -> %s)", dep.Name, inst.Version, dep.Version)

			// Call PreDownload hook if defined
			var cleanup func()
			if dep.PreDownload != nil {
				var err error
				cleanup, err = dep.PreDownload()
				if err != nil {
					errMsg := fmt.Errorf("failed to run PreDownload for %s: %v", dep.Name, err)
					utils.Logger.ErrorF("%v", errMsg)
					if dep.Critical {
						criticalErrors = append(criticalErrors, errMsg)
					}
					continue
				}
			}

			if dep.DownloadURL != nil {
				if err := downloadDependency(dep, server, skipCertValidation); err != nil {
					errMsg := fmt.Errorf("failed to download dependency update %s: %v", dep.Name, err)
					utils.Logger.ErrorF("%v", errMsg)
					if dep.Critical {
						criticalErrors = append(criticalErrors, errMsg)
					}
					// Rollback: call cleanup if PreDownload succeeded
					if cleanup != nil {
						utils.Logger.Info("Rolling back PreDownload changes for %s", dep.Name)
						cleanup()
					}
					continue
				}
			}

			updateFn := dep.Update
			if updateFn == nil {
				updateFn = dep.Configure
			}
			if updateFn != nil {
				if err := updateFn(); err != nil {
					errMsg := fmt.Errorf("failed to update dependency %s: %v", dep.Name, err)
					utils.Logger.ErrorF("%v", errMsg)
					if dep.Critical {
						criticalErrors = append(criticalErrors, errMsg)
					}
					// Rollback: call cleanup if PreDownload succeeded
					if cleanup != nil {
						utils.Logger.Info("Rolling back PreDownload changes for %s", dep.Name)
						cleanup()
					}
					continue
				}
			}
			installed.Update(dep.Name, dep.Version)
			utils.Logger.Info("Dependency %s updated successfully", dep.Name)
		} else {
			// Same version, nothing to do
			utils.Logger.Info("Dependency %s is up to date (version %s)", dep.Name, dep.Version)
		}
	}

	// CLEANUP: Remove dependencies that are no longer needed
	for _, inst := range installed.Dependencies {
		found := false
		for _, dep := range desired {
			if dep.Name == inst.Name {
				found = true
				break
			}
		}
		if !found {
			utils.Logger.Info("Removing obsolete dependency: %s", inst.Name)
			// Find the uninstall function if we have it from old code
			// For now, just remove from tracking
			installed.Remove(inst.Name)
		}
	}

	// Save the updated installed dependencies
	if err := writeInstalledDeps(installed); err != nil {
		return fmt.Errorf("failed to write installed dependencies: %v", err)
	}

	if len(criticalErrors) > 0 {
		return fmt.Errorf("critical dependency errors: %v", criticalErrors)
	}

	utils.Logger.Info("Dependency reconciliation completed")
	return nil
}

// UninstallAll calls the Uninstall hook for all dependencies that have one.
// This should be called during agent uninstall to clean up dependency artifacts.
func UninstallAll() error {
	utils.Logger.Info("Starting dependency uninstall...")

	for _, dep := range GetDependencies() {
		if dep.Uninstall != nil {
			utils.Logger.Info("Uninstalling dependency: %s", dep.Name)
			if err := dep.Uninstall(); err != nil {
				utils.Logger.ErrorF("failed to uninstall %s: %v", dep.Name, err)
				// Continue with other dependencies even if one fails
			}
		}
	}

	utils.Logger.Info("Dependency uninstall completed")
	return nil
}

// downloadDependency downloads the dependency binary.
func downloadDependency(dep Dependency, server string, skipCertValidation bool) error {
	if dep.DownloadURL == nil {
		return fmt.Errorf("dependency %s has no download URL", dep.Name)
	}

	url := dep.DownloadURL(server)

	// Use DownloadName if specified, otherwise use basename of BinaryPath
	filename := dep.DownloadName
	if filename == "" {
		filename = filepath.Base(dep.BinaryPath)
	}

	destDir := filepath.Dir(dep.BinaryPath)

	// Ensure destination directory exists
	if err := os.MkdirAll(destDir, 0755); err != nil {
		return fmt.Errorf("failed to create directory %s: %v", destDir, err)
	}

	verified, err := http.DownloadFileAndVerify(url, map[string]string{}, filename, destDir, skipCertValidation)
	if err != nil {
		return err
	}
	if verified {
		utils.Logger.Info("checksum verified for dependency %s", dep.Name)
	} else {
		// No checksum published for this dependency yet — install
		// unverified rather than block it until the server side catches
		// up (see C1 in GAPS_AND_IMPROVEMENTS.md).
		utils.Logger.Info("no checksum published for dependency %s, installing unverified", dep.Name)
	}

	// Run post-download hook if defined (e.g., unzip)
	if dep.PostDownload != nil {
		if err := dep.PostDownload(); err != nil {
			return fmt.Errorf("post-download failed: %v", err)
		}
	}

	return nil
}

// waitForUpdaterHealthCheck waits briefly if version.json.old is present, which
// indicates the updater just upgraded this agent and is still inside its 30s
// post-update health check. Waiting avoids stopping the updater mid-check.
func waitForUpdaterHealthCheck(basePath string) {
	backupPath := filepath.Join(basePath, "version.json.old")
	if !fs.Exists(backupPath) {
		return
	}
	utils.Logger.Info("Waiting for updater post-update health check to finish before updating updater...")
	deadline := time.Now().Add(35 * time.Second)
	for time.Now().Before(deadline) {
		if !fs.Exists(backupPath) {
			return
		}
		time.Sleep(2 * time.Second)
	}
}

// startOrInstallUpdater starts an already-installed updater service after a
// binary replacement, falling back to full install only if the service is not
// registered yet. Calling `install` directly on an existing service fails on
// Windows ("service already exists") and leaves dependencies.json stale.
func startOrInstallUpdater(serviceName string, installFn func() error) error {
	startErr := svc.Start(serviceName)
	if startErr == nil {
		return nil
	}
	// On Windows, if the service already exists, surface the real start error
	// instead of calling installFn (which would fail with "already exists").
	if runtime.GOOS == "windows" {
		if _, statusErr := svc.Status(serviceName); statusErr == nil {
			return startErr
		}
	}
	return installFn()
}
