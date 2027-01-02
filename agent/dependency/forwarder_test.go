package dependency

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestLegacyIntegrationsEnabled(t *testing.T) {
	cases := map[string]struct {
		content string
		want    bool
	}{
		"tcp enabled":  {`{"integrations":{"firewall-cisco-asa":{"tcp_port":{"enabled":true,"value":"1470"},"udp_port":{"enabled":false}}}}`, true},
		"udp enabled":  {`{"integrations":{"syslog":{"udp_port":{"enabled":true,"value":"7014"}}}}`, true},
		"file enabled": {`{"integrations":{},"file_integrations":{"nginx":{"enabled":true,"paths":["x"]}}}`, true},
		"all disabled": {`{"integrations":{"syslog":{"tcp_port":{"enabled":false},"udp_port":{"enabled":false}}}}`, false},
		"unreadable":   {`not json`, false},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), legacyCollectorConfigName)
			if err := os.WriteFile(path, []byte(c.content), 0644); err != nil {
				t.Fatal(err)
			}
			if got, _ := legacyIntegrationsEnabled(path); got != c.want {
				t.Fatalf("got %v, want %v", got, c.want)
			}
		})
	}
	if got, err := legacyIntegrationsEnabled(filepath.Join(t.TempDir(), "missing.json")); got || err != nil {
		t.Fatal("missing file must not count as enabled")
	}
}

// The forwarder lives at a path fixed per platform, not under the agent. The UI
// and the README publish these paths, so a drift here is a broken install
// command for every adopted host.
func TestForwarderDir(t *testing.T) {
	c := map[string]string{
		"linux":   "/opt/utmstack-forwarder",
		"darwin":  "/opt/utmstack-forwarder",
		"windows": filepath.Join("C:\\Program Files", "UTMStack", "UTMStack Forwarder"),
	}
	for goos, want := range c {
		t.Run(goos, func(t *testing.T) {
			t.Setenv("ProgramFiles", `C:\Program Files`)
			if got := forwarderDirFor(goos); got != want {
				t.Fatalf("forwarderDirFor(%q) = %q, want %q", goos, got, want)
			}
		})
	}
}

// The private key must never end up world- or group-readable after the copy,
// and the CA must arrive under the name the forwarder reads.
func TestCopyLegacyTLS(t *testing.T) {
	c := map[string]struct {
		files map[string]string
	}{
		"copies renamed ca and keeps key private": {
			files: map[string]string{
				"integration.crt":    "cert",
				"integration.key":    "key",
				"integration-ca.crt": "ca",
				"utm.key":            "agent key that must not travel",
			},
		},
		"missing ca is not an error": {
			files: map[string]string{"integration.crt": "cert", "integration.key": "key"},
		},
	}
	for name, tc := range c {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			src := filepath.Join(dir, "agent-certs")
			dst := filepath.Join(dir, "fwd-certs")
			if err := os.MkdirAll(src, 0755); err != nil {
				t.Fatal(err)
			}
			for n, body := range tc.files {
				if err := os.WriteFile(filepath.Join(src, n), []byte(body), 0644); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.Chmod(filepath.Join(src, "integration.key"), 0600); err != nil {
				t.Fatal(err)
			}

			if err := copyLegacyTLSInto(src, dst); err != nil {
				t.Fatalf("copyLegacyTLS: %v", err)
			}

			wantFiles := map[string]string{
				"integration.crt": "cert",
				"integration.key": "key",
			}
			if _, ok := tc.files["integration-ca.crt"]; ok {
				wantFiles["integration_ca.crt"] = "ca"
			}
			got, err := os.ReadDir(dst)
			if err != nil {
				t.Fatal(err)
			}
			if len(got) != len(wantFiles) {
				t.Fatalf("copied %d files, want %d", len(got), len(wantFiles))
			}
			for _, e := range got {
				body, ok := wantFiles[e.Name()]
				if !ok {
					t.Fatalf("unexpected file %q copied", e.Name())
				}
				data, err := os.ReadFile(filepath.Join(dst, e.Name()))
				if err != nil {
					t.Fatal(err)
				}
				if string(data) != body {
					t.Fatalf("%s = %q, want %q", e.Name(), data, body)
				}
			}
			info, err := os.Stat(filepath.Join(dst, "integration.key"))
			if err != nil {
				t.Fatal(err)
			}
			if perm := info.Mode().Perm(); perm != 0600 {
				t.Fatalf("private key mode = %o, want 0600", perm)
			}
		})
	}
}

// A source directory with no TLS material is a no-op, not an error: most hosts
// never loaded certificates.
func TestCopyLegacyTLSNoSource(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "no-such-certs")
	if err := copyLegacyTLSInto(missing, filepath.Join(t.TempDir(), "dst")); err != nil {
		t.Fatalf("missing source must not error, got %v", err)
	}
}

// The Windows binary name is what the server publishes per architecture; the
// download must land under the name adopt runs.
func TestForwarderBinaryName(t *testing.T) {
	if runtime.GOOS == "windows" {
		if got := forwarderBinaryName(); got != "utmstack_forwarder.exe" {
			t.Fatalf("got %q", got)
		}
		return
	}
	if got := forwarderBinaryName(); got != "utmstack_forwarder" {
		t.Fatalf("got %q", got)
	}
}

func TestForwarderRemoteNameFor(t *testing.T) {
	cases := []struct {
		goos   string
		goarch string
		want   string
	}{
		{"linux", "amd64", "utmstack_forwarder"},
		{"linux", "arm64", "utmstack_forwarder_linux_arm64"},
		{"windows", "amd64", "utmstack_forwarder_windows_amd64.exe"},
		{"windows", "arm64", "utmstack_forwarder_windows_arm64.exe"},
		{"darwin", "arm64", "utmstack_forwarder_darwin_arm64"},
		{"darwin", "amd64", "utmstack_forwarder_darwin_amd64"},
	}
	for _, tc := range cases {
		if got := forwarderRemoteNameFor(tc.goos, tc.goarch); got != tc.want {
			t.Fatalf("forwarderRemoteNameFor(%q, %q) = %q, want %q", tc.goos, tc.goarch, got, tc.want)
		}
	}
}

func TestHasInstalledForwarderRequiresBinaryAndConfig(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "utmstack_forwarder")
	if hasInstalledForwarder(bin) {
		t.Fatal("empty dir must not count as installed forwarder")
	}

	// Only binary present (manual `curl` mid-install): must NOT trigger adopt!
	if err := os.WriteFile(bin, []byte("binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	if hasInstalledForwarder(bin) {
		t.Fatal("binary without collector-config.yml must not count as installed forwarder")
	}

	// Once collector-config.yml exists, forwarder is tracked for updates.
	if err := os.WriteFile(filepath.Join(dir, forwarderConfigName), []byte("server: 1.2.3.4\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !hasInstalledForwarder(bin) {
		t.Fatal("binary + collector-config.yml must count as installed forwarder")
	}
}

func TestReadWriteForwarderVersion(t *testing.T) {
	dir := t.TempDir()
	if got := readForwarderVersion(dir); got != "" {
		t.Fatalf("missing version.json returned %q, want empty", got)
	}
	if err := writeForwarderVersion(dir, "1.0.1"); err != nil {
		t.Fatalf("writeForwarderVersion() error = %v", err)
	}
	if got := readForwarderVersion(dir); got != "1.0.1" {
		t.Fatalf("readForwarderVersion() = %q, want 1.0.1", got)
	}
}
