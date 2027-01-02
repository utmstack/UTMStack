package config

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/shared/fs"
)

func sandboxConfigFiles(t *testing.T) string {
	t.Helper()
	tmp := t.TempDir()
	origCfg := ConfigurationFile
	origUUID := UUIDFileName
	origLock := InstallLockFile
	origKey := REPLACE_KEY

	ConfigurationFile = filepath.Join(tmp, "collector-config.yml")
	UUIDFileName = filepath.Join(tmp, "collector-uuid.yml")
	InstallLockFile = filepath.Join(tmp, "install.lock")
	REPLACE_KEY = "unit-test-secret-prefix"
	resetCacheForTest()

	t.Cleanup(func() {
		ConfigurationFile = origCfg
		UUIDFileName = origUUID
		InstallLockFile = origLock
		REPLACE_KEY = origKey
		resetCacheForTest()
	})
	return tmp
}

func TestSaveAndLoadConfigPreservesNoRemoteControl(t *testing.T) {
	sandboxConfigFiles(t)

	want := &Config{
		Server:             "192.168.99.116",
		CollectorID:        42,
		CollectorKey:       "6f6a569a-27e8-4e43-8a6b-9f97e2aa9e3c",
		SkipCertValidation: true,
		NoRemoteControl:    true,
	}
	if err := SaveConfig(want); err != nil {
		t.Fatalf("SaveConfig() error = %v", err)
	}

	if runtime.GOOS != "windows" {
		for _, p := range []string{ConfigurationFile, UUIDFileName} {
			info, err := os.Stat(p)
			if err != nil {
				t.Fatalf("stat %s: %v", p, err)
			}
			if perm := info.Mode().Perm(); perm != 0o600 {
				t.Errorf("%s mode = %o, want 0600", p, perm)
			}
		}
	}

	got, err := GetCurrentConfig()
	if err != nil {
		t.Fatalf("GetCurrentConfig() error = %v", err)
	}
	if got.Server != want.Server ||
		got.CollectorID != want.CollectorID ||
		got.CollectorKey != want.CollectorKey ||
		got.SkipCertValidation != want.SkipCertValidation ||
		got.NoRemoteControl != want.NoRemoteControl {
		t.Fatalf("GetCurrentConfig() = %+v, want %+v", *got, *want)
	}
}

func TestGetCurrentConfigCachesErrorOnSubsequentCalls(t *testing.T) {
	sandboxConfigFiles(t)

	// Files do not exist yet — first call must fail and second call must STILL
	// return that error instead of (&Config{}, nil).
	if _, err := GetCurrentConfig(); err == nil {
		t.Fatal("first GetCurrentConfig() succeeded with missing files, want error")
	}
	if _, err := GetCurrentConfig(); err == nil {
		t.Fatal("second GetCurrentConfig() returned nil error after failed first call")
	}
}

func TestGetCurrentConfigFailsOnMismatchedUUID(t *testing.T) {
	sandboxConfigFiles(t)

	if err := SaveConfig(&Config{
		Server:       "192.168.99.116",
		CollectorID:  7,
		CollectorKey: "a0b1c2d3-e4f5-6789-abcd-ef0123456789",
	}); err != nil {
		t.Fatalf("SaveConfig() error = %v", err)
	}

	// Simulate the install-vs-adopt UUID overwrite race: replace collector-uuid.yml
	// with a different UUID while leaving collector-config.yml intact.
	if err := fs.WriteYAML(UUIDFileName, InstallationUUID{UUID: "00000000-0000-0000-0000-000000000000"}); err != nil {
		t.Fatalf("overwrite uuid: %v", err)
	}

	if _, err := GetCurrentConfig(); err == nil {
		t.Fatal("GetCurrentConfig() succeeded with mismatched UUID, want decryption error")
	}
}

func TestSaveConfigEmptyBuildKeyDoesNotTouchDisk(t *testing.T) {
	sandboxConfigFiles(t)
	REPLACE_KEY = ""

	err := SaveConfig(&Config{
		Server:       "192.168.99.116",
		CollectorID:  1,
		CollectorKey: "some-key",
	})
	if err == nil {
		t.Fatal("SaveConfig() succeeded with empty REPLACE_KEY, want error")
	}
	if fs.Exists(UUIDFileName) || fs.Exists(ConfigurationFile) {
		t.Fatal("SaveConfig() wrote files despite missing build key")
	}
}

func TestAcquireInstallLockSerializesConcurrentCallers(t *testing.T) {
	sandboxConfigFiles(t)

	first, err := AcquireInstallLock()
	if err != nil {
		t.Fatalf("first AcquireInstallLock() error = %v", err)
	}

	acquired := make(chan *os.File, 1)
	errCh := make(chan error, 1)
	go func() {
		f, err := AcquireInstallLock()
		if err != nil {
			errCh <- err
			return
		}
		acquired <- f
	}()

	select {
	case f := <-acquired:
		ReleaseInstallLock(f)
		ReleaseInstallLock(first)
		t.Fatal("second AcquireInstallLock() succeeded while first lock was held")
	case err := <-errCh:
		ReleaseInstallLock(first)
		t.Fatalf("second AcquireInstallLock() failed: %v", err)
	case <-time.After(150 * time.Millisecond):
		// Expected: second caller is blocked waiting on the OS lock.
	}

	ReleaseInstallLock(first)

	select {
	case second := <-acquired:
		ReleaseInstallLock(second)
	case err := <-errCh:
		t.Fatalf("second AcquireInstallLock() failed after release: %v", err)
	case <-time.After(2 * time.Second):
		t.Fatal("second AcquireInstallLock() did not wake up after release")
	}
}

func TestDependUrlPointsToForwarderPath(t *testing.T) {
	got := fmt.Sprintf(DependUrl, "192.168.99.116", DependenciesPort, "version.json")
	wantSuffix := "/private/dependencies/collector/forwarder/version.json"
	if !strings.HasSuffix(got, wantSuffix) {
		t.Fatalf("DependUrl formatted = %q, want suffix %q", got, wantSuffix)
	}
}
