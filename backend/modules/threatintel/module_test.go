package threatintel

import (
	"context"
	"testing"
	"time"

	"github.com/utmstack/utmstack/backend/modules/threatintel/repository"
)

func TestContributionRemainsDisabledEvenWhenConfigFlagIsTrue(t *testing.T) {
	dir := t.TempDir()
	store := repository.NewConfigStore(dir)
	if err := store.Update(func(c *repository.FeedsConfig) {
		c.FeedsEnabled.Enabled = true
		c.FeedsContributionEnabled.Enabled = true
	}); err != nil {
		t.Fatalf("seed config: %v", err)
	}

	mod := NewModule(t.TempDir(), dir, nil, nil)
	if mod.contributionEnabled() {
		t.Fatal("contributionEnabled() = true, want false")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	mod.Start(ctx)
}
