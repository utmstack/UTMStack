package utils

import (
	"fmt"
	"os"
	"runtime"
	"strings"

	"github.com/utmstack/UTMStack/shared/exec"
	"github.com/utmstack/UTMStack/shared/fs"
	"github.com/utmstack/UTMStack/shared/svc"
)

func CheckIfServiceIsActive(serv string) (bool, error) {
	var errB bool
	var output string
	path := fs.GetExecutablePath()

	switch runtime.GOOS {
	case "windows":
		output, errB = ExecuteWithResult("sc", path, "query", serv)
	case "linux":
		output, errB = ExecuteWithResult("systemctl", path, "is-active", serv)
	case "darwin":
		output, errB = ExecuteWithResult("launchctl", path, "list", serv)
	default:
		return false, fmt.Errorf("unknown operating system")
	}

	if errB {
		return false, nil
	}

	serviceStatus := strings.ToLower(strings.TrimSpace(output))

	switch runtime.GOOS {
	case "windows":
		return strings.Contains(serviceStatus, "running"), nil
	case "linux":
		return serviceStatus == "active", nil
	case "darwin":
		return true, nil
	default:
		return false, fmt.Errorf("unsupported operating system")
	}
}

func StartService(name string) error {
	path := fs.GetExecutablePath()
	switch runtime.GOOS {
	case "windows":
		err := exec.Run("sc", path, "start", name)
		if err != nil {
			return fmt.Errorf("error starting service: %v", err)
		}
	case "linux":
		err := exec.Run("systemctl", path, "start", name)
		if err != nil {
			return fmt.Errorf("error starting service: %v", err)
		}
	case "darwin":
		if err := svc.Start(name); err != nil {
			return fmt.Errorf("error starting macOS service: %v", err)
		}
	}
	return nil
}

func StopService(name string) error {
	path := fs.GetExecutablePath()
	switch runtime.GOOS {
	case "windows":
		err := exec.Run("sc", path, "stop", name)
		if err != nil {
			return fmt.Errorf("error stoping service: %v", err)
		}
	case "linux":
		err := exec.Run("systemctl", path, "stop", name)
		if err != nil {
			return fmt.Errorf("error stoping service: %v", err)
		}
	case "darwin":
		if err := svc.Stop(name); err != nil {
			return fmt.Errorf("error stopping macOS service: %v", err)
		}
	}
	return nil
}

func UninstallService(name string) error {
	path := fs.GetExecutablePath()
	switch runtime.GOOS {
	case "windows":
		err := exec.Run("sc", path, "delete", name)
		if err != nil {
			return fmt.Errorf("error uninstalling service: %v", err)
		}
	case "linux":
		err := exec.Run("systemctl", path, "disable", name)
		if err != nil {
			return fmt.Errorf("error uninstalling service: %v", err)
		}
		err = exec.Run("rm", "/etc/systemd/system/", "/etc/systemd/system/"+name+".service")
		if err != nil {
			return fmt.Errorf("error uninstalling service: %v", err)
		}
		_ = exec.Run("systemctl", path, "daemon-reload")
	case "darwin":
		daemonPlist, err := svc.DaemonPlistPath(name)
		if err != nil {
			return err
		}
		_ = exec.Run("launchctl", path, "bootout", "system", daemonPlist)
		_ = exec.Run("launchctl", path, "remove", name)
		userHome, _ := os.UserHomeDir()
		plists, err := svc.DarwinPlistPaths(name, userHome)
		if err != nil {
			return err
		}
		if err := svc.RemoveFilesIgnoreMissing(plists); err != nil {
			return err
		}
	}
	return nil
}

func CheckIfServiceIsInstalled(serv string) (bool, error) {
	path := fs.GetExecutablePath()
	var err error
	switch runtime.GOOS {
	case "windows":
		err = exec.Run("sc", path, "query", serv)
	case "linux":
		return isSystemdUnitInstalled(serv, path), nil
	case "darwin":
		if daemonPlist, pErr := svc.DaemonPlistPath(serv); pErr == nil && fs.Exists(daemonPlist) {
			return true, nil
		}
		err = exec.Run("launchctl", path, "list", serv)
	default:
		return false, fmt.Errorf("operative system unknown")
	}

	return err == nil, nil
}

// isSystemdUnitInstalled reports whether a systemd unit is installed, even if
// it is currently stopped or failed (`systemctl status` exits 3 for inactive
// units, which previously misreported stopped services as uninstalled).
func isSystemdUnitInstalled(serv, workDir string) bool {
	if out, errB := ExecuteWithResult("systemctl", workDir, "show", "-p", "LoadState", "--value", serv); !errB {
		state := strings.TrimSpace(out)
		if state == "loaded" {
			return true
		}
		if state == "not-found" {
			return false
		}
	}
	unit := serv + ".service"
	for _, dir := range []string{"/etc/systemd/system", "/lib/systemd/system", "/usr/lib/systemd/system"} {
		if fs.Exists(dir + "/" + unit) {
			return true
		}
	}
	return false
}

func CreateLinuxService(serviceName string, execStart string) error {
	servicePath := "/etc/systemd/system/" + serviceName + ".service"
	if !fs.Exists(servicePath) {
		file, err := os.Create(servicePath)
		if err != nil {
			return fmt.Errorf("error creating %s file: %v", servicePath, err)
		}
		defer func() { _ = file.Close() }()

		serviceContent := fmt.Sprintf(`[Unit]
Description=%s
After=network.target

[Service]
ExecStart=%s
Restart=always

[Install]
WantedBy=multi-user.target
`, serviceName, execStart)

		_, err = file.WriteString(serviceContent)
		if err != nil {
			return err
		}

		err = file.Sync()
		if err != nil {
			return err
		}
	} else {
		return fmt.Errorf("service %s already exists", serviceName)
	}

	return nil
}
