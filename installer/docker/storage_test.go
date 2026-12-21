package docker

import "testing"

func TestStorageConfigReadsAlertsAndLogsByIdFirst(t *testing.T) {
	ch := buildStorageConfig("pw", nil).Primary.ClickHouse
	for _, dataset := range []string{"logs", "alerts"} {
		if ch.IDColumns[dataset] != "id" {
			t.Errorf("%s has no id column: %v", dataset, ch.IDColumns)
		}
	}
}
