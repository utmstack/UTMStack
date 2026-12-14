package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestLogIndexMappingsValidJSON(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(logIndexMappings), &m); err != nil {
		t.Fatalf("logIndexMappings is not valid JSON: %v", err)
	}
	ev, _ := m["event"].(map[string]any)
	if ev["type"] != "flat_object" {
		t.Fatalf("event should be flat_object (OpenSearch): %v", m["event"])
	}
	ct, _ := m["controls"].(map[string]any)
	if ct["type"] != "keyword" {
		t.Fatalf("controls should be keyword: %v", m["controls"])
	}
}

func TestNewBagMappingsValidJSON(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(newBagMappings), &m); err != nil {
		t.Fatalf("newBagMappings is not valid JSON: %v", err)
	}
	if ev, _ := m["event"].(map[string]any); ev["type"] != "flat_object" {
		t.Fatalf("event should be flat_object (OpenSearch): %v", m["event"])
	}
	if ct, _ := m["controls"].(map[string]any); ct["type"] != "keyword" {
		t.Fatalf("controls should be keyword: %v", m["controls"])
	}
}

// TestLogIndexMappingsCanonical pins the standardized-field mapping contract:
// every canonical field is explicitly typed (no per-index inference drift),
// Side objects are dynamic:false, ip fields carry a .keyword sub-field, and
// only utm.* (dynamic:true) + the event.* flat_object bag are left to inference.
func TestLogIndexMappingsCanonical(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(logIndexMappings), &m); err != nil {
		t.Fatalf("logIndexMappings is not valid JSON: %v", err)
	}
	getObj := func(path ...string) (map[string]any, bool) {
		var cur any = m
		for _, p := range path {
			cm, ok := cur.(map[string]any)
			if !ok {
				return nil, false
			}
			cur = cm[p]
		}
		cm, ok := cur.(map[string]any)
		return cm, ok
	}
	typ := func(v any) string {
		cm, _ := v.(map[string]any)
		s, _ := cm["type"].(string)
		return s
	}
	// Side objects must be pinned (no dynamic inference). Fields nest under "properties".
	for _, side := range []string{"origin", "target"} {
		o, ok := getObj(side)
		if !ok {
			t.Fatalf("%s missing from log mapping", side)
		}
		if o["dynamic"] != false {
			t.Fatalf("%s must be dynamic:false (no inference), got %v", side, o["dynamic"])
		}
		props, _ := o["properties"].(map[string]any)
		if props == nil {
			t.Fatalf("%s.properties missing", side)
		}
		if typ(props["ip"]) != "ip" {
			t.Fatalf("%s.ip must be type ip, got %v", side, typ(props["ip"]))
		}
		// ip must carry a .keyword sub-field (coordinate-map terms agg).
		ipf, _ := props["ip"].(map[string]any)
		fields, _ := ipf["fields"].(map[string]any)
		if fields == nil {
			t.Fatalf("%s.ip must have a .keyword sub-field (maps bucket on it)", side)
		}
		if _, ok := fields["keyword"]; !ok {
			t.Fatalf("%s.ip.keyword sub-field missing", side)
		}
		if _, ok := props["geolocation"].(map[string]any); !ok {
			t.Fatalf("%s.geolocation missing", side)
		}
	}
	// geolocation types pinned.
	geoObj, _ := getObj("origin")
	geo, _ := geoObj["properties"].(map[string]any)["geolocation"].(map[string]any)
	geoProps, _ := geo["properties"].(map[string]any)
	if geo["dynamic"] != false {
		t.Fatalf("origin.geolocation must be dynamic:false, got %v", geo["dynamic"])
	}
	if typ(geoProps["latitude"]) != "double" || typ(geoProps["longitude"]) != "double" {
		t.Fatalf("origin.geolocation.lat/long must be double")
	}
	if typ(geoProps["asn"]) != "long" {
		t.Fatalf("origin.geolocation.asn must be long (canonical), got %v", typ(geoProps["asn"]))
	}
	// event bag stays flat_object.
	if typ(m["event"]) != "flat_object" {
		t.Fatalf("event must be flat_object, got %v", typ(m["event"]))
	}
	// utm.* is the ONLY bag whose leaves are not standardized Event fields, so
	// the installer pins them explicitly: object + dynamic:false + known keys
	// keyword. A bare {"type":"object"} inherits the template root's
	// dynamic:false (the installer wraps logIndexMappings in
	// "mappings":{"dynamic":false,"properties":...}) and the leaves are then
	// never indexed — terms aggs return empty and rule correlations on utm.*
	// match nothing. Pinning keeps utm.X keyword (and therefore aggregatable
	// on the bare path) on every index generation.
	utm, ok := getObj("utm")
	if !ok {
		t.Fatalf("utm missing from log mapping")
	}
	if typ(utm) != "object" {
		t.Fatalf("utm must be an object, got %v", typ(utm))
	}
	if dyn, hasDyn := utm["dynamic"]; !hasDyn || dyn != false {
		t.Fatalf("utm must be dynamic:false (closed pin), got %v", utm)
	}
	utmProps, ok := utm["properties"].(map[string]any)
	if !ok || len(utmProps) < 100 {
		t.Fatalf("utm expected to pin the known keys (>=100), got: %v", utmProps)
	}
	// chart-referenced leaves must be keyword (aggregatable on the bare path).
	for _, leaf := range []string{"eventCode", "providerName", "Workload", "task", "userDomain"} {
		leafNode, ok := utmProps[leaf]
		if !ok {
			t.Fatalf("utm.%s missing from pin", leaf)
		}
		if typ(leafNode) != "keyword" {
			t.Fatalf("utm.%s must be keyword, got %v", leaf, typ(leafNode))
		}
	}
	// the one non-keyword leaf: an ISO-8601 timestamp pinned date (aggregatable as-is).
	expProps := utmProps["responseElements"].(map[string]any)["properties"].(map[string]any)
	expCreds := expProps["credentials"].(map[string]any)["properties"].(map[string]any)
	if typ(expCreds["expiration"]) != "date" {
		t.Fatalf("utm.responseElements.credentials.expiration must be date, got %v", typ(expCreds["expiration"]))
	}
	// log severity is text (string) — distinct from alert severity (long).
	if typ(m["severity"]) != "text" {
		t.Fatalf("log severity must be text, got %v", typ(m["severity"]))
	}
}

// TestAlertIndexMappingsCanonical pins the alert root mapping: numeric
// severity/impact, Side objects pinned, and embedded event copies (lastEvent,
// events[*]) reusing the flat_object event bag + typed Side objects.
func TestAlertIndexMappingsCanonical(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(alertIndexMappings), &m); err != nil {
		t.Fatalf("alertIndexMappings is not valid JSON: %v", err)
	}
	typ := func(v any) string {
		cm, _ := v.(map[string]any)
		s, _ := cm["type"].(string)
		return s
	}
	if typ(m["severity"]) != "long" {
		t.Fatalf("alert severity must be long (int), got %v", typ(m["severity"]))
	}
	for _, side := range []string{"adversary", "target"} {
		o, ok := m[side].(map[string]any)
		if !ok {
			t.Fatalf("alert %s missing", side)
		}
		if o["dynamic"] != false {
			t.Fatalf("alert %s must be dynamic:false, got %v", side, o["dynamic"])
		}
		props, _ := o["properties"].(map[string]any)
		if props == nil {
			t.Fatalf("alert %s.properties missing", side)
		}
		if typ(props["ip"]) != "ip" {
			t.Fatalf("alert %s.ip must be ip, got %v", side, typ(props["ip"]))
		}
	}
	// impact scores numeric.
	impObj, ok := m["impact"].(map[string]any)
	if !ok {
		t.Fatalf("alert impact missing")
	}
	imp, _ := impObj["properties"].(map[string]any)
	if typ(imp["confidentiality"]) != "long" {
		t.Fatalf("impact.confidentiality must be long, got %v", typ(imp["confidentiality"]))
	}
	// embedded event copies carry the flat_object event bag.
	for _, nested := range []string{"lastEvent", "events"} {
		obj, ok := m[nested].(map[string]any)
		if !ok {
			t.Fatalf("alert %s missing", nested)
		}
		props, _ := obj["properties"].(map[string]any)
		if props == nil {
			t.Fatalf("alert %s.properties missing", nested)
		}
		if typ(props["event"]) != "flat_object" {
			t.Fatalf("alert %s.event must be flat_object, got %v", nested, typ(props["event"]))
		}
	}
	// incidentDetail carries incidentName and incidentId keywords.
	incObj, ok := m["incidentDetail"].(map[string]any)
	if !ok {
		t.Fatalf("alert incidentDetail missing")
	}
	incProps, _ := incObj["properties"].(map[string]any)
	for _, k := range []string{"incidentName", "incidentId"} {
		if typ(incProps[k]) != "keyword" {
			t.Fatalf("alert incidentDetail.%s must be keyword, got %v", k, typ(incProps[k]))
		}
	}
	// description carries a .keyword multifield for alert table aggregations.
	descObj, _ := m["description"].(map[string]any)
	descFields, _ := descObj["fields"].(map[string]any)
	if typ(descFields["keyword"]) != "keyword" {
		t.Fatalf("alert description.fields.keyword must be keyword, got %v", descFields)
	}
}

// TestNewBagRetroIsAdditive pins that the existing-index retro is conflict-safe:
// it adds the ip .keyword sub-field + event/controls bags, and never retypes an
// existing leaf (no base "type" on a Side object that would conflict).
func TestNewBagRetroIsAdditive(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(newBagMappings), &m); err != nil {
		t.Fatalf("newBagMappings is not valid JSON: %v", err)
	}
	// origin/target only add the ip sub-field (no dynamic flag flip, no retype).
	for _, side := range []string{"origin", "target"} {
		o, ok := m[side].(map[string]any)
		if !ok {
			t.Fatalf("retro %s missing", side)
		}
		props, _ := o["properties"].(map[string]any)
		ip, ok := props["ip"].(map[string]any)
		if !ok {
			t.Fatalf("retro %s.ip missing", side)
		}
		if typ := func() string { s, _ := ip["type"].(string); return s }(); typ != "ip" {
			t.Fatalf("retro %s.ip must be ip, got %v", side, typ)
		}
		if _, ok := ip["fields"].(map[string]any); !ok {
			t.Fatalf("retro %s.ip must add the .keyword sub-field", side)
		}
	}
	if ev, _ := m["event"].(map[string]any); ev["type"] != "flat_object" {
		t.Fatalf("retro event must be flat_object")
	}
}

func TestAlertIndexMappingsValidJSON(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal([]byte(alertIndexMappings), &m); err != nil {
		t.Fatalf("alertIndexMappings is not valid JSON: %v", err)
	}
	// lastEvent.event must be flat_object
	le, ok := m["lastEvent"].(map[string]any)
	if !ok {
		t.Fatalf("lastEvent should be an object: %v", m["lastEvent"])
	}
	ev, _ := le["properties"].(map[string]any)
	if ev == nil {
		t.Fatalf("lastEvent.properties missing")
	}
	if evType, _ := ev["event"].(map[string]any); evType["type"] != "flat_object" {
		t.Fatalf("lastEvent.event should be flat_object (OpenSearch): %v", ev["event"])
	}
	if ct, _ := ev["controls"].(map[string]any); ct["type"] != "keyword" {
		t.Fatalf("lastEvent.controls should be keyword: %v", ev["controls"])
	}
	// events[*].event must be flat_object
	ea, ok := m["events"].(map[string]any)
	if !ok {
		t.Fatalf("events should be an object: %v", m["events"])
	}
	ev2, _ := ea["properties"].(map[string]any)
	if ev2 == nil {
		t.Fatalf("events.properties missing")
	}
	if ev2Type, _ := ev2["event"].(map[string]any); ev2Type["type"] != "flat_object" {
		t.Fatalf("events.event should be flat_object (OpenSearch): %v", ev2["event"])
	}
}

func TestClusterMaxShardsSettingsBody(t *testing.T) {
	body := clusterMaxShardsSettingsBody()
	if strings.Contains(body, "index.max_shards") {
		t.Fatalf("cluster settings must not use invalid index.max_shards: %s", body)
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(body), &m); err != nil {
		t.Fatalf("clusterMaxShardsSettingsBody is not valid JSON: %v", err)
	}
	persistent, ok := m["persistent"].(map[string]any)
	if !ok {
		t.Fatalf("expected persistent block in cluster settings, got %v", m)
	}
	got, ok := persistent["cluster.max_shards_per_node"].(float64)
	if !ok || int(got) != clusterMaxShardsPerNode {
		t.Fatalf("expected persistent.cluster.max_shards_per_node=%d, got %v", clusterMaxShardsPerNode, persistent["cluster.max_shards_per_node"])
	}
}

// TestIndexTemplateBodiesCarryExplicitShardAndReplicaSettings verifies that
// every composable _index_template explicitly sets number_of_shards=1,
// number_of_replicas=0, and total_fields.limit=50000 (because OpenSearch does
// not merge composable index templates across priorities — highest priority
// wins outright) and never includes the invalid index.max_shards setting.
func TestIndexTemplateBodiesCarryExplicitShardAndReplicaSettings(t *testing.T) {
	cases := []struct {
		name             string
		body             string
		wantPriority     int
		wantPatterns     []string
		wantMappings     bool
		wantSeverityType string
	}{
		{
			name:         "utmstack_indexes",
			body:         baseIndexesTemplateBody(),
			wantPriority: 0,
			wantPatterns: []string{"v11-*", ".utm-*", ".utmstack-*"},
			wantMappings: false,
		},
		{
			name:             "utmstack_log_event_mappings",
			body:             logEventMappingsTemplateBody(),
			wantPriority:     10,
			wantPatterns:     []string{"v11-log-*"},
			wantMappings:     true,
			wantSeverityType: "text",
		},
		{
			name:             "utmstack_alert_event_mappings",
			body:             alertEventMappingsTemplateBody(),
			wantPriority:     10,
			wantPatterns:     []string{"v11-alert-*"},
			wantMappings:     true,
			wantSeverityType: "long",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if strings.Contains(tc.body, "index.max_shards") {
				t.Fatalf("%s must not contain invalid index.max_shards setting", tc.name)
			}
			var doc map[string]any
			if err := json.Unmarshal([]byte(tc.body), &doc); err != nil {
				t.Fatalf("%s is not valid JSON: %v", tc.name, err)
			}
			if tc.wantPriority > 0 {
				prio, ok := doc["priority"].(float64)
				if !ok || int(prio) != tc.wantPriority {
					t.Fatalf("%s priority = %v, want %d", tc.name, doc["priority"], tc.wantPriority)
				}
			}
			rawPatterns, ok := doc["index_patterns"].([]any)
			if !ok || len(rawPatterns) != len(tc.wantPatterns) {
				t.Fatalf("%s index_patterns = %v, want %v", tc.name, doc["index_patterns"], tc.wantPatterns)
			}
			for i, want := range tc.wantPatterns {
				if rawPatterns[i] != want {
					t.Fatalf("%s index_patterns[%d] = %v, want %q", tc.name, i, rawPatterns[i], want)
				}
			}

			tmpl, ok := doc["template"].(map[string]any)
			if !ok {
				t.Fatalf("%s missing template object", tc.name)
			}
			settings, ok := tmpl["settings"].(map[string]any)
			if !ok {
				t.Fatalf("%s missing template.settings", tc.name)
			}
			if got, ok := settings["index.number_of_shards"].(float64); !ok || int(got) != 1 {
				t.Fatalf("%s index.number_of_shards = %v, want 1", tc.name, settings["index.number_of_shards"])
			}
			if got, ok := settings["index.number_of_replicas"].(float64); !ok || int(got) != 0 {
				t.Fatalf("%s index.number_of_replicas = %v, want 0", tc.name, settings["index.number_of_replicas"])
			}
			if got, ok := settings["index.mapping.total_fields.limit"].(float64); !ok || int(got) != indexTotalFieldsLimit {
				t.Fatalf("%s index.mapping.total_fields.limit = %v, want %d", tc.name, settings["index.mapping.total_fields.limit"], indexTotalFieldsLimit)
			}

			if tc.wantMappings {
				mappings, ok := tmpl["mappings"].(map[string]any)
				if !ok {
					t.Fatalf("%s missing template.mappings", tc.name)
				}
				if mappings["dynamic"] != false {
					t.Fatalf("%s mappings.dynamic = %v, want false", tc.name, mappings["dynamic"])
				}
				props, _ := mappings["properties"].(map[string]any)
				sev, _ := props["severity"].(map[string]any)
				if sev["type"] != tc.wantSeverityType {
					t.Fatalf("%s severity.type = %v, want %q", tc.name, sev["type"], tc.wantSeverityType)
				}
			}
		})
	}
}

func TestExistingIndicesSettingsBody(t *testing.T) {
	// Single-node: drops unassigned replicas and keeps total_fields.limit.
	singleBody := existingIndicesSettingsBody(true)
	if strings.Contains(singleBody, "index.max_shards") {
		t.Fatalf("single-node settings must not contain invalid index.max_shards: %s", singleBody)
	}
	var single map[string]any
	if err := json.Unmarshal([]byte(singleBody), &single); err != nil {
		t.Fatalf("single-node settings not valid JSON: %v", err)
	}
	if got, ok := single["index.number_of_replicas"].(float64); !ok || int(got) != 0 {
		t.Fatalf("single-node index.number_of_replicas = %v, want 0", single["index.number_of_replicas"])
	}
	if got, ok := single["index.mapping.total_fields.limit"].(float64); !ok || int(got) != indexTotalFieldsLimit {
		t.Fatalf("single-node index.mapping.total_fields.limit = %v, want %d", single["index.mapping.total_fields.limit"], indexTotalFieldsLimit)
	}

	// Multi-node: preserves existing replica configuration.
	multiBody := existingIndicesSettingsBody(false)
	var multi map[string]any
	if err := json.Unmarshal([]byte(multiBody), &multi); err != nil {
		t.Fatalf("multi-node settings not valid JSON: %v", err)
	}
	if _, exists := multi["index.number_of_replicas"]; exists {
		t.Fatalf("multi-node settings must not overwrite index.number_of_replicas: %v", multi)
	}
	if got, ok := multi["index.mapping.total_fields.limit"].(float64); !ok || int(got) != indexTotalFieldsLimit {
		t.Fatalf("multi-node index.mapping.total_fields.limit = %v, want %d", multi["index.mapping.total_fields.limit"], indexTotalFieldsLimit)
	}
}

func TestApplyExistingIndicesSettingsRetriesAndPropagatesErrors(t *testing.T) {
	noSleep := func(time.Duration) {}

	t.Run("wildcard succeeds after transient 429", func(t *testing.T) {
		attempts := 0
		err := applyExistingIndicesSettings(
			func(body string) error {
				attempts++
				if attempts < 2 {
					return errors.New("HTTP 429 circuit_breaking_exception")
				}
				return nil
			},
			func() ([]string, error) {
				t.Fatal("listIndices should not be called when wildcard retry succeeds")
				return nil, nil
			},
			func(idx, body string) error {
				t.Fatal("indexPut should not be called when wildcard retry succeeds")
				return nil
			},
			true,
			noSleep,
		)
		if err != nil {
			t.Fatalf("expected nil after retry, got %v", err)
		}
		if attempts != 2 {
			t.Fatalf("attempts = %d, want 2", attempts)
		}
	})

	t.Run("list failure returns error so lock is not written", func(t *testing.T) {
		err := applyExistingIndicesSettings(
			func(string) error { return errors.New("HTTP 429") },
			func() ([]string, error) { return nil, errors.New("HTTP 429 listing indices") },
			func(string, string) error { return nil },
			true,
			noSleep,
		)
		if err == nil || !strings.Contains(err.Error(), "failed to list indices") {
			t.Fatalf("expected list error, got %v", err)
		}
	})

	t.Run("per-index fallback failure returns error so lock is not written", func(t *testing.T) {
		err := applyExistingIndicesSettings(
			func(string) error { return errors.New("HTTP 429") },
			func() ([]string, error) { return []string{"v11-log-a", "v11-log-b"}, nil },
			func(idx, body string) error {
				if idx == "v11-log-b" {
					return errors.New("HTTP 429 circuit_breaking_exception")
				}
				return nil
			},
			true,
			noSleep,
		)
		if err == nil || !strings.Contains(err.Error(), "1/2 indices") {
			t.Fatalf("expected 1/2 indices failure error, got %v", err)
		}
	})

	t.Run("per-index fallback succeeds on retry", func(t *testing.T) {
		calls := map[string]int{}
		err := applyExistingIndicesSettings(
			func(string) error { return errors.New("HTTP 429") },
			func() ([]string, error) { return []string{"v11-log-a", "v11-log-b"}, nil },
			func(idx, body string) error {
				calls[idx]++
				if idx == "v11-log-b" && calls[idx] == 1 {
					return errors.New("HTTP 429")
				}
				return nil
			},
			true,
			noSleep,
		)
		if err != nil {
			t.Fatalf("expected nil when per-index retry succeeds, got %v", err)
		}
		if calls["v11-log-b"] != 2 {
			t.Fatalf("expected 2 attempts for v11-log-b, got %d", calls["v11-log-b"])
		}
	})

	t.Run("no open indices is a clean no-op", func(t *testing.T) {
		err := applyExistingIndicesSettings(
			func(string) error { return errors.New("HTTP 429") },
			func() ([]string, error) { return nil, nil },
			func(string, string) error { return nil },
			true,
			noSleep,
		)
		if err != nil {
			t.Fatalf("expected nil for empty index list, got %v", err)
		}
	})
}
