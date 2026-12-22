package docker

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStorageConfigReadsAlertsAndLogsByIdFirst(t *testing.T) {
	ch := buildStorageConfig("pw", nil).Primary.ClickHouse
	for _, dataset := range []string{"logs", "alerts"} {
		if ch.IDColumns[dataset] != "id" {
			t.Errorf("%s has no id column: %v", dataset, ch.IDColumns)
		}
	}
}

func TestStorageConfigDoesNotAppendKeywordToOpenSearchID(t *testing.T) {
	cfg := buildStorageConfig("pw", &osSecondaryInfo{URL: "node1:9200", Username: "admin", Password: "secret"})
	if cfg.Secondary == nil || cfg.Secondary.OpenSearch == nil {
		t.Fatal("expected secondary OpenSearch configuration")
	}
	for _, f := range cfg.Secondary.OpenSearch.KeywordFields {
		if f == "id" {
			t.Fatalf("secondary OpenSearch keywordFields must not include \"id\" (v11 indices map id directly as keyword): %v", cfg.Secondary.OpenSearch.KeywordFields)
		}
	}
}

func TestPreserveSecondaryWindowKeepsCutoverAndExpires(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "storage.yaml")
	prev := `primary:
  engine: clickhouse
secondary:
  engine: opensearch
  cutover: "2026-12-17T16:19:53Z"
  expires: "2027-03-17T16:19:53Z"
`
	if err := os.WriteFile(path, []byte(prev), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := buildStorageConfig("pw", &osSecondaryInfo{URL: "node1:9200", Username: "admin", Password: "secret"})
	preserveSecondaryWindow(&cfg, path)

	if cfg.Secondary.Cutover != "2026-12-17T16:19:53Z" {
		t.Errorf("cutover = %q, want 2026-12-17T16:19:53Z", cfg.Secondary.Cutover)
	}
	if cfg.Secondary.Expires != "2027-03-17T16:19:53Z" {
		t.Errorf("expires = %q, want 2027-03-17T16:19:53Z", cfg.Secondary.Expires)
	}
}
