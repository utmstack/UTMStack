package usecase

import (
	"github.com/utmstack/utmstack/backend/modules/threatintel/dto"
	"github.com/utmstack/utmstack/backend/modules/threatintel/repository"
	"github.com/utmstack/utmstack/backend/pkg/secret"
)

// FeedsService owns what the feeds plugin runs on. The plugin reads the file
// and never asks for it: a secret served over the config API comes back
// withheld, which is what left the plugin re-registering with ThreatWinds on
// every boot.
type FeedsService struct {
	store  *repository.ConfigStore
	cipher *secret.Cipher
}

func NewFeedsService(store *repository.ConfigStore, cipher *secret.Cipher) *FeedsService {
	return &FeedsService{store: store, cipher: cipher}
}

func (s *FeedsService) Status() (dto.FeedsStatus, error) {
	cfg, err := s.store.Load()
	if err != nil {
		return dto.FeedsStatus{}, err
	}
	return dto.FeedsStatus{
		FeedsEnabled:             cfg.FeedsEnabled.Enabled,
		FeedsContributionEnabled: false,
		Allowlist:                cfg.FeedsEnabled.Allowlist,
	}, nil
}

// SetEnabled updates whether this instance checks events against ThreatWinds feeds.
// Automated contribution is kept off because contributions must be explicit
// analyst-initiated actions.
func (s *FeedsService) SetEnabled(feeds_status dto.FeedsToggleRequest) error {
	return s.store.Update(func(c *repository.FeedsConfig) {
		c.FeedsEnabled.Enabled = feeds_status.FeedsEnabled
		c.FeedsContributionEnabled.Enabled = false
	})
}

// SetAllowlist replaces the IPs, CIDRs and domains the feed matcher must not
// alert on. The store normalizes and persists the value; this service only
// hands it over and reports what was stored.
func (s *FeedsService) SetAllowlist(value string) (dto.FeedsAllowlistResponse, error) {
	if err := s.store.SetAllowlist(value); err != nil {
		return dto.FeedsAllowlistResponse{}, err
	}
	cfg, err := s.store.Load()
	if err != nil {
		return dto.FeedsAllowlistResponse{}, err
	}
	return dto.FeedsAllowlistResponse{Allowlist: cfg.FeedsEnabled.Allowlist}, nil
}
