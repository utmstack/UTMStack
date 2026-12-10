package socai

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/utmstack/go-sdk/v2/store"
	"github.com/utmstack/utmstack/backend/modules/socai/dto"
	"github.com/utmstack/utmstack/backend/pkg/authz"
)

type assessmentDocs struct {
	fakeDocs
	scope store.Scope
}

func (d *assessmentDocs) FetchByID(_ context.Context, s store.Scope, _ string) (json.RawMessage, error) {
	d.scope = s
	return json.RawMessage(d.alert), nil
}

type assessmentPub struct {
	fakePub
	reserved bool
}

func (p *assessmentPub) ClaimAssessment(_ context.Context, _, _ string) (func(context.Context) error, bool, error) {
	if p.reserved {
		return nil, false, nil
	}
	p.reserved = true
	return func(context.Context) error { p.reserved = false; return nil }, true, nil
}

type assessmentClient struct {
	status int
	calls  int
	tenant string
	body   string
}

func (s *assessmentClient) StartAssessment(ctx context.Context, body []byte) (int, []byte, error) {
	s.calls++
	s.tenant = authz.TenantIDFromContext(ctx)
	s.body = string(body)
	return s.status, nil, nil
}
func TestHistoricalAssessment(t *testing.T) {
	d := &assessmentDocs{fakeDocs: fakeDocs{alert: `{"id":"a1","notes":"private analyst note"}`}}
	pub := &assessmentPub{}
	ai := &assessmentClient{status: http.StatusAccepted}
	used := int64(0)
	quota := &AIQuota{
		LimitOf: func(context.Context, string) (int, error) { return 3, nil },
		Consume: func(context.Context, string) (int64, error) { used++; return used, nil },
	}
	tr := NewTriage(fakeConfig{cfg: on()}, quota, nil, d, pub)
	ctx := authz.WithTenantID(context.Background(), "tenant")
	const at = "2020-01-02T12:00:00Z"
	req := func() (string, error) { return tr.requestAssessment(ctx, "tenant", "a1", at, ai) }
	for range 2 {
		if status, err := req(); err != nil || status != "queued" {
			t.Fatalf("status %q, err %v", status, err)
		}
	}
	stamp, _ := time.Parse(time.RFC3339, at)
	if d.scope.Tenant != "tenant" || stamp.Before(d.scope.From) || stamp.After(d.scope.To) || d.scope.To.Sub(d.scope.From) != 2*time.Minute {
		t.Fatal(d.scope)
	}
	if ai.tenant != "tenant" || ai.body != `{"id":"a1"}` || ai.calls != 1 || used != 1 {
		t.Fatalf("request %+v quota %d", ai, used)
	}
	d.alert = `{"id":"a1","notes":"[AI SOC Agent] ","statusObservation":"prior [AI SOC Agent] Reviewed asset"}`
	if status, err := req(); status != "ready" || err != nil || used != 1 {
		t.Fatalf("stored assessment %q, %v, usage %d", status, err, used)
	}
	tr.config = fakeConfig{cfg: &dto.ConfigResponse{Configured: true}}
	if status, err := req(); status != "disabled" || err != nil {
		t.Fatalf("disabled: %q %v", status, err)
	}
}
func TestAssessmentFailuresAreRetryable(t *testing.T) {
	d := &assessmentDocs{fakeDocs: fakeDocs{alert: `{"id":"a1"}`}}
	pub := &assessmentPub{}
	tr := NewTriage(fakeConfig{cfg: on()}, nil, nil, d, pub)
	ai := &assessmentClient{status: http.StatusServiceUnavailable}
	req := func() (string, error) { return tr.requestAssessment(context.Background(), "t", "a1", "", ai) }
	if _, err := req(); err == nil || pub.reserved {
		t.Fatal("failed submission kept reservation")
	}
	tr.quota = &AIQuota{LimitOf: func(context.Context, string) (int, error) { return 0, nil }, Consume: func(context.Context, string) (int64, error) { return 1, nil }}
	if status, _ := req(); status != "quota" || pub.reserved || ai.calls != 1 {
		t.Fatal("quota did not release reservation")
	}
	d.alert = `{"id":"other"}`
	if _, err := req(); err == nil || ai.calls != 1 {
		t.Fatal("submitted the wrong alert")
	}
	d.alert = `{"id":"a1","@timestamp":"` + time.Now().UTC().Format(time.RFC3339Nano) + `"}`
	if status, _ := req(); status != "ingesting" || ai.calls != 1 {
		t.Fatal("duplicated ingestion")
	}
}
