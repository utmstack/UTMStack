package docker

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
	"gopkg.in/yaml.v3"
)

type storageYAML struct {
	Primary   StorageEngine  `yaml:"primary"`
	Secondary *storageSecond `yaml:"secondary,omitempty"`
}

type StorageEngine struct {
	Engine     string     `yaml:"engine"`
	ClickHouse *storageCH `yaml:"clickhouse,omitempty"`
	OpenSearch *storageOS `yaml:"opensearch,omitempty"`
}

type storageCH struct {
	Addr           []string          `yaml:"addr"`
	Database       string            `yaml:"database"`
	Username       string            `yaml:"username"`
	Password       string            `yaml:"password"`
	TenantColumn   string            `yaml:"tenantColumn"`
	TimeColumn     string            `yaml:"timeColumn"`
	DataTypeColumn string            `yaml:"dataTypeColumn"`
	Tables         map[string]string `yaml:"tables"`
	TextColumns    map[string]string `yaml:"textColumns"`
	IDColumns      map[string]string `yaml:"idColumns"`
	VersionColumns map[string]string `yaml:"versionColumns,omitempty"`
}

type storageOS struct {
	URLs              []string                 `yaml:"urls"`
	Username          string                   `yaml:"username"`
	Password          string                   `yaml:"password"`
	TenantField       string                   `yaml:"tenantField"`
	TimestampField    string                   `yaml:"timestampField"`
	RetentionPolicyID string                   `yaml:"retentionPolicyId"`
	KeywordFields     []string                 `yaml:"keywordFields"`
	Layout            map[string]storageLayout `yaml:"layout"`
}

type storageLayout struct {
	Prefix          string `yaml:"prefix"`
	IncludeDataType bool   `yaml:"includeDataType"`
	DateFormat      string `yaml:"dateFormat"`
}

type FieldMap = map[string]map[string]any

type storageSecond struct {
	StorageEngine   `yaml:",inline"`
	Cutover         string   `yaml:"cutover"`
	Expires         string   `yaml:"expires"`
	Tenant          string   `yaml:"tenant"`
	TimeRemap		string	 `yaml:"timeRemap"`
	Datasets        []string `yaml:"datasets"`
	TolerateFailure bool     `yaml:"tolerateFailure"`
	FieldValueMaps  FieldMap `yaml:"fieldValueMaps"`
}
type osSecondaryInfo struct {
	URL         string
	ServiceName string
	Username    string
	Password    string
}

func buildStorageConfig(password string, secondary *osSecondaryInfo) storageYAML {
	cfg := storageYAML{
		Primary: StorageEngine{
			Engine: "clickhouse",
			ClickHouse: &storageCH{
				Addr:           []string{"clickhouse:9000"},
				Database:       "utmstack",
				Username:       "default",
				Password:       password,
				TenantColumn:   "tenantId",
				TimeColumn:     "@timestamp",
				DataTypeColumn: "dataType",
				Tables:         map[string]string{"logs": "logs", "alerts": "alerts", "statistics": "statistics", "user_profile_history": "user_profile_history"},
				TextColumns:    map[string]string{"logs": "raw"},
				// alerts too: a read names the ids first, from columns that cost nothing, and only then
				// materialises the rows picked. Without it every lookup in the alerts table, the group
				// search of the correlator included, read the JSON columns (events, history, lastEvent)
				// of every row it filtered.
				IDColumns: map[string]string{"logs": "id", "alerts": "id"},
				// alerts is ReplacingMergeTree(lastUpdate) under global final=1:
				// pairing versionColumns with idColumns lets the ClickHouse
				// driver deduplicate selected IDs with SETTINGS final = 0 and
				// LIMIT 1 BY instead of triggering PrimaryKeyExpand across the
				// whole table.
				VersionColumns: map[string]string{"alerts": "lastUpdate"},
			},
		},
	}
	if secondary != nil {
		now := time.Now().UTC()
		cfg.Secondary = &storageSecond{
			TimeRemap: "2006-01-02 15:04:05.000",// clickhouse time format
			StorageEngine: StorageEngine{
				Engine: "opensearch",
				OpenSearch: &storageOS{
					URLs: []string{"https://" + secondary.URL},
					KeywordFields: []string{
						"dataType", "name", "dataSource", "category", "technique",
						"action", "actionResult", "protocol",
						"adversary.host", "adversary.ip", "adversary.user",
						"target.host", "target.ip", "target.user",
						"origin.host", "origin.user",
					},
					Username:          secondary.Username,
					Password:          secondary.Password,
					TenantField:       "tenantId",
					TimestampField:    "@timestamp",
					RetentionPolicyID: "utmstack-logs-retention",
					Layout:            map[string]storageLayout{"logs": {Prefix: "v11-log", IncludeDataType: true}, "alerts": {Prefix: "v11-alert", DateFormat: "2006-01-02"}},
				},
			},
			FieldValueMaps: FieldMap{
				"status": map[string]any{
					"Automatic review": 1,
					"Open":             2,
					"In review":        3,
					"Completed":        5,
				},
				"severity": map[string]any{
					"high":   3,
					"medium": 2,
					"low":    1,
				},
			},
			Cutover:         now.Format(time.RFC3339),
			Expires:         now.Add(90 * 24 * time.Hour).Format(time.RFC3339),
			Tenant:          "ce66672c-e36d-4761-a8c8-90058fee1a24",
			Datasets:        []string{"logs", "alerts"},
			TolerateFailure: true,
		}
	}
	return cfg
}

func EnsureStorageConfig(conf *config.Config, withOpenSearchSecondary bool) error {
	var secondary *osSecondaryInfo
	if withOpenSearchSecondary {
		found, info, err := findOpenSearch()
		if err == nil && found && info != nil {
			secondary = info
			if secondary.Password == "" && conf.OpenSearchPassword != "" {
				secondary.Password = conf.OpenSearchPassword
			}
			if secondary.ServiceName == "" && conf.OpenSearchServiceName != "" {
				secondary.ServiceName = normalizeOpenSearchServiceName(conf.OpenSearchServiceName)
			}
		} else if conf.OpenSearchPassword != "" || conf.OpenSearchServiceName != "" {
			svc := normalizeOpenSearchServiceName(conf.OpenSearchServiceName)
			if svc == "" {
				svc = "node1"
			}
			secondary = &osSecondaryInfo{
				ServiceName: svc,
				URL:         svc + ":9200",
				Username:    "admin",
				Password:    conf.OpenSearchPassword,
			}
		} else if err != nil {
			return fmt.Errorf("detect opensearch: %w", err)
		}
		if secondary != nil {
			if secondary.ServiceName == "" {
				secondary.ServiceName = "node1"
			}
			secondary.URL = secondary.ServiceName + ":9200"
		}
	}
	cfg := buildStorageConfig(conf.Password, secondary)
	dir := utils.MakeDir(0777, conf.DataDir, "storage")
	path := filepath.Join(dir, "storage.yaml")
	preserveSecondaryWindow(&cfg, path)
	reconcileSecondaryCutover(&cfg)
	body, err := yaml.Marshal(cfg)
	if err != nil {
		return err
	}
	return os.WriteFile(path, body, 0644)
}

type storageBoundaries struct {
	chAlertsMin time.Time
	chLogsMin   time.Time
	osAlertsMax time.Time
	osLogsMax   time.Time
}

var storageBoundaryProbe = probeLiveStorageBoundaries

// reconcileSecondaryCutover detects and repairs a drifted secondary.cutover
// boundary (for example, hosts upgraded to v12 before preserveSecondaryWindow
// existed, where a later installer run stamped cutover=now() days or weeks
// after ClickHouse began storing alerts).
func reconcileSecondaryCutover(cfg *storageYAML) {
	if cfg == nil || cfg.Secondary == nil || cfg.Secondary.Cutover == "" {
		return
	}
	bounds := storageBoundaryProbe(cfg)
	newCutover, newExpires, changed := reconcileCutoverWindow(cfg.Secondary.Cutover, cfg.Secondary.Expires, bounds)
	if !changed {
		return
	}
	fmt.Printf("Reconciling secondary storage cutover: %s -> %s\n", cfg.Secondary.Cutover, newCutover)
	cfg.Secondary.Cutover = newCutover
	if newExpires != "" {
		cfg.Secondary.Expires = newExpires
	}
}

func reconcileCutoverWindow(curCutover, curExpires string, b storageBoundaries) (string, string, bool) {
	cur, err := parseTimestampUTC(curCutover)
	if err != nil || cur.IsZero() {
		return curCutover, curExpires, false
	}

	target := cur
	changed := false

	switch {
	case !b.chAlertsMin.IsZero() && b.chAlertsMin.Before(cur):
		// ClickHouse already contains alerts older than cutover: move cutover
		// strictly before the earliest ClickHouse alert so primary alerts are
		// never misrouted to OpenSearch or hidden by time-bounded searches.
		switch {
		case !b.osLogsMax.IsZero() && b.osLogsMax.Before(b.chAlertsMin) &&
			(b.osAlertsMax.IsZero() || !b.osLogsMax.Before(b.osAlertsMax)):
			target = b.osLogsMax.Add(time.Second)
		case !b.osAlertsMax.IsZero() && b.osAlertsMax.Before(b.chAlertsMin):
			target = b.osAlertsMax.Add(time.Second)
		case b.osAlertsMax.IsZero() && b.osLogsMax.IsZero():
			// OpenSearch has no v11 documents remaining: clamp before the
			// earliest valid ClickHouse data (alerts or logs).
			earliest := b.chAlertsMin
			if !b.chLogsMin.IsZero() && b.chLogsMin.Before(earliest) {
				earliest = b.chLogsMin
			}
			target = earliest.Add(-time.Second)
		default:
			target = b.chAlertsMin.Add(-time.Second)
		}
		if !target.Before(b.chAlertsMin) {
			target = b.chAlertsMin.Add(-time.Second)
		}
		changed = true

	case b.chAlertsMin.IsZero() && !b.chLogsMin.IsZero() && !b.osLogsMax.IsZero() &&
		b.chLogsMin.Before(cur) && cur.Sub(b.osLogsMax) > time.Hour:
		// No ClickHouse alerts yet, but OpenSearch logs stopped more than an
		// hour before the recorded cutover while ClickHouse already holds logs.
		candidate := b.osLogsMax.Add(time.Second)
		if candidate.Before(cur) {
			target = candidate
			changed = true
		}

	case !b.osAlertsMax.IsZero() && b.osAlertsMax.After(cur) &&
		(b.chAlertsMin.IsZero() || b.osAlertsMax.Add(time.Second).Before(b.chAlertsMin)):
		// Final v11 alerts flushed slightly after cutover was stamped, without
		// overlapping any ClickHouse alert: nudge cutover past the last v11 alert.
		target = b.osAlertsMax.Add(time.Second)
		changed = true
	}

	if !changed {
		return curCutover, curExpires, false
	}

	target = target.UTC().Truncate(time.Second)
	newCutover := target.Format(time.RFC3339)

	newExpires := curExpires
	exp, err := parseTimestampUTC(curExpires)
	if err != nil || exp.IsZero() || !exp.After(target) {
		newExpires = target.Add(90 * 24 * time.Hour).Format(time.RFC3339)
	}
	return newCutover, newExpires, true
}

var minValidStorageTime = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)

func parseTimestampUTC(raw string) (time.Time, error) {
	s := strings.TrimSpace(strings.Trim(raw, `"`))
	if s == "" {
		return time.Time{}, nil
	}
	for _, layout := range []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02 15:04:05.999999999",
		"2006-01-02 15:04:05",
	} {
		if t, err := time.Parse(layout, s); err == nil {
			t = t.UTC()
			if t.Before(minValidStorageTime) {
				return time.Time{}, nil
			}
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unrecognized timestamp %q", raw)
}

func probeLiveStorageBoundaries(cfg *storageYAML) storageBoundaries {
	var b storageBoundaries
	if cfg == nil {
		return b
	}
	if cfg.Primary.ClickHouse != nil {
		b.chAlertsMin, b.chLogsMin = probeClickHouseBounds(cfg.Primary.ClickHouse.Password)
	}
	if cfg.Secondary != nil && cfg.Secondary.OpenSearch != nil {
		b.osAlertsMax, b.osLogsMax = probeOpenSearchBounds(cfg.Secondary.OpenSearch.Username, cfg.Secondary.OpenSearch.Password)
	}
	return b
}

func probeClickHouseBounds(password string) (alertsMin, logsMin time.Time) {
	lines, err := dockerRun("ps", "-qf", "name=utmstack_clickhouse")
	if err != nil || len(lines) == 0 {
		return time.Time{}, time.Time{}
	}
	cid := strings.TrimSpace(lines[0])
	if cid == "" {
		return time.Time{}, time.Time{}
	}
	query := func(table string) time.Time {
		args := []string{"exec", cid, "clickhouse-client"}
		if password != "" {
			args = append(args, "--password", password)
		}
		args = append(args, "-q", fmt.Sprintf("SELECT toString(minIf(`@timestamp`, `@timestamp` > '2020-01-01')) FROM utmstack.%s", table))
		out, err := dockerRun(args...)
		if err != nil || len(out) == 0 {
			return time.Time{}
		}
		t, _ := parseTimestampUTC(out[0])
		return t
	}
	return query("alerts"), query("logs")
}

func probeOpenSearchBounds(username, password string) (alertsMax, logsMax time.Time) {
	lines, err := dockerRun("ps", "--format", "json")
	if err != nil {
		return time.Time{}, time.Time{}
	}
	cid := ""
	for _, l := range lines {
		var e psEntry
		if json.Unmarshal([]byte(l), &e) != nil {
			continue
		}
		if e.State == "running" && isOpenSearchImage(e.Image) {
			cid = strings.TrimSpace(e.Id)
			break
		}
	}
	if cid == "" {
		return time.Time{}, time.Time{}
	}
	if username == "" {
		username = "admin"
	}
	query := func(pattern string) time.Time {
		url := fmt.Sprintf("https://127.0.0.1:9200/%s/_search?ignore_unavailable=true", pattern)
		body := `{"size":1,"sort":[{"@timestamp":{"order":"desc","unmapped_type":"date"}}],"_source":["@timestamp"]}`
		out, err := dockerRun("exec", cid, "curl", "-sk", "--max-time", "5", "-u", username+":"+password,
			"-H", "Content-Type: application/json", "-d", body, url)
		if err != nil || len(out) == 0 {
			return time.Time{}
		}
		var resp struct {
			Hits struct {
				Hits []struct {
					Source struct {
						Timestamp string `json:"@timestamp"`
					} `json:"_source"`
				} `json:"hits"`
			} `json:"hits"`
		}
		if json.Unmarshal([]byte(strings.Join(out, "\n")), &resp) != nil || len(resp.Hits.Hits) == 0 {
			return time.Time{}
		}
		t, _ := parseTimestampUTC(resp.Hits.Hits[0].Source.Timestamp)
		return t
	}
	return query("v11-alert-*"), query("v11-log-*")
}

// preserveSecondaryWindow keeps an existing secondary Cutover/Expires window
// across subsequent installer updates so regenerating storage.yaml does not
// shift the cutover boundary forward.
func preserveSecondaryWindow(cfg *storageYAML, path string) {
	if cfg == nil || cfg.Secondary == nil {
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var prev storageYAML
	if err := yaml.Unmarshal(data, &prev); err != nil || prev.Secondary == nil {
		return
	}
	if prev.Secondary.Cutover != "" {
		cfg.Secondary.Cutover = prev.Secondary.Cutover
	}
	if prev.Secondary.Expires != "" {
		cfg.Secondary.Expires = prev.Secondary.Expires
	}
}

var dockerRun = func(arg ...string) ([]string, error) {
	return utils.RunCmdWithOutput("docker", arg...)
}

// DetectOpenSearch reports whether a legacy OpenSearch container or Swarm
// service exists.
func DetectOpenSearch() (bool, error) {
	found, _, err := findOpenSearch()
	return found, err
}

// ShouldEnableSecondaryOpenSearch reports whether an update should keep
// OpenSearch configured as secondary storage in storage.yaml. It matches
// stack.go's detection so compose.yml and storage.yaml cannot drift if Swarm is
// still starting the OpenSearch container after a host reboot.
func ShouldEnableSecondaryOpenSearch(conf *config.Config) (bool, error) {
	found, err := DetectOpenSearch()
	if found {
		return true, nil
	}
	if conf != nil && (conf.OpenSearchPassword != "" || conf.OpenSearchServiceName != "") {
		return true, err
	}
	return false, err
}

// DetectOpenSearchInfo returns the detected OpenSearch service name and admin
// password (env OPENSEARCH_INITIAL_ADMIN_PASSWORD, user always "admin"), so the
// stack can keep running opensearch on update instead of pruning it.
func DetectOpenSearchInfo() (*osSecondaryInfo, error) {
	found, info, err := findOpenSearch()
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, nil
	}
	return info, nil
}

type psEntry struct {
	Id          string `json:"Id"`
	Image       string `json:"Image"`
	State       string `json:"State"`
	Name        string `json:"Name"`
	Names       string `json:"Names"`
	Labels      string `json:"Labels"`
	ServiceName string `json:"ServiceName"`
}

type swarmServiceEntry struct {
	ID       string `json:"ID"`
	Image    string `json:"Image"`
	Name     string `json:"Name"`
	Replicas string `json:"Replicas"`
}

func isValidServiceHost(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func isOpenSearchImage(image string) bool {
	img := strings.ToLower(strings.TrimSpace(image))
	return strings.Contains(img, "opensearch") && !strings.Contains(img, "dashboards")
}

func normalizeOpenSearchServiceName(raw string) string {
	s := strings.TrimSpace(strings.TrimPrefix(raw, "/"))
	if s == "" {
		return ""
	}
	if idx := strings.IndexByte(s, '.'); idx > 0 {
		s = s[:idx]
	}
	s = strings.TrimPrefix(s, "utmstack_")
	s = strings.TrimSpace(s)
	if !isValidServiceHost(s) {
		return ""
	}
	return s
}

func serviceNameFromPSEntry(e psEntry) string {
	for _, part := range strings.Split(e.Labels, ",") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(part), "com.docker.swarm.service.name="); ok && v != "" {
			if svc := normalizeOpenSearchServiceName(v); svc != "" {
				return svc
			}
		}
	}
	for _, candidate := range []string{e.ServiceName, e.Names, e.Name} {
		if svc := normalizeOpenSearchServiceName(candidate); svc != "" {
			return svc
		}
	}
	return ""
}

func extractOpenSearchPassword(env []string) string {
	for _, kv := range env {
		if v, ok := strings.CutPrefix(kv, "OPENSEARCH_INITIAL_ADMIN_PASSWORD="); ok && v != "" {
			return v
		}
	}
	return ""
}

func findOpenSearch() (bool, *osSecondaryInfo, error) {
	found, info, err := findOpenSearchFromPS()
	if err != nil {
		return false, nil, err
	}
	if found {
		return true, info, nil
	}
	return findOpenSearchFromServices()
}

func findOpenSearchFromPS() (bool, *osSecondaryInfo, error) {
	lines, err := dockerRun("ps", "--format", "json")
	if err != nil {
		return false, nil, err
	}
	for _, l := range lines {
		var e psEntry
		if json.Unmarshal([]byte(l), &e) != nil {
			continue
		}
		if e.State != "running" || !isOpenSearchImage(e.Image) {
			continue
		}
		info, err := inspectOpenSearch(e.Id)
		if err == nil {
			if svc := serviceNameFromPSEntry(e); svc != "" {
				info.ServiceName = svc
				// Reference by service name (as with clickhouse) so a re-deployed
				// stack resolves it via the swarm overlay network; fall back to the
				// inspected host if no name is known.
				info.URL = info.ServiceName + ":9200"
			}
		}
		return err == nil, info, err
	}
	return false, nil, nil
}

// findOpenSearchFromServices detects an OpenSearch Swarm service even when its
// container is not yet in State=running (e.g., right after a host reboot).
func findOpenSearchFromServices() (bool, *osSecondaryInfo, error) {
	lines, err := dockerRun("service", "ls", "--format", "json")
	if err != nil {
		// Non-Swarm hosts or transient errors here should not mask an empty PS result.
		return false, nil, nil
	}
	for _, l := range lines {
		var e swarmServiceEntry
		if json.Unmarshal([]byte(l), &e) != nil {
			continue
		}
		if !strings.HasPrefix(e.Name, "utmstack_") || !isOpenSearchImage(e.Image) {
			continue
		}
		if strings.HasSuffix(strings.TrimSpace(e.Replicas), "/0") {
			continue
		}
		svcName := normalizeOpenSearchServiceName(e.Name)
		if svcName == "" {
			svcName = "node1"
		}
		password := ""
		if e.ID != "" {
			if envLines, ierr := dockerRun("service", "inspect", "--format", "{{json .Spec.TaskTemplate.ContainerSpec.Env}}", e.ID); ierr == nil && len(envLines) > 0 {
				var env []string
				if json.Unmarshal([]byte(envLines[0]), &env) == nil {
					password = extractOpenSearchPassword(env)
				}
			}
		}
		return true, &osSecondaryInfo{
			URL:         svcName + ":9200",
			ServiceName: svcName,
			Username:    "admin",
			Password:    password,
		}, nil
	}
	return false, nil, nil
}

func inspectOpenSearch(id string) (*osSecondaryInfo, error) {
	lines, err := dockerRun("inspect", "--format",
		"{{json .Config.Env}}\n{{json .NetworkSettings.Ports}}\n{{json .NetworkSettings.Networks}}", id)
	if err != nil {
		return nil, err
	}
	if len(lines) < 3 {
		return nil, fmt.Errorf("unexpected docker inspect output for %s", id)
	}
	var env []string
	var ports map[string][]struct {
		HostIp   string `json:"HostIp"`
		HostPort string `json:"HostPort"`
	}
	var networks map[string]struct {
		IPAddress string `json:"IPAddress"`
	}
	if err := json.Unmarshal([]byte(lines[0]), &env); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(lines[1]), &ports); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(lines[2]), &networks); err != nil {
		return nil, err
	}

	username, password := "admin", extractOpenSearchPassword(env)

	host := ""
	if m, ok := ports["9200/tcp"]; ok && len(m) > 0 && m[0].HostIp != "" && m[0].HostPort != "" {
		host = m[0].HostIp + ":" + m[0].HostPort
	}
	if host == "" {
		for _, n := range networks {
			if n.IPAddress != "" {
				host = n.IPAddress + ":9200"
				break
			}
		}
	}
	if host == "" {
		return nil, fmt.Errorf("no 9200 mapping or container IP for opensearch %s", id)
	}
	return &osSecondaryInfo{URL: host, Username: username, Password: password}, nil
}
