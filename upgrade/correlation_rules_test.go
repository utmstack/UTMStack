package upgrade

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestBoundedRuleIdentityRespectsNameMaxAndAvoidsCollisions(t *testing.T) {
	tenant := defaultTenantID.String()

	short := boundedRuleIdentity("Windows Audit Log Cleared", tenant)
	if want := "windows-audit-log-cleared-" + tenant; short != want {
		t.Fatalf("short identity = %q, want %q", short, want)
	}

	prefix := strings.Repeat("windows-new-windows-service-created-very-long-rule-name-", 6)
	idA := boundedRuleIdentity(prefix+"alpha", tenant)
	idB := boundedRuleIdentity(prefix+"beta", tenant)

	if len(idA+".yaml") > maxRuleFilenameBytes {
		t.Fatalf("filename length = %d, exceeds %d", len(idA+".yaml"), maxRuleFilenameBytes)
	}
	if len(idB+".yaml") > maxRuleFilenameBytes {
		t.Fatalf("filename length = %d, exceeds %d", len(idB+".yaml"), maxRuleFilenameBytes)
	}
	if idA == idB {
		t.Fatalf("distinct long names collided on %q", idA)
	}
	if !strings.HasSuffix(idA, "-"+tenant) || !strings.HasSuffix(idB, "-"+tenant) {
		t.Fatalf("identities must keep tenant suffix: %q / %q", idA, idB)
	}
}

func TestSanitizeCELStringEscapes(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "invalid regex escapes in double-quoted string",
			in:   `equals("log.eventCode", "4656") && regexMatch("log.eventDataObjectName", ".*\\\\Windows\\\\System32\\\\lsass\.exe") && !regexMatch("log.eventDataProcessName", ".*\\\\Program Files \(x86\)\\(.*\).*\.exe")`,
			want: `equals("log.eventCode", "4656") && regexMatch("log.eventDataObjectName", ".*\\\\Windows\\\\System32\\\\lsass\\.exe") && !regexMatch("log.eventDataProcessName", ".*\\\\Program Files \\(x86\\)\\(.*\\).*\\.exe")`,
		},
		{
			name: "windows device path invalid escapes",
			in:   `regexMatch("log.eventDataProcessName", "C:\\Windows\\|\Device\Mup\|\\\\")`,
			want: `regexMatch("log.eventDataProcessName", "C:\\Windows\\|\\Device\\Mup\\|\\\\")`,
		},
		{
			name: "preserves valid CEL escapes",
			in:   `contains("log.message", "line1\nline2\t\"quoted\"\\\x41\u0042\U00000043\101")`,
			want: `contains("log.message", "line1\nline2\t\"quoted\"\\\x41\u0042\U00000043\101")`,
		},
		{
			name: "preserves raw strings untouched",
			in:   `regexMatch("log.message", r"C:\Windows\System32\mstsc\.exe")`,
			want: `regexMatch("log.message", r"C:\Windows\System32\mstsc\.exe")`,
		},
		{
			name: "fixes malformed U escape without 8 hex digits",
			in:   `contains("log.message", "C:\Users\Public")`,
			want: `contains("log.message", "C:\\Users\\Public")`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := sanitizeCELStringEscapes(tc.in)
			if got != tc.want {
				t.Errorf("\n got: %s\nwant: %s", got, tc.want)
			}
		})
	}
}

func TestSystemRuleIDsByNameAndAddDisabledRule(t *testing.T) {
	dir := t.TempDir()
	winDir := filepath.Join(dir, "windows")
	if err := os.MkdirAll(winDir, 0o755); err != nil {
		t.Fatal(err)
	}
	ruleYAML := "dataTypes:\n  - wineventlog\nname: Windows Audit Log Was Cleared\nwhere: equals(\"log.eventCode\", \"1102\")\n"
	if err := os.WriteFile(filepath.Join(winDir, "audit_log_was_cleared.yaml"), []byte(ruleYAML), 0o644); err != nil {
		t.Fatal(err)
	}

	idx := systemRuleIDsByName(dir)
	if got := idx["windows audit log was cleared"]; got != "audit_log_was_cleared" {
		t.Fatalf("systemRuleIDsByName = %q, want audit_log_was_cleared", got)
	}

	tenantsPath := filepath.Join(dir, "tenants.yaml")
	if err := addDisabledRule(tenantsPath, "audit_log_was_cleared"); err != nil {
		t.Fatal(err)
	}
	if err := addDisabledRule(tenantsPath, "audit_log_was_cleared"); err != nil {
		t.Fatal(err)
	}

	raw, err := os.ReadFile(tenantsPath)
	if err != nil {
		t.Fatal(err)
	}
	var tf tenantsFile
	if err := yaml.Unmarshal(raw, &tf); err != nil {
		t.Fatal(err)
	}
	if len(tf.Tenants) != 1 || len(tf.Tenants[0].DisabledRules) != 1 || tf.Tenants[0].DisabledRules[0] != "audit_log_was_cleared" {
		t.Fatalf("unexpected tenants.yaml: %+v", tf)
	}
}
