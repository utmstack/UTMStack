package schema

import (
	"os"
	"path/filepath"
	"testing"
)

func writeTempFile(t *testing.T, name, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestResolveWindowsEventChannelsMergesCustomIntoDefaults(t *testing.T) {
	path := writeTempFile(t, "windows-event-channels.yml",
		"channels:\n  - Security\n  - Microsoft-Windows-DHCP-Server/Operational\n  - security\n  - \"\"\n")

	channels, skipped, err := ResolveWindowsEventChannels(path, []string{"Security", "System"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{"Security", "System", "Microsoft-Windows-DHCP-Server/Operational"}
	if len(channels) != len(want) {
		t.Fatalf("got %v, want %v", channels, want)
	}
	for i := range want {
		if channels[i] != want[i] {
			t.Fatalf("got %v, want %v", channels, want)
		}
	}

	// "Security" and the case-insensitive "security" duplicate a default,
	// and the blank entry is dropped: three skips.
	if len(skipped) != 3 {
		t.Fatalf("got %d skipped entries, want 3: %v", len(skipped), skipped)
	}
}

func TestResolveWindowsEventChannelsMalformedYAMLKeepsDefaults(t *testing.T) {
	path := writeTempFile(t, "windows-event-channels.yml", "channels: [unclosed\n")

	channels, _, err := ResolveWindowsEventChannels(path, []string{"Security", "System"})
	if err == nil {
		t.Fatal("expected an error for malformed YAML, got nil")
	}

	// The resolver must never return fewer channels than the defaults:
	// a mid-write editor save reads as broken and degrades to defaults.
	want := []string{"Security", "System"}
	if len(channels) != len(want) {
		t.Fatalf("got %v, want %v", channels, want)
	}
	for i := range want {
		if channels[i] != want[i] {
			t.Fatalf("got %v, want %v", channels, want)
		}
	}
}
