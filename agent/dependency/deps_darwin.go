//go:build darwin
// +build darwin

package dependency

import (
	"fmt"
	"path/filepath"

	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/shared/exec"
	"github.com/utmstack/UTMStack/shared/fs"
	"github.com/utmstack/UTMStack/shared/svc"
)

const macosCollectorBinary = "utmstack-collector-mac"

// GetDependencies returns the list of dependencies for macOS.
func GetDependencies() []Dependency {
	basePath := fs.GetExecutablePath()

	deps := []Dependency{
		{
			Name:        "updater",
			Version:     getUpdaterVersion(),
			BinaryPath:  filepath.Join(basePath, UpdaterFile("")),
			DownloadURL: func(server string) string {
				return fmt.Sprintf(config.DependUrl, server, config.DependenciesPort, UpdaterFile(""))
			},
			Critical:    false,
			PreDownload: preDownloadUpdater,
			Configure:   configureUpdater,
			Update:      updateUpdater,
			Uninstall:   uninstallUpdater,
		},
		{
			Name:       "macos-collector",
			Version:    MacosCollectorVersion,
			BinaryPath: filepath.Join(basePath, macosCollectorBinary),
			DownloadURL: func(server string) string {
				return fmt.Sprintf(config.DependUrl, server, config.DependenciesPort, macosCollectorBinary)
			},
			Critical:  true,
			Configure: configureMacosCollector,
		},
	}

	return append(deps, forwarderDependencies()...)
}

func configureMacosCollector() error {
	collectorPath := filepath.Join(fs.GetExecutablePath(), macosCollectorBinary)
	return exec.Run("chmod", fs.GetExecutablePath(), "755", collectorPath)
}

func configureUpdater() error {
	updaterPath := filepath.Join(fs.GetExecutablePath(), UpdaterFile(""))

	// Set executable permissions
	if err := exec.Run("chmod", fs.GetExecutablePath(), "755", updaterPath); err != nil {
		return fmt.Errorf("error setting permissions on updater: %v", err)
	}

	return exec.Run(updaterPath, fs.GetExecutablePath(), "install")
}

func updateUpdater() error {
	updaterPath := filepath.Join(fs.GetExecutablePath(), UpdaterFile(""))
	if err := exec.Run("chmod", fs.GetExecutablePath(), "755", updaterPath); err != nil {
		return fmt.Errorf("error setting permissions on updater: %v", err)
	}
	return startOrInstallUpdater(config.SERVICE_UPDATER_NAME, configureUpdater)
}

func uninstallUpdater() error {
	updaterPath := filepath.Join(fs.GetExecutablePath(), UpdaterFile(""))
	if !fs.Exists(updaterPath) {
		return nil
	}
	return exec.Run(updaterPath, fs.GetExecutablePath(), "uninstall")
}

func preDownloadUpdater() (func(), error) {
	waitForUpdaterHealthCheck(fs.GetExecutablePath())

	// Stop the updater service before download
	if err := svc.Stop(config.SERVICE_UPDATER_NAME); err != nil {
		// Service might not be running or installed yet - that's OK
		// Return cleanup function anyway (safe to start)
		return func() {
			_ = svc.Start(config.SERVICE_UPDATER_NAME)
		}, nil
	}
	
	// Return cleanup function that restarts the service
	return func() {
		_ = svc.Start(config.SERVICE_UPDATER_NAME)
	}, nil
}
