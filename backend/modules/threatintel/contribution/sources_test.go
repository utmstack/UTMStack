package contribution

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/utmstack/go-sdk/v2/store"

	"github.com/utmstack/utmstack/backend/pkg/authz"
)

type fakeFetcher struct {
	byTenant map[string]json.RawMessage
	err      error
	scopes   []store.Scope
	filters  []store.Filter
}

func (f *fakeFetcher) FetchN(_ context.Context, scope store.Scope, filters []store.Filter, _ int) ([]json.RawMessage, error) {
	f.scopes = append(f.scopes, scope)
	f.filters = filters

	if f.err != nil {
		return nil, f.err
	}

	if raw, ok := f.byTenant[scope.Tenant]; ok {
		return []json.RawMessage{raw}, nil
	}

	return nil, nil
}

func TestAnAlertIsReadInThePlatformTenantByIdAndName(t *testing.T) {
	f := &fakeFetcher{byTenant: map[string]json.RawMessage{authz.DefaultTenantID: json.RawMessage(`{"id":"a-1","name":"x"}`)}}

	alert, err := NewAlertSource(f).AlertByID(context.Background(), "a-1", "x")
	if err != nil || alert.ID != "a-1" {
		t.Fatalf("%+v %v", alert, err)
	}

	if len(f.scopes) != 1 || f.scopes[0].Tenant != authz.DefaultTenantID {
		t.Errorf("scopes %+v", f.scopes)
	}

	if len(f.filters) != 2 || f.filters[0].Field != "id" || f.filters[1].Field != "name" {
		t.Errorf("filters %+v", f.filters)
	}
}

func TestAnAlertOutsideThePlatformTenantIsLookedForAcrossTenants(t *testing.T) {
	f := &fakeFetcher{byTenant: map[string]json.RawMessage{store.AllTenants: json.RawMessage(`{"id":"a-1"}`)}}

	if _, err := NewAlertSource(f).AlertByID(context.Background(), "a-1", "x"); err != nil {
		t.Fatal(err)
	}

	if len(f.scopes) != 2 || f.scopes[1].Tenant != store.AllTenants {
		t.Errorf("scopes %+v", f.scopes)
	}
}

func TestAnAlertWithoutANameIsReadByIdOnly(t *testing.T) {
	f := &fakeFetcher{byTenant: map[string]json.RawMessage{authz.DefaultTenantID: json.RawMessage(`{"id":"a-1"}`)}}

	if _, err := NewAlertSource(f).AlertByID(context.Background(), "a-1", ""); err != nil {
		t.Fatal(err)
	}

	if len(f.filters) != 1 {
		t.Errorf("filters %+v", f.filters)
	}
}

func TestAnAlertThatCannotBeReadIsAnError(t *testing.T) {
	for name, f := range map[string]*fakeFetcher{
		"fetch":     {err: errors.New("gone")},
		"not found": {},
		"decode":    {byTenant: map[string]json.RawMessage{authz.DefaultTenantID: json.RawMessage(`not json`)}},
		"no id":     {byTenant: map[string]json.RawMessage{authz.DefaultTenantID: json.RawMessage(`{"name":"x"}`)}},
	} {
		if _, err := NewAlertSource(f).AlertByID(context.Background(), "a-1", "x"); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestAnInvalidIncidentIdIsRejectedBeforeAnyRead(t *testing.T) {
	if _, err := NewIncidentSource(nil, nil).IncidentAlerts(context.Background(), "nope"); err == nil {
		t.Error("expected an error")
	}
}
