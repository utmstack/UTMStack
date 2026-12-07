package agent

import (
	"context"
	"testing"

	"github.com/utmstack/UTMStack/agent-manager/models"
	"google.golang.org/grpc/metadata"
)

// The registration gate is a pure function: it decides whether the manager may
// hand back the stored AgentKey of an existing (hostname, mac). It must return
// true only when the caller presents BOTH the matching agent id AND the stored
// key. Missing, mismatched, or wrong values all return false — that is what
// stops one tenant endpoint from claiming another endpoint's command channel.
func TestHasAgentKeyProof(t *testing.T) {
	agent := &models.Agent{AgentKey: "stored-key"}
	agent.ID = 42

	cases := []struct {
		name string
		id   string
		key  string
		want bool
	}{
		{"correct id and key", "42", "stored-key", true},
		{"correct id, wrong key", "42", "wrong-key", false},
		{"wrong id, correct key", "43", "stored-key", false},
		{"wrong id, wrong key", "7", "nope", false},
		{"stored key empty, matching id, empty metadata key", "42", "", false},
		{"missing key metadata", "42", "", false},
		{"missing id metadata", "", "stored-key", false},
		{"both metadata missing", "", "", false},
		{"id not a number", "abc", "stored-key", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var ctx context.Context = context.Background()
			if tc.id != "" || tc.key != "" {
				md := metadata.New(map[string]string{})
				if tc.id != "" {
					md.Set("agent-id", tc.id)
				}
				if tc.key != "" {
					md.Set("agent-key", tc.key)
				}
				ctx = metadata.NewIncomingContext(context.Background(), md)
			}
			if got := hasAgentKeyProof(ctx, agent); got != tc.want {
				t.Fatalf("hasAgentKeyProof(id=%q, key=%q) = %v, want %v", tc.id, tc.key, got, tc.want)
			}
		})
	}

	// A request with no metadata context at all must not be treated as proven.
	if hasAgentKeyProof(context.Background(), agent) {
		t.Fatalf("hasAgentKeyProof without any metadata must be false")
	}
}
