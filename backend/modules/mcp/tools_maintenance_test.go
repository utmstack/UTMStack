package mcp

import (
	"os"
	"strings"
	"testing"
)

// Maintenance windows control updates for the entire instance (matching the
// platform-only middleware in modules/maintenancewindow/routes.go). Every MCP
// maintenance_window.* tool must therefore require Platform: true so an MSSP
// tenant admin cannot read or alter platform update windows over MCP.
func TestMaintenanceWindowToolsRequirePlatformGate(t *testing.T) {
	src, err := os.ReadFile("tools_maintenance.go")
	if err != nil {
		t.Fatalf("read tools_maintenance.go: %v", err)
	}
	content := string(src)

	for _, perm := range []string{`"maintenancewindow.read"`, `"maintenancewindow.write"`} {
		idx := 0
		found := 0
		for {
			pos := strings.Index(content[idx:], perm)
			if pos < 0 {
				break
			}
			found++
			lineStart := strings.LastIndex(content[:idx+pos], "\n") + 1
			lineEnd := strings.Index(content[idx+pos:], "\n")
			if lineEnd < 0 {
				lineEnd = len(content) - (idx + pos)
			}
			line := content[lineStart : idx+pos+lineEnd]
			if !strings.Contains(line, "Platform: true") {
				t.Errorf("tools_maintenance.go gate for %s is missing Platform: true: %s", perm, strings.TrimSpace(line))
			}
			idx += pos + len(perm)
		}
		if found == 0 {
			t.Fatalf("expected Gate with permission %s in tools_maintenance.go", perm)
		}
	}
}
