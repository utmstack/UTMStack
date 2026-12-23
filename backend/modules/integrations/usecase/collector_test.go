package usecase

import (
	"context"
	"errors"
	"testing"

	"github.com/utmstack/utmstack/backend/modules/integrations/domain"
	"github.com/utmstack/utmstack/backend/pkg/agentmanager/agent"
)

type stubCollectorClient struct {
	tlsResp *agent.ConfigKnowledge
	tlsErr  error
}

func (s *stubCollectorClient) ListCollectors(ctx context.Context, search string, page, size int32, sort string) (*agent.ListCollectorResponse, error) {
	return nil, errors.New("not implemented")
}

func (s *stubCollectorClient) SetCollectorIntegration(ctx context.Context, collectorID uint32, dataType string, kv map[string]string) (*agent.ConfigKnowledge, error) {
	return nil, errors.New("not implemented")
}

func (s *stubCollectorClient) GetCollectorIntegrationState(ctx context.Context, collectorID uint32, dataType string) (*agent.IntegrationStateResponse, error) {
	return nil, errors.New("not implemented")
}

func (s *stubCollectorClient) SetCollectorCertificates(ctx context.Context, collectorID uint32, certPem, keyPem, caPem string) (*agent.ConfigKnowledge, error) {
	return nil, errors.New("not implemented")
}

func (s *stubCollectorClient) GetCollectorCertificatesStatus(ctx context.Context, collectorID uint32) (*agent.ConfigKnowledge, error) {
	return s.tlsResp, s.tlsErr
}

func TestGetTLSStatusParsesForwarderSnakeCasePayload(t *testing.T) {
	// Exact wire shape marshaled by collectors/forwarder/utils/int_tls.go (TLSStatus).
	client := &stubCollectorClient{
		tlsResp: &agent.ConfigKnowledge{
			Accepted:      "true",
			StatusPayload: `{"available":true,"cert_exists":true,"key_exists":true,"ca_exists":true,"valid":true}`,
		},
	}

	uc := NewCollectorUsecase(client)
	got, err := uc.GetTLSStatus(context.Background(), 1)
	if err != nil {
		t.Fatalf("GetTLSStatus() unexpected error: %v", err)
	}
	if !got.Available || !got.CertExists || !got.KeyExists || !got.CAExists || !got.Valid || got.Error != "" {
		t.Fatalf("GetTLSStatus() = %+v, want all true with empty error", got)
	}
}

func TestGetTLSStatusHandlesPartialSnakeCaseAndCamelCasePayloads(t *testing.T) {
	tests := []struct {
		name       string
		payload    string
		wantAvail  bool
		wantCert   bool
		wantKey    bool
		wantCA     bool
		wantValid  bool
		wantErrStr string
	}{
		{
			name:       "snake_case missing CA and invalid cert",
			payload:    `{"available":true,"cert_exists":true,"key_exists":true,"ca_exists":false,"valid":false,"error":"certificate expired"}`,
			wantAvail:  true,
			wantCert:   true,
			wantKey:    true,
			wantCA:     false,
			wantValid:  false,
			wantErrStr: "certificate expired",
		},
		{
			name:      "camelCase compatibility",
			payload:   `{"available":true,"certExists":true,"keyExists":true,"caExists":true,"valid":true}`,
			wantAvail: true,
			wantCert:  true,
			wantKey:   true,
			wantCA:    true,
			wantValid: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			uc := NewCollectorUsecase(&stubCollectorClient{
				tlsResp: &agent.ConfigKnowledge{Accepted: "true", StatusPayload: tc.payload},
			})
			got, err := uc.GetTLSStatus(context.Background(), 7)
			if err != nil {
				t.Fatalf("GetTLSStatus() unexpected error: %v", err)
			}
			if got.Available != tc.wantAvail || got.CertExists != tc.wantCert || got.KeyExists != tc.wantKey ||
				got.CAExists != tc.wantCA || got.Valid != tc.wantValid || got.Error != tc.wantErrStr {
				t.Fatalf("GetTLSStatus() = %+v, want avail=%v cert=%v key=%v ca=%v valid=%v err=%q",
					got, tc.wantAvail, tc.wantCert, tc.wantKey, tc.wantCA, tc.wantValid, tc.wantErrStr)
			}
		})
	}
}

func TestGetTLSStatusErrors(t *testing.T) {
	t.Run("nil client", func(t *testing.T) {
		uc := NewCollectorUsecase(nil)
		_, err := uc.GetTLSStatus(context.Background(), 1)
		if !errors.Is(err, domain.ErrAgentManagerUnavailable) {
			t.Fatalf("err = %v, want ErrAgentManagerUnavailable", err)
		}
	})

	t.Run("rejected query", func(t *testing.T) {
		uc := NewCollectorUsecase(&stubCollectorClient{
			tlsResp: &agent.ConfigKnowledge{Accepted: "false", ErrorMessage: "boom"},
		})
		if _, err := uc.GetTLSStatus(context.Background(), 1); err == nil {
			t.Fatal("expected error for rejected query")
		}
	})

	t.Run("invalid JSON payload", func(t *testing.T) {
		uc := NewCollectorUsecase(&stubCollectorClient{
			tlsResp: &agent.ConfigKnowledge{Accepted: "true", StatusPayload: "{not-json"},
		})
		if _, err := uc.GetTLSStatus(context.Background(), 1); err == nil {
			t.Fatal("expected error for invalid JSON")
		}
	})
}
