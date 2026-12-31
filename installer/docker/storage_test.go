package docker

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

func TestStorageConfigKeywordFieldsCoversCommonTextFieldsWithoutBreakingNumericOrKeywordFields(t *testing.T) {
	cfg := buildStorageConfig("pw", &osSecondaryInfo{URL: "node1:9200", Username: "admin", Password: "secret"})
	kw := make(map[string]bool)
	for _, f := range cfg.Secondary.OpenSearch.KeywordFields {
		kw[f] = true
	}
	for _, want := range []string{"target.host", "origin.user", "adversary.host", "category", "action"} {
		if !kw[want] {
			t.Errorf("expected %q in secondary OpenSearch keywordFields: %v", want, cfg.Secondary.OpenSearch.KeywordFields)
		}
	}
	for _, forbid := range []string{"id", "parentId", "severity", "status"} {
		if kw[forbid] {
			t.Errorf("must not include %q in global secondary keywordFields: %v", forbid, cfg.Secondary.OpenSearch.KeywordFields)
		}
	}
}

func TestReconcileCutoverWindow(t *testing.T) {
	mustTime := func(s string) time.Time {
		t.Helper()
		ts, err := parseTimestampUTC(s)
		if err != nil {
			t.Fatalf("parseTimestampUTC(%q): %v", s, err)
		}
		return ts
	}

	cases := []struct {
		name        string
		curCutover  string
		curExpires  string
		bounds      storageBoundaries
		wantCutover string
		wantExpires string
		wantChanged bool
	}{
		{
			name:       "drifted cutover with OS logs and alerts snaps to osLogsMax+1s",
			curCutover: "2026-12-29T12:52:20Z",
			curExpires: "2027-03-29T12:52:20Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-14 19:06:36.688"),
				chLogsMin:   mustTime("2026-12-14 18:50:18.175"),
				osAlertsMax: mustTime("2026-12-14T18:14:28.294Z"),
				osLogsMax:   mustTime("2026-12-14T18:56:09.959Z"),
			},
			wantCutover: "2026-12-14T18:56:10Z",
			wantExpires: "2027-03-29T12:52:20Z",
			wantChanged: true,
		},
		{
			name:       "drifted cutover with empty OS clamps before earliest CH data",
			curCutover: "2026-12-17T14:32:43Z",
			curExpires: "2027-03-17T14:32:43Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-11 20:07:06.587"),
				chLogsMin:   mustTime("2026-12-11 15:27:57.207"),
			},
			wantCutover: "2026-12-11T15:27:56Z",
			wantExpires: "2027-03-17T14:32:43Z",
			wantChanged: true,
		},
		{
			name:       "drifted cutover with OS alerts newer than OS logs snaps to osAlertsMax+1s",
			curCutover: "2026-12-21T15:00:00Z",
			curExpires: "2027-03-21T15:00:00Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-14 19:00:00"),
				osAlertsMax: mustTime("2026-12-14T18:55:00Z"),
				osLogsMax:   mustTime("2026-12-14T18:50:00Z"),
			},
			wantCutover: "2026-12-14T18:55:01Z",
			wantExpires: "2027-03-21T15:00:00Z",
			wantChanged: true,
		},
		{
			name:       "aligned host remains unchanged even when backfilled CH logs predate cutover",
			curCutover: "2026-12-17T16:19:53Z",
			curExpires: "2027-03-17T16:19:53Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-17 16:28:22.123"),
				chLogsMin:   mustTime("2026-12-16 19:58:17.456"),
				osAlertsMax: mustTime("2026-12-17T16:12:47.578Z"),
				osLogsMax:   mustTime("2026-12-17T16:21:45.080Z"),
			},
			wantCutover: "2026-12-17T16:19:53Z",
			wantExpires: "2027-03-17T16:19:53Z",
			wantChanged: false,
		},
		{
			name:       "slightly early cutover nudges past final v11 alerts without overlapping CH alerts",
			curCutover: "2026-12-17T16:57:21Z",
			curExpires: "2027-03-17T16:57:21Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-17 17:43:08.018"),
				chLogsMin:   mustTime("2026-12-17 16:43:43.389"),
				osAlertsMax: mustTime("2026-12-17T16:57:51.300Z"),
				osLogsMax:   mustTime("2026-12-17T16:44:23.195Z"),
			},
			wantCutover: "2026-12-17T16:57:52Z",
			wantExpires: "2027-03-17T16:57:21Z",
			wantChanged: true,
		},
		{
			name:       "drifted cutover with zero alerts but >1h log gap reconciles to osLogsMax+1s",
			curCutover: "2026-12-21T15:00:00Z",
			curExpires: "2027-03-21T15:00:00Z",
			bounds: storageBoundaries{
				chLogsMin: mustTime("2026-12-14 16:11:20"),
				osLogsMax: mustTime("2026-12-14T16:11:17Z"),
			},
			wantCutover: "2026-12-14T16:11:18Z",
			wantExpires: "2027-03-21T15:00:00Z",
			wantChanged: true,
		},
		{
			name:       "fresh upgrade or unreachable containers leaves cutover untouched",
			curCutover: "2026-12-31T10:00:00Z",
			curExpires: "2027-03-31T10:00:00Z",
			bounds:     storageBoundaries{},
			wantCutover: "2026-12-31T10:00:00Z",
			wantExpires: "2027-03-31T10:00:00Z",
			wantChanged: false,
		},
		{
			name:       "expires before new cutover is extended by 90 days",
			curCutover: "2026-12-17T16:57:21Z",
			curExpires: "2026-12-17T16:57:30Z",
			bounds: storageBoundaries{
				chAlertsMin: mustTime("2026-12-17 17:43:08"),
				osAlertsMax: mustTime("2026-12-17T16:57:51Z"),
			},
			wantCutover: "2026-12-17T16:57:52Z",
			wantExpires: "2027-03-17T16:57:52Z",
			wantChanged: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotCutover, gotExpires, gotChanged := reconcileCutoverWindow(tc.curCutover, tc.curExpires, tc.bounds)
			if gotChanged != tc.wantChanged {
				t.Fatalf("changed = %v, want %v (cutover=%q)", gotChanged, tc.wantChanged, gotCutover)
			}
			if gotCutover != tc.wantCutover {
				t.Errorf("cutover = %q, want %q", gotCutover, tc.wantCutover)
			}
			if gotExpires != tc.wantExpires {
				t.Errorf("expires = %q, want %q", gotExpires, tc.wantExpires)
			}
		})
	}
}

func TestParseTimestampUTCIgnoresEpochZero(t *testing.T) {
	ts, err := parseTimestampUTC("1970-01-01 00:00:00.000")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if !ts.IsZero() {
		t.Fatalf("expected epoch zero to normalize to zero time, got %v", ts)
	}
}

func TestEnsureStorageConfigReconcilesDriftedCutoverOnDisk(t *testing.T) {
	origDocker := dockerRun
	origProbe := storageBoundaryProbe
	t.Cleanup(func() {
		dockerRun = origDocker
		storageBoundaryProbe = origProbe
	})

	dockerRun = func(arg ...string) ([]string, error) { return nil, nil }
	storageBoundaryProbe = func(*storageYAML) storageBoundaries {
		alMin, _ := parseTimestampUTC("2026-12-14 19:06:36.688")
		osLgMax, _ := parseTimestampUTC("2026-12-14T18:56:09.959Z")
		return storageBoundaries{chAlertsMin: alMin, osLogsMax: osLgMax}
	}

	dir := t.TempDir()
	storageDir := filepath.Join(dir, "storage")
	if err := os.MkdirAll(storageDir, 0o755); err != nil {
		t.Fatal(err)
	}
	drifted := `primary:
  engine: clickhouse
secondary:
  engine: opensearch
  cutover: "2026-12-29T12:52:20Z"
  expires: "2027-03-29T12:52:20Z"
`
	if err := os.WriteFile(filepath.Join(storageDir, "storage.yaml"), []byte(drifted), 0o644); err != nil {
		t.Fatal(err)
	}

	conf := &config.Config{
		DataDir:            dir,
		Password:           "ch-pass",
		OpenSearchPassword: "os-pass",
	}
	if err := EnsureStorageConfig(conf, true); err != nil {
		t.Fatalf("EnsureStorageConfig: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(storageDir, "storage.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var got storageYAML
	if err := yaml.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if got.Secondary.Cutover != "2026-12-14T18:56:10Z" {
		t.Fatalf("cutover = %q, want 2026-12-14T18:56:10Z", got.Secondary.Cutover)
	}
}

func TestProbeClickHouseAndOpenSearchBoundsParsesDockerExecOutput(t *testing.T) {
	orig := dockerRun
	t.Cleanup(func() { dockerRun = orig })

	dockerRun = func(arg ...string) ([]string, error) {
		cmd := strings.Join(arg, " ")
		switch {
		case strings.HasPrefix(cmd, "ps -qf name=utmstack_clickhouse"):
			return []string{"ch123"}, nil
		case strings.Contains(cmd, "FROM utmstack.alerts"):
			return []string{"2026-12-14 19:06:36.688"}, nil
		case strings.Contains(cmd, "FROM utmstack.logs"):
			return []string{"1970-01-01 00:00:00.000"}, nil
		case strings.HasPrefix(cmd, "ps --format json"):
			return []string{`{"ID":"os456","Image":"ghcr.io/utmstack/utmstack/opensearch:latest","State":"running"}`}, nil
		case strings.Contains(cmd, "v11-alert-*/_search"):
			return []string{`{"hits":{"hits":[{"_source":{"@timestamp":"2026-12-14T18:14:28.294Z"}}]}}`}, nil
		case strings.Contains(cmd, "v11-log-*/_search"):
			return []string{`{"hits":{"hits":[{"_source":{"@timestamp":"2026-12-14T18:56:09.959Z"}}]}}`}, nil
		default:
			t.Fatalf("unexpected docker command: %v", arg)
			return nil, nil
		}
	}

	chAl, chLg := probeClickHouseBounds("pw")
	if chAl.Format(time.RFC3339) != "2026-12-14T19:06:36Z" {
		t.Errorf("chAl = %v, want 2026-12-14T19:06:36Z", chAl)
	}
	if !chLg.IsZero() {
		t.Errorf("chLg = %v, want zero for epoch-zero empty table", chLg)
	}

	osAl, osLg := probeOpenSearchBounds("admin", "pw")
	if osAl.Format(time.RFC3339) != "2026-12-14T18:14:28Z" {
		t.Errorf("osAl = %v, want 2026-12-14T18:14:28Z", osAl)
	}
	if osLg.Format(time.RFC3339) != "2026-12-14T18:56:09Z" {
		t.Errorf("osLg = %v, want 2026-12-14T18:56:09Z", osLg)
	}
}
