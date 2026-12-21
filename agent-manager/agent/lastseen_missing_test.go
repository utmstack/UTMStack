package agent

import (
	"testing"

	"github.com/utmstack/UTMStack/agent-manager/models"
)

func TestAConnectorThatNeverPingedIsOfflineWithoutError(t *testing.T) {
	s := &LastSeenService{CacheAgentLastSeen: map[uint]models.LastSeen{}, CacheCollectorLastSeen: map[uint]models.LastSeen{}}

	for _, typ := range []string{"agent", "collector"} {
		st, seen, err := s.GetLastSeenStatus(42, typ)
		if err != nil || st != Status_OFFLINE || seen != "" {
			t.Errorf("%s: got %v %q %v", typ, st, seen, err)
		}
	}

	if _, _, err := s.GetLastSeenStatus(42, "other"); err == nil {
		t.Error("an invalid type must still be an error")
	}
}
