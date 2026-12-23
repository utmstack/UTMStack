package usecase

import (
	"testing"

	"github.com/utmstack/utmstack/backend/modules/threatintel/dto"
	"github.com/utmstack/utmstack/backend/modules/threatintel/repository"
)

func TestFeedsServiceDisablesAutomatedContribution(t *testing.T) {
	store := repository.NewConfigStore(t.TempDir())
	if err := store.Update(func(c *repository.FeedsConfig) {
		c.FeedsEnabled.Enabled = true
		c.FeedsEnabled.Allowlist = []string{"8.8.8.8", "*.example.com"}
		c.FeedsContributionEnabled.Enabled = true
	}); err != nil {
		t.Fatalf("seed config: %v", err)
	}

	svc := NewFeedsService(store, nil)

	status, err := svc.Status()
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if !status.FeedsEnabled {
		t.Errorf("FeedsEnabled = false, want true")
	}
	if status.FeedsContributionEnabled {
		t.Errorf("FeedsContributionEnabled = true, want false")
	}
	if len(status.Allowlist) != 2 || status.Allowlist[0] != "8.8.8.8" || status.Allowlist[1] != "*.example.com" {
		t.Errorf("Allowlist = %v, want [8.8.8.8 *.example.com]", status.Allowlist)
	}

	if err := svc.SetEnabled(dto.FeedsToggleRequest{
		FeedsEnabled:             false,
		FeedsContributionEnabled: true,
	}); err != nil {
		t.Fatalf("SetEnabled: %v", err)
	}

	persisted, err := store.Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if persisted.FeedsEnabled.Enabled {
		t.Errorf("persisted FeedsEnabled = true, want false")
	}
	if persisted.FeedsContributionEnabled.Enabled {
		t.Errorf("persisted FeedsContributionEnabled = true, want false")
	}
	if len(persisted.FeedsEnabled.Allowlist) != 2 {
		t.Errorf("persisted Allowlist = %v, want preserved", persisted.FeedsEnabled.Allowlist)
	}
}
