package dependency

import (
	"os"
	"path/filepath"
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
