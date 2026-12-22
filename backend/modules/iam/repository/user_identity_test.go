package repository

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"github.com/utmstack/utmstack/backend/modules/iam/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/tenancy"
)

// Needs a throwaway Postgres: TEST_PG_DSN="host=... user=... password=... dbname=... sslmode=disable".
func TestAccountsShareOneIdentityAcrossTenants(t *testing.T) {
	dsn := os.Getenv("TEST_PG_DSN")
	if dsn == "" {
		t.Skip("TEST_PG_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Migrator().DropTable(&domain.User{}, &domain.Identity{})
	if err := db.AutoMigrate(&domain.Identity{}, &domain.User{}); err != nil {
		t.Fatal(err)
	}
	if err := tenancy.Register(db, func() bool { return true }); err != nil {
		t.Fatal(err)
	}

	repo := NewUserRepository(db)
	tenantA, tenantB := uuid.New().String(), uuid.New().String()
	inA := authz.WithTenantID(context.Background(), tenantA)
	inB := authz.WithTenantID(context.Background(), tenantB)

	bcryptLike := func(c string) *string { s := "$2a$10$" + strings.Repeat(c, 53); return &s }
	mineHash, plantedHash := bcryptLike("m"), bcryptLike("p")

	a := &domain.User{Email: "Pat@Example.com", PasswordHash: mineHash, Status: domain.UserStatusActive}
	if err := repo.Create(inA, a); err != nil {
		t.Fatal(err)
	}
	// Another tenant adds the same person, trying to set a password of its own.
	b := &domain.User{Email: "pat@example.com", PasswordHash: plantedHash, Status: domain.UserStatusActive}
	if err := repo.Create(inB, b); err != nil {
		t.Fatal(err)
	}

	if a.IdentityID == nil || b.IdentityID == nil || *a.IdentityID != *b.IdentityID {
		t.Fatal("both accounts must hang from the same identity")
	}
	if *b.PasswordHash != *mineHash {
		t.Fatal("the second tenant must not get to choose the person's password")
	}

	accounts, identity, err := repo.FindAccountsByEmail(context.Background(), " PAT@example.com")
	if err != nil || len(accounts) != 2 || identity == nil {
		t.Fatalf("accounts=%d identity=%v err=%v", len(accounts), identity, err)
	}

	// Tenant B cannot change the password of tenant A's account...
	if err := repo.UpdatePassword(inB, a.ID, *plantedHash); err == nil {
		t.Fatal("a tenant reached another tenant's account")
	}
	// ...and the owner changing it from one tenant changes it for the person.
	if err := repo.UpdatePassword(inA, a.ID, *plantedHash); err != nil {
		t.Fatal(err)
	}
	accounts, identity, _ = repo.FindAccountsByEmail(context.Background(), "pat@example.com")
	if *identity.PasswordHash != *plantedHash {
		t.Fatal("identity password not updated")
	}
	for _, acc := range accounts {
		if *acc.PasswordHash != *plantedHash {
			t.Fatalf("account in tenant %s kept the old password", acc.TenantID)
		}
	}

	// Case 1 (#3331): Invite (NULL password) -> RemoveUser deletes orphaned identity ->
	// recreating the same email as a local user preserves its password.
	pending := &domain.User{Email: "local1@example.com", PasswordHash: nil, Status: domain.UserStatusPending}
	if err := repo.Create(inA, pending); err != nil {
		t.Fatal(err)
	}
	if err := repo.RemoveUser(inA, pending.ID); err != nil {
		t.Fatal(err)
	}
	localHash := bcryptLike("l")
	recreated := &domain.User{Email: "local1@example.com", PasswordHash: localHash, Status: domain.UserStatusActive}
	if err := repo.Create(inA, recreated); err != nil {
		t.Fatal(err)
	}
	if recreated.PasswordHash == nil || *recreated.PasswordHash != *localHash {
		t.Fatalf("recreated local user lost password hash: %v", recreated.PasswordHash)
	}
	_, id1, err := repo.FindAccountsByEmail(context.Background(), "local1@example.com")
	if err != nil || id1 == nil || id1.PasswordHash == nil || *id1.PasswordHash != *localHash {
		t.Fatalf("identity password not persisted after recreate: id=%+v err=%v", id1, err)
	}

	// Case 2 (#3331): Existing identity with NULL password (e.g. unaccepted invite in tenant A)
	// gets its password set when tenant B creates a local user with a password.
	pendingA := &domain.User{Email: "local2@example.com", PasswordHash: nil, Status: domain.UserStatusPending}
	if err := repo.Create(inA, pendingA); err != nil {
		t.Fatal(err)
	}
	localHash2 := bcryptLike("z")
	localB := &domain.User{Email: "local2@example.com", PasswordHash: localHash2, Status: domain.UserStatusActive}
	if err := repo.Create(inB, localB); err != nil {
		t.Fatal(err)
	}
	if localB.PasswordHash == nil || *localB.PasswordHash != *localHash2 {
		t.Fatalf("local user over NULL identity lost password hash: %v", localB.PasswordHash)
	}
	_, id2, err := repo.FindAccountsByEmail(context.Background(), "local2@example.com")
	if err != nil || id2 == nil || id2.PasswordHash == nil || *id2.PasswordHash != *localHash2 {
		t.Fatalf("identity password not updated from NULL: id=%+v err=%v", id2, err)
	}
}
