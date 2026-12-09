package usecase

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"github.com/utmstack/utmstack/backend/modules/iam/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
)

func hashOf(t *testing.T, pw string) *string {
	t.Helper()
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	s := string(h)
	return &s
}

func TestPasswordMatchesUsesTheIdentityNotTheAccount(t *testing.T) {
	identity := &domain.Identity{PasswordHash: hashOf(t, "the-person's")}
	// A tenant admin creating an account cannot make their own password work for someone else's email.
	planted := []domain.User{{PasswordHash: hashOf(t, "planted-by-an-admin")}}

	if !passwordMatches(identity, planted, "the-person's") {
		t.Fatal("the identity's password must work")
	}
	if passwordMatches(identity, planted, "planted-by-an-admin") {
		t.Fatal("an account's own copy must not override the identity")
	}
}

func TestPasswordMatchesUnlinkedAccounts(t *testing.T) {
	one := []domain.User{{PasswordHash: hashOf(t, "pw")}}
	if !passwordMatches(nil, one, "pw") {
		t.Fatal("a single unlinked account keeps working on its own hash")
	}
	two := []domain.User{{PasswordHash: hashOf(t, "a")}, {PasswordHash: hashOf(t, "b")}}
	if passwordMatches(nil, two, "a") || passwordMatches(nil, two, "b") {
		t.Fatal("several unlinked accounts with no identity cannot be told apart, so none may match")
	}
	if passwordMatches(nil, []domain.User{{}}, "") {
		t.Fatal("an account with no password never matches, not even an empty one")
	}
}

func TestPickAccount(t *testing.T) {
	platform := uuid.MustParse(authz.DefaultTenantID)
	other, third := uuid.New(), uuid.New()
	mk := func(tenant uuid.UUID, st domain.UserStatus) domain.User {
		return domain.User{ID: uuid.New(), TenantID: tenant, Status: st}
	}

	accounts := []domain.User{mk(other, domain.UserStatusActive), mk(platform, domain.UserStatusActive)}
	if got := pickAccount(context.Background(), accounts); got.TenantID != other {
		t.Fatal("with no tenant named, the oldest account comes first, even when the platform invited them later")
	}
	ctx := authz.WithTenantID(context.Background(), other.String())
	if got := pickAccount(ctx, accounts); got.TenantID != other {
		t.Fatal("a tenant the request names wins if the person has an account there")
	}
	accounts = []domain.User{mk(other, domain.UserStatusSuspended), mk(third, domain.UserStatusActive)}
	if got := pickAccount(context.Background(), accounts); got.TenantID != third {
		t.Fatal("an account that cannot sign in is skipped when another can")
	}
	accounts = []domain.User{mk(other, domain.UserStatusSuspended)}
	if got := pickAccount(context.Background(), accounts); got.Status != domain.UserStatusSuspended {
		t.Fatal("with nothing usable the first account is returned so its status explains the refusal")
	}
}

func TestLocalAccountsDropsDirectoryOnes(t *testing.T) {
	idp := uuid.New()
	got := localAccounts([]domain.User{{IdentityProviderID: &idp}, {}})
	if len(got) != 1 || got[0].IdentityProviderID != nil {
		t.Fatalf("got %+v", got)
	}
}
