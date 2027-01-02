//go:build windows

package config

import (
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
)

// AcquireInstallLock takes an OS-level exclusive lock on InstallLockFile so
// concurrent install and adopt invocations serialize cleanly instead of racing
// on collector-uuid.yml and collector-config.yml. The lock is released
// automatically by Windows if the holding process exits unexpectedly.
func AcquireInstallLock() (*os.File, error) {
	if err := os.MkdirAll(filepath.Dir(InstallLockFile), 0o755); err != nil {
		return nil, fmt.Errorf("failed to create lock directory: %w", err)
	}
	f, err := os.OpenFile(InstallLockFile, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("failed to open install lock %s: %w", InstallLockFile, err)
	}
	var ol windows.Overlapped
	if err := windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &ol); err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("failed to acquire install lock %s: %w", InstallLockFile, err)
	}
	return f, nil
}

// ReleaseInstallLock unlocks and closes the handle returned by AcquireInstallLock.
func ReleaseInstallLock(f *os.File) {
	if f == nil {
		return
	}
	var ol windows.Overlapped
	_ = windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, &ol)
	_ = f.Close()
}
