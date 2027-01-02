//go:build !windows

package config

import (
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

// AcquireInstallLock takes an OS-level exclusive advisory lock on
// InstallLockFile so concurrent install and adopt invocations serialize
// cleanly instead of racing on collector-uuid.yml and collector-config.yml.
// The lock is released automatically by the kernel if the holding process exits
// unexpectedly. The lock file itself is intentionally left in place on release
// to avoid the classic flock unlink race.
func AcquireInstallLock() (*os.File, error) {
	if err := os.MkdirAll(filepath.Dir(InstallLockFile), 0o755); err != nil {
		return nil, fmt.Errorf("failed to create lock directory: %w", err)
	}
	f, err := os.OpenFile(InstallLockFile, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("failed to open install lock %s: %w", InstallLockFile, err)
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX); err != nil {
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
	_ = unix.Flock(int(f.Fd()), unix.LOCK_UN)
	_ = f.Close()
}
