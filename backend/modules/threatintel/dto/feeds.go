package dto

// FeedsStatus is what an operator can be told about the ThreatWinds feed:
// whether this instance sends to it and whether it has credentials. The
// credentials themselves are never part of an answer.
type FeedsStatus struct {
	FeedsEnabled             bool     `json:"feeds_enabled"`
	FeedsContributionEnabled bool     `json:"feeds_contribution_enabled"`
	Allowlist                []string `json:"allowlist"`
}

type FeedsToggleRequest struct {
	FeedsEnabled             bool `json:"feeds_enabled"`
	FeedsContributionEnabled bool `json:"feeds_contribution_enabled"`
}

// FeedsAllowlistRequest is the whole allowlist, as one comma- or newline-
// separated value: the endpoint replaces it, never patches it.
type FeedsAllowlistRequest struct {
	Value string `json:"value"`
}

// FeedsAllowlistResponse is what was actually stored, normalized.
type FeedsAllowlistResponse struct {
	Allowlist []string `json:"allowlist"`
}
