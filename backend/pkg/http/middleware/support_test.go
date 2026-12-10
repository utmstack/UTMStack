package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/pkg/authz"
)

const otherTenant = "8f1c1b8e-0000-4000-8000-000000000001"

// enter runs setActor for a credential that names a tenant by header, and reports what the request was
// allowed to become. exists says whether the named tenant exists.
func enter(t *testing.T, method, target string, exists bool, a Actor) (*authz.Actor, bool) {
	t.Helper()

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(method, "/x", nil)
	c.Request.Header.Set(TenantHeader, target)

	tenantExists := func(context.Context, string) error {
		if !exists {
			return errors.New("no such tenant")
		}
		return nil
	}

	if !setActor(c, a, tenantExists, nil) {
		return nil, false
	}
	return ActorFromGin(c), true
}

func platformAdmin() Actor {
	return Actor{
		UserID:      uuid.New(),
		SessionID:   uuid.New(),
		Roles:       []string{authz.RoleAdmin},
		Permissions: []string{"alerts.read", "alerts.write", "users.read", "users.delete"},
		TenantID:    authz.DefaultTenantID,
	}
}

// The platform works inside any tenant, reads and writes alike, without the tenant having to allow it.
func TestPlatformEntersAnyTenant(t *testing.T) {
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodDelete} {
		a := platformAdmin()
		actor, ok := enter(t, method, otherTenant, true, a)
		if !ok {
			t.Fatalf("%s: the platform was turned away from a tenant", method)
		}
		if actor.TenantID != otherTenant {
			t.Errorf("%s: tenant = %q, want the one named", method, actor.TenantID)
		}
		if !slices.Equal(actor.Permissions, a.Permissions) {
			t.Errorf("%s: permissions = %v, want them untouched", method, actor.Permissions)
		}
	}
}

func TestPlatformCannotEnterATenantThatDoesNotExist(t *testing.T) {
	if _, ok := enter(t, http.MethodGet, otherTenant, false, platformAdmin()); ok {
		t.Error("a tenant that does not exist was entered")
	}
}

// Working inside any tenant is the platform's, not a door between customers: an administrator of one
// customer stays inside it.
func TestATenantAdministratorCannotEnterAnotherTenant(t *testing.T) {
	a := platformAdmin()
	a.TenantID = "some-other-customer"

	if _, ok := enter(t, http.MethodGet, otherTenant, true, a); ok {
		t.Error("a tenant administrator crossed into another tenant by naming it")
	}
}

// Belonging to the default tenant is not itself the platform plane; an analyst there is an ordinary user.
func TestPlatformRequiresAdminNotJustDefaultTenant(t *testing.T) {
	a := platformAdmin()
	a.Roles = []string{"ROLE_USER"}

	if _, ok := enter(t, http.MethodGet, otherTenant, true, a); ok {
		t.Error("a non-administrator of the default tenant crossed into a tenant")
	}
}

// An API key has no session. Entering a customer's tenant is a person looking at its data, and a key
// outlives the reason it was issued for.
func TestPlatformKeysWithoutASessionCannotEnter(t *testing.T) {
	a := platformAdmin()
	a.SessionID = uuid.Nil

	if _, ok := enter(t, http.MethodGet, otherTenant, true, a); ok {
		t.Error("an API key crossed into a tenant by naming it")
	}
}

// Naming its own tenant is not a crossing, so nothing about the request changes.
func TestOwnTenantHeaderIsNotACrossing(t *testing.T) {
	a := platformAdmin()

	actor, ok := enter(t, http.MethodDelete, a.TenantID, false, a)
	if !ok {
		t.Fatal("naming its own tenant turned a request away")
	}
	if actor.Support != "" || !slices.Equal(actor.Permissions, a.Permissions) {
		t.Errorf("support = %q permissions = %v, want the request untouched", actor.Support, actor.Permissions)
	}
}

func TestReadOnlyPermissionsIsAnAllowlist(t *testing.T) {
	got := authz.ReadOnlyPermissions([]string{
		"alerts.read", "alerts.write", "users.delete", "checkEmailConfiguration", "tenant.read",
	})
	want := []string{"alerts.read", "tenant.read"}

	if !slices.Equal(got, want) {
		t.Errorf("ReadOnlyPermissions = %v, want %v", got, want)
	}
}
