package repository

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/utmstack/utmstack/backend/modules/eventprocessing/domain"
)

func TestRuleStoreCreateBoundsLongFilenames(t *testing.T) {
	dir := t.TempDir()
	store := NewRuleStore(filepath.Join(dir, "system"), filepath.Join(dir, "user"), nil)
	tenantID := DefaultTenantID

	prefix := strings.Repeat("windows-new-service-created-custom-rule-", 8)
	srA, err := store.Create(domain.Rule{Name: prefix + "a", Where: "true"}, tenantID)
	if err != nil {
		t.Fatalf("create rule A: %v", err)
	}
	srB, err := store.Create(domain.Rule{Name: prefix + "b", Where: "true"}, tenantID)
	if err != nil {
		t.Fatalf("create rule B: %v", err)
	}

	if base := filepath.Base(srA.RelPath); len(base) > maxRuleFilenameBytes {
		t.Fatalf("filename %q length %d exceeds %d", base, len(base), maxRuleFilenameBytes)
	}
	if base := filepath.Base(srB.RelPath); len(base) > maxRuleFilenameBytes {
		t.Fatalf("filename %q length %d exceeds %d", base, len(base), maxRuleFilenameBytes)
	}
	if srA.RelPath == srB.RelPath {
		t.Fatalf("distinct long names collided on %q", srA.RelPath)
	}
}
