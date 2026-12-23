package docker

import (
	"path/filepath"
	"testing"

	"github.com/utmstack/UTMStack/installer/utils"
)

func TestSeedFeedsConfigDisablesContributionAndPreservesAllowlist(t *testing.T) {
	t.Run("fresh install seeds feeds on and feeds_contribution off", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "system_plugins_feeds.yaml")
		if err := seedFeedsConfig(path); err != nil {
			t.Fatalf("seedFeedsConfig: %v", err)
		}

		var got feedsFile
		if err := utils.ReadYAML(path, &got); err != nil {
			t.Fatalf("ReadYAML: %v", err)
		}
		if !got.Plugins["feeds"].Enabled {
			t.Errorf("feeds.enabled = false, want true")
		}
		if got.Plugins["feeds_contribution"].Enabled {
			t.Errorf("feeds_contribution.enabled = true, want false")
		}
	})

	t.Run("upgrade disables existing feeds_contribution while preserving feeds and allowlist", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "system_plugins_feeds.yaml")
		seed := feedsFile{
			Plugins: map[string]feedsCfg{
				"feeds": {
					Enabled:   true,
					Allowlist: []string{"1.1.1.1", "*.example.org"},
				},
				"feeds_contribution": {
					Enabled: true,
				},
			},
		}
		if err := utils.WriteYAML(path, seed); err != nil {
			t.Fatalf("WriteYAML: %v", err)
		}

		if err := seedFeedsConfig(path); err != nil {
			t.Fatalf("seedFeedsConfig: %v", err)
		}

		var got feedsFile
		if err := utils.ReadYAML(path, &got); err != nil {
			t.Fatalf("ReadYAML: %v", err)
		}
		if !got.Plugins["feeds"].Enabled {
			t.Errorf("feeds.enabled = false, want true")
		}
		if got.Plugins["feeds_contribution"].Enabled {
			t.Errorf("feeds_contribution.enabled = true, want false")
		}
		if len(got.Plugins["feeds"].Allowlist) != 2 ||
			got.Plugins["feeds"].Allowlist[0] != "1.1.1.1" ||
			got.Plugins["feeds"].Allowlist[1] != "*.example.org" {
			t.Errorf("feeds.allowlist = %v, want [1.1.1.1 *.example.org]", got.Plugins["feeds"].Allowlist)
		}
	})
}
