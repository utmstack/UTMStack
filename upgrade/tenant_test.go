package upgrade

import (
	"sync"
	"testing"

	"gorm.io/gorm/schema"
)

// currentV12TenantColumns is the tenant table as the v12 backend defines it
// today (backend/modules/tenant/domain/tenant.go: id, name, status,
// limit_max_ai_requests, created_at, updated_at). support_access and domain
// were dropped by backend/migrations/pre/000003_tenant_domain_and_support.up.sql
// and no longer exist on a migrated database.
var currentV12TenantColumns = map[string]bool{
	"id": true, "name": true, "status": true,
	"limit_max_ai_requests": true,
	"created_at":            true, "updated_at": true,
}

// TestTenantRowMatchesCurrentV12Schema guards the v11->v12 converter against
// the current v12 `tenant` table. ensureDefaultTenant issues a GORM Create of
// tenantRow, so every column the struct maps to must exist in the v12 schema,
// otherwise the INSERT fails on a migrated database and the backend panics
// before any user is converted. This is a one-time structural check; it needs
// no database.
func TestTenantRowMatchesCurrentV12Schema(t *testing.T) {
	s, err := schema.Parse(&tenantRow{}, &sync.Map{}, schema.NamingStrategy{IdentifierMaxLength: 64})
	if err != nil {
		t.Fatalf("parse tenantRow schema: %v", err)
	}
	if s.Table != "tenant" {
		t.Fatalf("tenantRow table name = %q, want tenant", s.Table)
	}
	for _, f := range s.Fields {
		if !currentV12TenantColumns[f.DBName] {
			t.Errorf("tenantRow maps to column %q that the current v12 tenant schema does not have; drop the field", f.DBName)
		}
	}
}
