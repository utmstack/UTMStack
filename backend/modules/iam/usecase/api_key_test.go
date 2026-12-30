package usecase

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/iam/connectors"
	"github.com/utmstack/utmstack/backend/modules/iam/domain"
	"github.com/utmstack/utmstack/backend/modules/iam/dto"
	"github.com/utmstack/utmstack/backend/pkg/secret"
)

type fakeAPIKeyRepo struct {
	connectors.APIKeyRepository
	byHash map[string]*domain.APIKey
	byID   map[uuid.UUID]*domain.APIKey
	byName map[string]*domain.APIKey
}

func newFakeAPIKeyRepo() *fakeAPIKeyRepo {
	return &fakeAPIKeyRepo{
		byHash: make(map[string]*domain.APIKey),
		byID:   make(map[uuid.UUID]*domain.APIKey),
		byName: make(map[string]*domain.APIKey),
	}
}

func (r *fakeAPIKeyRepo) FindByNameAndUser(_ context.Context, name string, _ uuid.UUID) (*domain.APIKey, error) {
	return r.byName[name], nil
}

func (r *fakeAPIKeyRepo) FindByIDAndUser(_ context.Context, id, _ uuid.UUID) (*domain.APIKey, error) {
	return r.byID[id], nil
}

func (r *fakeAPIKeyRepo) FindByHash(_ context.Context, hash string) (*domain.APIKey, error) {
	return r.byHash[hash], nil
}

func (r *fakeAPIKeyRepo) Create(_ context.Context, k *domain.APIKey) error {
	if k.ID == uuid.Nil {
		k.ID = uuid.New()
	}
	r.byID[k.ID] = k
	r.byName[k.Name] = k
	r.byHash[k.KeyHash] = k
	return nil
}

func (r *fakeAPIKeyRepo) Update(_ context.Context, k *domain.APIKey) error {
	r.byID[k.ID] = k
	r.byName[k.Name] = k
	r.byHash[k.KeyHash] = k
	return nil
}

type fakeAPIKeyUserRepo struct {
	connectors.UserRepository
	user *domain.User
}

func (r *fakeAPIKeyUserRepo) FindByID(_ context.Context, id uuid.UUID) (*domain.User, error) {
	if r.user != nil && r.user.ID == id {
		return r.user, nil
	}
	return nil, nil
}

func (r *fakeAPIKeyUserRepo) FindPermissionsByUserID(_ context.Context, _ uuid.UUID) ([]string, error) {
	return []string{"alerts.read"}, nil
}

func (r *fakeAPIKeyUserRepo) FindRolesByUserID(_ context.Context, _ uuid.UUID) ([]domain.Role, error) {
	return []domain.Role{{Name: "ROLE_ADMIN"}}, nil
}

func TestIPAllowed(t *testing.T) {
	cases := []struct {
		name       string
		allowedCSV string
		remoteIP   string
		want       bool
	}{
		{"empty_whitelist_allows_any_ip", "", "192.0.2.99", true},
		{"whitespace_whitelist_allows_any_ip", "   ", "", true},
		{"exact_ipv4_match", "198.51.100.10", "198.51.100.10", true},
		{"ipv4_mapped_ipv6_matches_ipv4", "198.51.100.10", "::ffff:198.51.100.10", true},
		{"ipv4_matches_ipv4_mapped_whitelist", "::ffff:198.51.100.10", "198.51.100.10", true},
		{"exact_ipv6_match", "2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001", true},
		{"cidr_v4_match", "203.0.113.0/24", "203.0.113.42", true},
		{"cidr_v4_matches_ipv4_mapped_ipv6", "203.0.113.0/24", "::ffff:203.0.113.42", true},
		{"cidr_v4_mismatch", "203.0.113.0/24", "192.0.2.1", false},
		{"exact_ipv4_mismatch", "198.51.100.10", "192.0.2.99", false},
		{"valid_whitelist_rejects_empty_remote", "198.51.100.10", "", false},
		{"valid_whitelist_rejects_remote_with_port", "198.51.100.10", "198.51.100.10:54321", false},
		{"malformed_entry_never_matches_empty_remote", "not-an-ip", "", false},
		{"malformed_entry_never_matches_ip_with_port", "10.0.0.999", "192.0.2.99:443", false},
		{"mixed_list_with_malformed_entry_rejects_empty_remote", "198.51.100.10, bad-entry", "", false},
		{"mixed_list_with_malformed_entry_still_matches_valid_ip", "bad-entry, 198.51.100.10", "198.51.100.10", true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ipAllowed(tc.allowedCSV, tc.remoteIP); got != tc.want {
				t.Errorf("ipAllowed(%q, %q) = %v, want %v", tc.allowedCSV, tc.remoteIP, got, tc.want)
			}
		})
	}
}

func TestAPIKeyCreateAndUpdateValidateAllowedIP(t *testing.T) {
	repo := newFakeAPIKeyRepo()
	uc := NewAPIKeyUsecase(repo, &fakeAPIKeyUserRepo{})
	ctx := context.Background()
	uid := uuid.New()

	// Reject malformed IP/CIDR on Create.
	for _, bad := range [][]string{{"not-an-ip"}, {"198.51.100.10", "10.0.0.999"}, {"203.0.113.0/99"}} {
		if _, err := uc.Create(ctx, uid, dto.APIKeyUpsertRequest{Name: "bad-key", AllowedIP: bad}); !errors.Is(err, domain.ErrAPIKeyInvalidAllowedIP) {
			t.Errorf("Create(%v) err = %v, want ErrAPIKeyInvalidAllowedIP", bad, err)
		}
	}

	// Accept valid IPs/CIDRs and blank entries.
	created, err := uc.Create(ctx, uid, dto.APIKeyUpsertRequest{
		Name:      "good-key",
		AllowedIP: []string{"198.51.100.10", "203.0.113.0/24", "2001:db8::/32", ""},
	})
	if err != nil {
		t.Fatalf("Create valid key failed: %v", err)
	}

	// Reject malformed IP on Update without mutating stored value.
	if _, err := uc.Update(ctx, uid, created.ID, dto.APIKeyUpsertRequest{
		Name:      "good-key",
		AllowedIP: []string{"198.51.100.10", "bad-host"},
	}); !errors.Is(err, domain.ErrAPIKeyInvalidAllowedIP) {
		t.Fatalf("Update with bad IP err = %v, want ErrAPIKeyInvalidAllowedIP", err)
	}
}

func TestAPIKeyAuthenticateEnforcesWhitelistAndExpiry(t *testing.T) {
	repo := newFakeAPIKeyRepo()
	uid := uuid.New()
	tid := uuid.New()
	userRepo := &fakeAPIKeyUserRepo{
		user: &domain.User{
			ID:       uid,
			TenantID: tid,
			Email:    "analyst@example.com",
			Status:   domain.UserStatusActive,
		},
	}
	uc := NewAPIKeyUsecase(repo, userRepo)
	ctx := context.Background()

	future := time.Now().UTC().Add(time.Hour)
	past := time.Now().UTC().Add(-time.Hour)

	addKey := func(raw, allowed string, exp *time.Time) {
		_ = repo.Create(ctx, &domain.APIKey{
			ID:        uuid.New(),
			TenantID:  tid,
			UserID:    uid,
			Name:      raw,
			KeyHash:   secret.HashSHA256(raw),
			AllowedIP: allowed,
			ExpiresAt: exp,
		})
	}

	addKey("k-valid", "198.51.100.10,203.0.113.0/24", &future)
	addKey("k-expired", "198.51.100.10", &past)
	addKey("k-legacy-bad", "198.51.100.10,not-an-ip", &future)

	if _, err := uc.Authenticate(ctx, "k-valid", "::ffff:198.51.100.10"); err != nil {
		t.Fatalf("expected IPv4-mapped IPv6 to pass, got %v", err)
	}
	if _, err := uc.Authenticate(ctx, "k-valid", "203.0.113.7"); err != nil {
		t.Fatalf("expected CIDR match to pass, got %v", err)
	}
	if _, err := uc.Authenticate(ctx, "k-valid", "192.0.2.5"); !errors.Is(err, domain.ErrAPIKeyInvalid) {
		t.Fatalf("expected non-whitelisted IP to fail with ErrAPIKeyInvalid, got %v", err)
	}
	if _, err := uc.Authenticate(ctx, "k-expired", "198.51.100.10"); !errors.Is(err, domain.ErrAPIKeyInvalid) {
		t.Fatalf("expected expired key to fail with ErrAPIKeyInvalid, got %v", err)
	}
	if _, err := uc.Authenticate(ctx, "k-legacy-bad", ""); !errors.Is(err, domain.ErrAPIKeyInvalid) {
		t.Fatalf("expected empty clientIP with legacy malformed entry to fail closed, got %v", err)
	}
	if _, err := uc.Authenticate(ctx, "k-legacy-bad", "192.0.2.9:443"); !errors.Is(err, domain.ErrAPIKeyInvalid) {
		t.Fatalf("expected unparseable clientIP with legacy malformed entry to fail closed, got %v", err)
	}
}
