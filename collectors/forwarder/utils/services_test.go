package utils

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDarwinPlistPaths(t *testing.T) {
	got := darwinPlistPaths("UTMStackForwarder", "/Users/alice")
	want := []string{
		filepath.Join("/Library/LaunchDaemons", "UTMStackForwarder.plist"),
		filepath.Join("/Users/alice", "Library", "LaunchAgents", "UTMStackForwarder.plist"),
	}
	if len(got) != len(want) {
		t.Fatalf("got %d paths (%v), want %d (%v)", len(got), got, len(want), want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("path[%d] = %q, want %q", i, got[i], want[i])
		}
	}

	// Empty userHome omits LaunchAgents entry.
	daemonOnly := darwinPlistPaths("UTMStackForwarder", "")
	if len(daemonOnly) != 1 || daemonOnly[0] != want[0] {
		t.Fatalf("empty userHome: got %v, want [%s]", daemonOnly, want[0])
	}
}

func TestRemoveFilesIgnoreMissing(t *testing.T) {
	dir := t.TempDir()
	existing := filepath.Join(dir, "UTMStackForwarder.plist")
	missing := filepath.Join(dir, "nonexistent.plist")

	if err := os.WriteFile(existing, []byte("<plist/>"), 0644); err != nil {
		t.Fatal(err)
	}

	if err := removeFilesIgnoreMissing([]string{existing, missing}); err != nil {
		t.Fatalf("removeFilesIgnoreMissing returned unexpected error: %v", err)
	}

	if _, err := os.Stat(existing); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be deleted, stat err=%v", existing, err)
	}
}
