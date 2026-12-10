package database

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	iam_domain "github.com/utmstack/utmstack/backend/modules/iam/domain"
)

// Needs a throwaway Postgres: TEST_PG_DSN="host=... user=... password=... dbname=... sslmode=disable".
func TestBackfillIdentities(t *testing.T) {
	dsn := os.Getenv("TEST_PG_DSN")
	if dsn == "" {
		t.Skip("TEST_PG_DSN not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	_ = db.Migrator().DropTable(&iam_domain.User{}, &iam_domain.Identity{})
	if err := db.AutoMigrate(&iam_domain.Identity{}, &iam_domain.User{}); err != nil {
		t.Fatal(err)
	}

	old := "$2a$10$" + strings.Repeat("o", 53) // bcrypt hashes are 60 characters
	fresh := "$2a$10$" + strings.Repeat("n", 53)
	now := time.Now()
	mk := func(email string, hash *string, status iam_domain.UserStatus, age time.Duration) uuid.UUID {
		u := iam_domain.User{ID: uuid.New(), TenantID: uuid.New(), Email: email, PasswordHash: hash, Status: status, CreatedAt: now, UpdatedAt: now.Add(-age)}
		if err := db.Create(&u).Error; err != nil {
			t.Fatal(err)
		}
		return u.ID
	}
	a1 := mk("Ana@Example.com ", &old, iam_domain.UserStatusActive, 48*time.Hour)
	a2 := mk("ana@example.com", &fresh, iam_domain.UserStatusActive, time.Hour)
	b1 := mk("bob@example.com", nil, iam_domain.UserStatusPending, 0)

	for i := 0; i < 2; i++ { // the second run must change nothing
		if err := BackfillIdentities(db); err != nil {
			t.Fatal(err)
		}
	}

	var n int64
	db.Model(&iam_domain.Identity{}).Count(&n)
	if n != 2 {
		t.Fatalf("identities = %d, want 2 (one per email)", n)
	}
	id := func(u uuid.UUID) uuid.UUID {
		var row iam_domain.User
		if err := db.First(&row, "id = ?", u).Error; err != nil || row.IdentityID == nil {
			t.Fatalf("account %s has no identity: %v", u, err)
		}
		return *row.IdentityID
	}
	if id(a1) != id(a2) || id(a1) == id(b1) {
		t.Fatal("the two accounts of the same email must share an identity, and bob must not")
	}
	var older iam_domain.User
	db.First(&older, "id = ?", a1)
	if older.PasswordHash == nil || *older.PasswordHash != fresh {
		t.Fatal("the older account's copy of the password should agree with the identity")
	}
	var ana iam_domain.Identity
	db.First(&ana, "id = ?", id(a1))
	if ana.Email != "ana@example.com" || ana.PasswordHash == nil || *ana.PasswordHash != fresh {
		t.Fatalf("identity should take the most recently updated active password, got %+v", ana)
	}
}
