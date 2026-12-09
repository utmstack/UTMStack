package usecase

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/iam/connectors"
	"github.com/utmstack/utmstack/backend/modules/iam/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/jwt"
)

// personRepo is one person with several accounts, roles per account.
type personRepo struct {
	fakeUserRepo
	accounts []domain.User
	roles    map[uuid.UUID][]string
}

func (p *personRepo) FindByID(_ context.Context, id uuid.UUID) (*domain.User, error) {
	for i := range p.accounts {
		if p.accounts[i].ID == id {
			return &p.accounts[i], nil
		}
	}
	return nil, nil
}
func (p *personRepo) FindAccountsByIdentity(context.Context, uuid.UUID) ([]domain.User, error) {
	return p.accounts, nil
}
func (p *personRepo) FindRolesByUserID(_ context.Context, id uuid.UUID) ([]domain.Role, error) {
	var out []domain.Role
	for _, n := range p.roles[id] {
		out = append(out, domain.Role{Name: n})
	}
	return out, nil
}

type dirFake struct {
	tenants map[uuid.UUID]connectors.TenantInfo
}

func (d dirFake) Get(_ context.Context, id uuid.UUID) (*connectors.TenantInfo, error) {
	t, ok := d.tenants[id]
	if !ok {
		return nil, errors.New("not found")
	}
	return &t, nil
}
func (d dirFake) All(context.Context) ([]connectors.TenantInfo, error) {
	var out []connectors.TenantInfo
	for _, t := range d.tenants {
		out = append(out, t)
	}
	return out, nil
}

type world struct {
	u                            *authUsecase
	a, b, suspended, inactive    domain.User
	tenA, tenB, tenS, tenI, tenX uuid.UUID
	signer                       *jwt.Signer
}

func newWorld() *world {
	identity := uuid.New()
	w := &world{tenA: uuid.New(), tenB: uuid.New(), tenS: uuid.New(), tenI: uuid.New(), tenX: uuid.New()}
	mk := func(tenant uuid.UUID, st domain.UserStatus) domain.User {
		return domain.User{ID: uuid.New(), TenantID: tenant, IdentityID: &identity, Email: "p@x.io", Status: st}
	}
	w.a, w.b = mk(w.tenA, domain.UserStatusActive), mk(w.tenB, domain.UserStatusActive)
	w.suspended, w.inactive = mk(w.tenS, domain.UserStatusSuspended), mk(w.tenI, domain.UserStatusActive)

	repo := &personRepo{
		accounts: []domain.User{w.a, w.b, w.suspended, w.inactive},
		roles: map[uuid.UUID][]string{
			w.a.ID: {AdminRoleName}, w.b.ID: {UserRoleName},
		},
	}
	w.signer = jwt.NewSigner("test-secret", time.Hour)
	w.u = NewAuthUsecase(repo, nil, noopRefreshRepo{}, nil, w.signer, nil, time.Hour, nil, nil, nil, nil, false).(*authUsecase)
	w.u.SetTenantDirectory(dirFake{tenants: map[uuid.UUID]connectors.TenantInfo{
		w.tenA: {ID: w.tenA, Name: "Alpha", Active: true},
		w.tenB: {ID: w.tenB, Name: "Beta", Active: true},
		w.tenS: {ID: w.tenS, Name: "Gamma", Active: true},
		w.tenI: {ID: w.tenI, Name: "Delta", Active: false},
		w.tenX: {ID: w.tenX, Name: "Other", Active: true},
	}})
	return w
}

func TestListTenantsOnlyShowsWhereThePersonCanActuallyWork(t *testing.T) {
	w := newWorld()
	got, err := w.u.ListTenants(context.Background(), w.a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %+v: want only the two active accounts in active tenants", got)
	}
	for _, m := range got {
		if m.Access != "member" || (m.TenantID == w.tenA) != m.Current {
			t.Fatalf("unexpected entry %+v", m)
		}
	}
	if got[0].Roles[0] != AdminRoleName || got[1].Roles[0] != UserRoleName {
		t.Fatalf("each tenant must show the person's role in it: %+v", got)
	}
}

func TestListTenantsGivesThePlatformEveryTenant(t *testing.T) {
	w := newWorld()
	platform := uuid.MustParse(authz.DefaultTenantID)
	id := uuid.New()
	repo := &personRepo{
		accounts: []domain.User{{ID: id, TenantID: platform, Status: domain.UserStatusActive}},
		roles:    map[uuid.UUID][]string{id: {authz.RoleAdmin}},
	}
	w.u.userRepo = repo
	w.u.SetTenantDirectory(dirFake{tenants: map[uuid.UUID]connectors.TenantInfo{
		platform: {ID: platform, Name: "Platform", Active: true},
		w.tenA:   {ID: w.tenA, Name: "Alpha", Active: true},
		w.tenI:   {ID: w.tenI, Name: "Delta", Active: false},
	}})

	got, err := w.u.ListTenants(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	access := map[uuid.UUID]string{}
	for _, m := range got {
		access[m.TenantID] = m.Access
	}
	if access[platform] != "member" || access[w.tenA] != "platform" || len(access) != 2 {
		t.Fatalf("the platform reaches active tenants as the operator and keeps its own account: %+v", access)
	}
}

func TestSwitchTenantIssuesATokenForTheTargetAccount(t *testing.T) {
	w := newWorld()
	pair, err := w.u.SwitchTenant(context.Background(), w.a.ID, w.tenB, connectors.LoginContext{})
	if err != nil {
		t.Fatal(err)
	}
	claims, err := w.signer.Verify(pair.AccessToken)
	if err != nil {
		t.Fatal(err)
	}
	if claims.TenantID != w.tenB.String() || claims.Subject != w.b.ID.String() {
		t.Fatalf("token is for tenant %s account %s, want Beta's account %s", claims.TenantID, claims.Subject, w.b.ID)
	}
	if claims.Platform {
		t.Fatal("a member of another tenant is not the platform")
	}
}

func TestSwitchTenantRefusesWhatThePersonDoesNotHave(t *testing.T) {
	w := newWorld()
	for name, tenant := range map[string]uuid.UUID{
		"a tenant with no account": w.tenX,
		"a suspended account":      w.tenS,
		"an inactive tenant":       w.tenI,
		"an unknown tenant":        uuid.New(),
	} {
		if _, err := w.u.SwitchTenant(context.Background(), w.a.ID, tenant, connectors.LoginContext{}); !errors.Is(err, domain.ErrTenantNotAccessible) {
			t.Errorf("%s: err = %v, want ErrTenantNotAccessible", name, err)
		}
	}
}
