package svc

import (
	"os"
	"path/filepath"
	"testing"
)

// plistRunningPID must recognize both launchctl `list` output shapes across
// macOS versions: the table form (PID in the first column) and the dictionary
// form used by older releases (a quoted "PID" key). It must return false for
// a registered-but-stopped daemon and for the "service not found" text
// launchctl prints for a daemon that is not loaded.
func TestPlistRunningPID(t *testing.T) {
	cases := []struct {
		name string
		out  string
		want bool
	}{
		{"table running", "PID\tStatus\tLastExitCode\n12345\t0\t\n", true},
		{"table running no header", "\n12345\t0\t\n", true},
		{"table stopped dash", "PID\tStatus\tLastExitCode\n-\t0\t\n", false},
		{"table stopped empty pid", "PID\tStatus\tLastExitCode\n\t0\t\n", false},
		{"dict running", "{\n\t\"PID\" = 12345;\n}", true},
		{"dict stopped", "{\n\t\"Program\" = \"/opt/utmstack-macos-agent/utmstack_agent_service\";\n\t\"LimitLoadToSessionType\" = \"Aqua\";\n}", false},
		{"not loaded message", "Could not find service \"UTMStackAgent\"", false},
		{"empty", "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := plistRunningPID(tc.out); got != tc.want {
				t.Fatalf("plistRunningPID(%q) = %v, want %v", tc.out, got, tc.want)
			}
		})
	}
}

// launchctlListNotFound must classify `launchctl list <label>` results: the
// dedicated "not loaded" exit code (113) with no output, or any exit/output
// containing the human "could not find service" message (older launchctl
// versions print that text), is a not-found. A success (exit 0) or a
// permission/transient failure is NOT a not-found.
func TestLaunchctlListNotFound(t *testing.T) {
	cases := []struct {
		name      string
		exitCode  int
		out       string
		wantFound bool // want = NOT-found
	}{
		{"exit 113 no output", 113, "", true},
		{"exit 113 with output", 113, "Could not find service \"UTMStackAgent\"", true},
		{"exit 1 text notfound", 1, "Could not find service \"X\"", true},
		{"exit 0 loaded", 0, "PID\tStatus\n123\t0", false},
		{"exit 1 permission", 1, "Operation not permitted", false},
		{"exit 5 other failure", 5, "some other error", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := launchctlListNotFound(tc.exitCode, tc.out); got != tc.wantFound {
				t.Fatalf("launchctlListNotFound(%d, %q) = %v, want %v", tc.exitCode, tc.out, got, tc.wantFound)
			}
		})
	}
}

// daemonPlistPath is where kardianos/service writes a system launch daemon
// (optionUserService defaults to false): /Library/LaunchDaemons/<name>.plist.
// launchctl load/unload take that path, not the bare label.
func TestDaemonPlistPath(t *testing.T) {
	got := daemonPlistPath("UTMStackAgent")
	want := "/Library/LaunchDaemons/UTMStackAgent.plist"
	if got != want {
		t.Fatalf("daemonPlistPath(UTMStackAgent) = %q, want %q", got, want)
	}
}

// validLaunchdName accepts the identifier characters launchd labels and
// systemd unit names allow, and rejects anything with path separators or
// traversal so the plist path can never escape /Library/LaunchDaemons.
func TestValidLaunchdName(t *testing.T) {
	valid := []string{"UTMStackAgent", "UTMStackUpdater", "utmstack-collector", "svc.name-1_2", "A"}
	for _, name := range valid {
		if !validLaunchdName(name) {
			t.Fatalf("validLaunchdName(%q) = false, want true", name)
		}
	}
	invalid := []string{"", "UTMStackAgent/", "../evil", "a/b", "a\\b", "a b", "a:b", "-leading", ".hidden", "name*"}
	for _, name := range invalid {
		if validLaunchdName(name) {
			t.Fatalf("validLaunchdName(%q) = true, want false", name)
		}
	}
}

func TestDarwinPlistPaths(t *testing.T) {
	// Rejects invalid / traversal service names.
	if _, err := DarwinPlistPaths("../evil", "/Users/alice"); err == nil {
		t.Fatal("expected error for traversal service name")
	}

	// Valid service + valid absolute home returns both daemon and user agent plists.
	home := filepath.Join(t.TempDir(), "alice")
	got, err := DarwinPlistPaths("UTMStackForwarder", home)
	if err != nil {
		t.Fatalf("DarwinPlistPaths: %v", err)
	}
	wantAgent := filepath.Join(home, "Library", "LaunchAgents", "UTMStackForwarder.plist")
	if len(got) != 2 || got[0] != "/Library/LaunchDaemons/UTMStackForwarder.plist" || got[1] != wantAgent {
		t.Fatalf("DarwinPlistPaths = %v, want [/Library/LaunchDaemons/UTMStackForwarder.plist %s]", got, wantAgent)
	}

	// Unsafe home paths (empty, relative, traversal, root) omit LaunchAgents path safely.
	for _, badHome := range []string{"", "relative/home", "/Users/../etc", string(filepath.Separator)} {
		got, err := DarwinPlistPaths("UTMStackForwarder", badHome)
		if err != nil {
			t.Fatalf("DarwinPlistPaths(%q) unexpected err: %v", badHome, err)
		}
		if len(got) != 1 || got[0] != "/Library/LaunchDaemons/UTMStackForwarder.plist" {
			t.Fatalf("DarwinPlistPaths(%q) = %v, want only daemon plist", badHome, got)
		}
	}
}

func TestRemoveFilesIgnoreMissing(t *testing.T) {
	dir := t.TempDir()
	// Put a non-empty directory first so os.Remove fails on it, followed by a
	// real file and a missing file: RemoveFilesIgnoreMissing must still remove
	// the second file rather than aborting fail-fast.
	nonEmptyDir := filepath.Join(dir, "blocked")
	if err := os.MkdirAll(filepath.Join(nonEmptyDir, "child"), 0755); err != nil {
		t.Fatal(err)
	}
	second := filepath.Join(dir, "second.plist")
	if err := os.WriteFile(second, []byte("plist"), 0644); err != nil {
		t.Fatal(err)
	}
	missing := filepath.Join(dir, "missing.plist")

	err := RemoveFilesIgnoreMissing([]string{nonEmptyDir, second, missing})
	if err == nil {
		t.Fatal("expected error when removing non-empty dir")
	}
	if _, statErr := os.Stat(second); !os.IsNotExist(statErr) {
		t.Fatalf("second plist should have been removed even after earlier error; stat err = %v", statErr)
	}

	// Removing only existing + missing files succeeds cleanly.
	third := filepath.Join(dir, "third.plist")
	if err := os.WriteFile(third, []byte("plist"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := RemoveFilesIgnoreMissing([]string{third, missing}); err != nil {
		t.Fatalf("RemoveFilesIgnoreMissing(existing+missing): %v", err)
	}
	if _, statErr := os.Stat(third); !os.IsNotExist(statErr) {
		t.Fatalf("third plist still exists: %v", statErr)
	}
}
