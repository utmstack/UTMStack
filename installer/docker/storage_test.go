package docker

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/utmstack/UTMStack/installer/config"
	"gopkg.in/yaml.v3"
)

func TestStorageConfigReadsAlertsAndLogsByIdFirst(t *testing.T) {
	ch := buildStorageConfig("pw", nil).Primary.ClickHouse
	for _, dataset := range []string{"logs", "alerts"} {
		if ch.IDColumns[dataset] != "id" {
			t.Errorf("%s has no id column: %v", dataset, ch.IDColumns)
		}
	}
	if ch.VersionColumns["alerts"] != "lastUpdate" {
		t.Errorf("alerts version column = %q, want lastUpdate", ch.VersionColumns["alerts"])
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

func TestFindOpenSearchParsesRealDockerPSJSON(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		switch {
		case len(arg) >= 1 && arg[0] == "ps":
			return []string{
				`{"ID":"2f588f6436a0","Image":"ghcr.io/utmstack/utmstack/opensearch:latest","Labels":"com.docker.stack.namespace=utmstack,com.docker.swarm.service.name=utmstack_node1","Names":"utmstack_node1.1.d625l5z2olunx4yidk5r1y3bt","State":"running"}`,
			}, nil
		case len(arg) >= 1 && arg[0] == "inspect":
			return []string{
				`["JAVA_HOME=/usr/share/opensearch/jdk","OPENSEARCH_INITIAL_ADMIN_PASSWORD=os-secret-pw"]`,
				`{"9200/tcp":null}`,
				`{"utmstack_default":{"IPAddress":"10.0.1.56"}}`,
			}, nil
		default:
			t.Fatalf("unexpected docker command: %v", arg)
			return nil, nil
		}
	}

	found, info, err := findOpenSearch()
	if err != nil {
		t.Fatalf("findOpenSearch() error: %v", err)
	}
	if !found || info == nil {
		t.Fatalf("expected OpenSearch to be found, got found=%v info=%+v", found, info)
	}
	if info.ServiceName != "node1" {
		t.Errorf("ServiceName = %q, want %q", info.ServiceName, "node1")
	}
	if info.URL != "node1:9200" {
		t.Errorf("URL = %q, want %q", info.URL, "node1:9200")
	}
	if info.Password != "os-secret-pw" {
		t.Errorf("Password = %q, want %q", info.Password, "os-secret-pw")
	}
}

func TestFindOpenSearchFallsBackToSwarmServiceDuringColdBoot(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		cmd := strings.Join(arg, " ")
		switch {
		case strings.HasPrefix(cmd, "ps "):
			// Cold boot race: OpenSearch container has not reached State=running yet.
			return []string{
				`{"ID":"111111111111","Image":"ghcr.io/utmstack/utmstack/postgres:latest","Names":"utmstack_postgres.1.abc","State":"running"}`,
			}, nil
		case strings.HasPrefix(cmd, "service ls"):
			return []string{
				`{"ID":"pxacpd6efq21","Image":"ghcr.io/utmstack/utmstack/opensearch:latest","Mode":"replicated","Name":"utmstack_node1","Replicas":"0/1"}`,
			}, nil
		case strings.HasPrefix(cmd, "service inspect"):
			return []string{
				`["cluster.name=utmstack","OPENSEARCH_INITIAL_ADMIN_PASSWORD=swarm-os-pw"]`,
			}, nil
		default:
			t.Fatalf("unexpected docker command: %v", arg)
			return nil, nil
		}
	}

	found, info, err := findOpenSearch()
	if err != nil {
		t.Fatalf("findOpenSearch() error: %v", err)
	}
	if !found || info == nil {
		t.Fatalf("expected OpenSearch Swarm service fallback to succeed, got found=%v info=%+v", found, info)
	}
	if info.ServiceName != "node1" {
		t.Errorf("ServiceName = %q, want %q", info.ServiceName, "node1")
	}
	if info.URL != "node1:9200" {
		t.Errorf("URL = %q, want %q", info.URL, "node1:9200")
	}
	if info.Password != "swarm-os-pw" {
		t.Errorf("Password = %q, want %q", info.Password, "swarm-os-pw")
	}
}

func TestEnsureStorageConfigFallsBackToPersistedConfigWhenDockerMissesOpenSearch(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		return nil, nil
	}

	dir := t.TempDir()
	conf := &config.Config{
		DataDir:            dir,
		Password:           "ch-pass",
		OpenSearchPassword: "persisted-os-pass",
	}

	if err := EnsureStorageConfig(conf, true); err != nil {
		t.Fatalf("EnsureStorageConfig() error: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(dir, "storage", "storage.yaml"))
	if err != nil {
		t.Fatalf("read storage.yaml: %v", err)
	}
	var got storageYAML
	if err := yaml.Unmarshal(raw, &got); err != nil {
		t.Fatalf("unmarshal storage.yaml: %v", err)
	}
	if got.Secondary == nil || got.Secondary.OpenSearch == nil {
		t.Fatalf("expected secondary OpenSearch in storage.yaml when persisted config carries OpenSearchPassword, got: %s", string(raw))
	}
	if got.Secondary.OpenSearch.Password != "persisted-os-pass" {
		t.Errorf("secondary password = %q, want %q", got.Secondary.OpenSearch.Password, "persisted-os-pass")
	}
	if len(got.Secondary.OpenSearch.URLs) != 1 || got.Secondary.OpenSearch.URLs[0] != "https://node1:9200" {
		t.Errorf("secondary URLs = %v, want [https://node1:9200]", got.Secondary.OpenSearch.URLs)
	}
}

func TestEnsureStorageConfigFreshInstallOmitsSecondary(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		t.Fatalf("fresh install should not probe docker for secondary OpenSearch: %v", arg)
		return nil, nil
	}

	dir := t.TempDir()
	conf := &config.Config{
		DataDir:  dir,
		Password: "ch-pass",
	}

	if err := EnsureStorageConfig(conf, false); err != nil {
		t.Fatalf("EnsureStorageConfig() error: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(dir, "storage", "storage.yaml"))
	if err != nil {
		t.Fatalf("read storage.yaml: %v", err)
	}
	var got storageYAML
	if err := yaml.Unmarshal(raw, &got); err != nil {
		t.Fatalf("unmarshal storage.yaml: %v", err)
	}
	if got.Secondary != nil {
		t.Fatalf("fresh install must not include secondary OpenSearch, got: %+v", got.Secondary)
	}
}

func TestShouldEnableSecondaryOpenSearch(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	t.Run("persisted config keeps secondary enabled even when docker returns empty", func(t *testing.T) {
		dockerRun = func(arg ...string) ([]string, error) { return nil, nil }
		ok, err := ShouldEnableSecondaryOpenSearch(&config.Config{OpenSearchPassword: "pw"})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !ok {
			t.Fatal("expected true when OpenSearchPassword is set")
		}
	})

	t.Run("fresh v12 config without opensearch stays disabled", func(t *testing.T) {
		dockerRun = func(arg ...string) ([]string, error) { return nil, nil }
		ok, err := ShouldEnableSecondaryOpenSearch(&config.Config{})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if ok {
			t.Fatal("expected false when neither docker nor config has OpenSearch")
		}
	})
}

func TestFindOpenSearchFromServicesIgnoresUnrelatedDashboardsAndScaledToZero(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		cmd := strings.Join(arg, " ")
		switch {
		case strings.HasPrefix(cmd, "ps "):
			return nil, nil
		case strings.HasPrefix(cmd, "service ls"):
			return []string{
				`{"ID":"svc1","Image":"opensearchproject/opensearch:2.19.0","Name":"otherstack_opensearch","Replicas":"1/1"}`,
				`{"ID":"svc2","Image":"opensearchproject/opensearch-dashboards:2.19.0","Name":"utmstack_dashboards","Replicas":"1/1"}`,
				`{"ID":"svc3","Image":"ghcr.io/utmstack/utmstack/opensearch:latest","Name":"utmstack_node1","Replicas":"0/0"}`,
			}, nil
		default:
			t.Fatalf("unexpected docker command: %v", arg)
			return nil, nil
		}
	}

	found, info, err := findOpenSearch()
	if err != nil {
		t.Fatalf("findOpenSearch() error: %v", err)
	}
	if found || info != nil {
		t.Fatalf("expected unrelated/dashboards/scaled-to-zero services to be ignored, got found=%v info=%+v", found, info)
	}
}

func TestNormalizeOpenSearchServiceNameRejectsInvalidHostChars(t *testing.T) {
	if got := normalizeOpenSearchServiceName("utmstack_node1.1.abc123"); got != "node1" {
		t.Errorf("got %q, want node1", got)
	}
	for _, bad := range []string{"x@attacker.example", "node1/path", "node1:9200"} {
		if got := normalizeOpenSearchServiceName(bad); got != "" {
			t.Errorf("normalizeOpenSearchServiceName(%q) = %q, want empty", bad, got)
		}
	}
}
