package utils

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

const defaultTenantID = "ce66672c-e36d-4761-a8c8-90058fee1a24"

func generateSample(severity string, seq int) Log {
	return Log{
		Timestamp:  time.Now().UTC().Format(time.RFC3339Nano),
		DataSource: "sample-host",
		DataType:   "sample-data",
		Log: map[string]any{
			"logType":     "Example data",
			"vendor":      "UTMStack",
			"severity":    severity,
			"description": "This is an example log used for automatic UTMStack test alert generation",
			"src_user":    "user-1",
			"dest_user":   "user-2",
			"src_host":    "dns.google",
			"dest_host":   "host-2.utmstack.com",
			"src_port":    24300,
			"dest_port":   8080,
			"src_ip":      "8.8.8.8",
			"dest_ip":     "10.10.10.10",
			"proto":       "tcp",
			"sequence":    seq,
		},
	}
}

func SendSampleData(password string) error {
	severities := []string{
		"High",
		"Medium",
		"Low",
	}

	const baseURL = "http://127.0.0.1:10000"

	transCfg := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
	}

	for i := 0; i <= 10; i++ {
		for _, s := range severities {
			log := generateSample(s, i)

			jLog, err := json.Marshal(log)
			if err != nil {
				return err
			}

			req, err := http.NewRequest("POST", baseURL+"/v1/newlog", bytes.NewBuffer(jLog))
			if err != nil {
				return err
			}

			client := &http.Client{Transport: transCfg}

			var resp *http.Response

			for intent := 0; intent <= 10; intent++ {
				resp, err = client.Do(req)
				if err != nil {
					if intent >= 10 {
						return err
					}
					time.Sleep(1 * time.Minute)
				} else {
					break
				}
			}

			err = resp.Body.Close()

			if err != nil {
				return err
			}

			alert, err := sampleAlert(log, s, i)
			if err != nil {
				return err
			}

			if err := insertSampleAlert(alert, password); err != nil {
				fmt.Printf("warning: failed to insert sample alert: %v\n", err)
				continue
			}

			if i%2 == 0 {
				echo := alert
				echo.ID = uuid.New().String()
				echo.ParentID = alert.ID
				if err := insertSampleAlert(echo, password); err != nil {
					fmt.Printf("warning: failed to insert sample echo: %v\n", err)
				}
			}
		}
	}

	return nil
}

type Log struct {
	Timestamp  string         `json:"@timestamp"`
	DataSource string         `json:"dataSource"`
	DataType   string         `json:"dataType"`
	Log        map[string]any `json:"logx"`
}

type sampleEvent struct {
	Timestamp  string         `json:"@timestamp"`
	DataSource string         `json:"dataSource"`
	DataType   string         `json:"dataType"`
	Log        map[string]any `json:"log"`
	TenantID   string         `json:"tenantId"`
	TenantName string         `json:"tenantName"`
}

// techniqueOption is one sample alert name, technique, category, reference
// and severity. They vary per sample so the seeded data exercises the UI's
// grouping and ordering instead of showing one row repeated.
type techniqueOption struct {
	name      string
	technique string
	category  string
	reference string
	severity  AlertSeverity
}

var techniqueOptions = []techniqueOption{
	{"Sample Alert: System Shutdown or Reboot Command Executed", "T1529 - System Shutdown/Reboot", "Impact", "https://attack.mitre.org/techniques/T1529/", SeverityLow},
	{"Sample Alert: Base64 or OpenSSL Decode Command Executed", "T1140 - Deobfuscate/Decode Files or Information", "Defense Evasion", "https://attack.mitre.org/techniques/T1140/", SeverityLow},
	{"Sample Alert: Web Shell File Dropped", "T1505.003 - Server Software Component: Web Shell", "Persistence", "https://attack.mitre.org/techniques/T1505/003/", SeverityMedium},
	{"Sample Alert: Credentials Dumped From Memory", "T1003.001 - OS Credential Dumping: LSASS Memory", "Credential Access", "https://attack.mitre.org/techniques/T1003/001/", SeverityMedium},
	{"Sample Alert: C2 Traffic Over Standard Web Protocol", "T1071.001 - Application Layer Protocol: Web Protocols", "Command and Control", "https://attack.mitre.org/techniques/T1071/001/", SeverityHigh},
	{"Sample Alert: Firewall Rule or Configuration Deleted", "T1562.004 - Impair Defenses: Disable or Modify System Firewall", "Defense Evasion", "https://attack.mitre.org/techniques/T1562/004/", SeverityHigh},
	{"Sample Alert: Suspicious Child Process of Windows Task Scheduler", "T1053.005 - Scheduled Task/Job: Scheduled Task", "Execution", "https://attack.mitre.org/techniques/T1053/005/", SeverityHigh},
	{"Sample Alert: Boot Loader Configuration Modified", "T1542.003 - Pre-OS Boot: Bootkit", "Persistence", "https://attack.mitre.org/techniques/T1542/003/", SeverityHigh},
	{"Sample Alert: Dynamic Linker Hijacking Detected", "T1574.006 - Hijack Execution Flow: Dynamic Linker Hijacking", "Privilege Escalation", "https://attack.mitre.org/techniques/T1574/006/", SeverityHigh},
	{"Sample Alert: Data Exfiltration to Cloud Storage", "T1567.002 - Exfiltration Over Web Service: Exfiltration to Cloud Storage", "Exfiltration", "https://attack.mitre.org/techniques/T1567/002/", SeverityHigh},
}

func techniqueFor(seq int) techniqueOption {
	return techniqueOptions[seq%len(techniqueOptions)]
}

func sampleAlert(log Log, severity string, seq int) (UtmAlert, error) {
	eventJSON, err := json.Marshal(sampleEvent{
		Timestamp:  log.Timestamp,
		DataSource: log.DataSource,
		DataType:   log.DataType,
		Log:        log.Log,
		TenantID:   defaultTenantID,
		TenantName: "Default",
	})
	if err != nil {
		return UtmAlert{}, err
	}

	option := techniqueFor(seq)
	return UtmAlert{
		TenantID:          defaultTenantID,
		TenantName:        "Default",
		Timestamp:         log.Timestamp,
		LastUpdate:        log.Timestamp,
		ID:                uuid.New().String(),
		Name:              option.name,
		Category:          option.category,
		Technique:         option.technique,
		Description:       "Example alert generated by the installer to validate the alerting pipeline.",
		DataType:          log.DataType,
		DataSource:        log.DataSource,
		Severity:          option.severity,
		Status:            AlertStatus("Open"),
		StatusObservation: "This alert has been evaluated by the tag rules engine",
		ImpactScore:       3,
		Impact:            &Impact{Confidentiality: 2, Integrity: 2, Availability: 3},
		Adversary:         &Side{Host: "sample-host"},
		Target:            &Side{Host: "host-2.utmstack.com"},
		LastEvent:         eventJSON,
		Events:            []json.RawMessage{eventJSON},
		References:        []string{option.reference},
		IsIncident:        false,
		IncidentDetail:    &IncidentDetail{},
	}, nil
}

func insertSampleAlert(a UtmAlert, password string) error {
	impact, err := json.Marshal(a.Impact)
	if err != nil {
		return err
	}
	adversary, err := json.Marshal(a.Adversary)
	if err != nil {
		return err
	}
	target, err := json.Marshal(a.Target)
	if err != nil {
		return err
	}
	incident, err := json.Marshal(a.IncidentDetail)
	if err != nil {
		return err
	}

	refs := make([]string, len(a.References))
	for i, r := range a.References {
		refs[i] = "'" + q(r) + "'"
	}

	query := fmt.Sprintf(
		`INSERT INTO utmstack.alerts (tenantId, "@timestamp", id, parentId, name, lastUpdate, tenantName, dataType, dataSource, category, technique, description, severity, status, statusObservation, impactScore, impact, adversary, target, lastEvent, events, references, isIncident, incidentDetail) VALUES ('%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', %d, parseJSON('%s'), parseJSON('%s'), parseJSON('%s'), parseJSON('%s'), [parseJSON('%s')], [%s], %v, parseJSON('%s'))`,
		q(a.TenantID), q(a.Timestamp), q(a.ID), q(a.ParentID), q(a.Name), q(a.LastUpdate),
		q(a.TenantName), q(a.DataType), q(a.DataSource), q(a.Category),
		q(a.Technique), q(a.Description), q(string(a.Severity)),
		q(string(a.Status)), q(a.StatusObservation), a.ImpactScore,
		q(string(impact)), q(string(adversary)), q(string(target)),
		q(string(a.LastEvent)), q(string(a.LastEvent)), strings.Join(refs, ", "),
		a.IsIncident, q(string(incident)),
	)

	if err := RunEnvCmd([]string{"CLICKHOUSE_PASSWORD=" + password}, "docker", "exec", "utmstack_clickhouse", "clickhouse-client", "--query", query); err != nil {
		return fmt.Errorf("inserting sample alert: %w", err)
	}
	return nil
}

func q(s string) string { return strings.ReplaceAll(s, "'", "\\'") }

type UtmAlert struct {
	TenantID          string            `json:"tenantId,omitempty"`
	TenantName        string            `json:"tenantName,omitempty"`
	Timestamp         string            `json:"@timestamp,omitempty"`
	LastUpdate        string            `json:"lastUpdate,omitempty"`
	ID                string            `json:"id,omitempty"`
	ParentID          string            `json:"parentId,omitempty"`
	Name              string            `json:"name,omitempty"`
	Category          string            `json:"category,omitempty"`
	Technique         string            `json:"technique,omitempty"`
	Description       string            `json:"description,omitempty"`
	Solution          string            `json:"solution,omitempty"`
	DataType          string            `json:"dataType,omitempty"`
	DataSource        string            `json:"dataSource,omitempty"`
	Severity          AlertSeverity     `json:"severity,omitempty"`
	Status            AlertStatus       `json:"status,omitempty"`
	StatusObservation string            `json:"statusObservation,omitempty"`
	Impact            *Impact           `json:"impact,omitempty"`
	ImpactScore       int               `json:"impactScore,omitempty"`
	Echoes            int64             `json:"echoes,omitempty"`
	Adversary         *Side             `json:"adversary,omitempty"`
	Target            *Side             `json:"target,omitempty"`
	LastEvent         json.RawMessage   `json:"lastEvent,omitempty"`
	Events            []json.RawMessage `json:"events,omitempty"`
	References        []string          `json:"references,omitempty"`
	DeduplicateBy     []string          `json:"deduplicateBy,omitempty"`
	GroupBy           []string          `json:"groupBy,omitempty"`
	Errors            []string          `json:"errors,omitempty"`
	IsIncident        bool              `json:"isIncident,omitempty"`
	IncidentDetail    *IncidentDetail   `json:"incidentDetail,omitempty"`
	Tags              []string          `json:"tags,omitempty"`
	TagRulesApplied   []string          `json:"tagRulesApplied,omitempty"`
	Notes             string            `json:"notes,omitempty"`
	Assignee          string            `json:"assignee,omitempty"`
	History           []AlertHistory    `json:"history,omitempty"`
}

type AlertSeverity string

type AlertStatus string

const (
	SeverityLow    AlertSeverity = "low"
	SeverityMedium AlertSeverity = "medium"
	SeverityHigh   AlertSeverity = "high"
)

type Impact struct {
	Confidentiality int `json:"confidentiality,omitempty"`
	Integrity       int `json:"integrity,omitempty"`
	Availability    int `json:"availability,omitempty"`
}
type Side struct {
	Host string `json:"host,omitempty"`
	User string `json:"user,omitempty"`
	IP   string `json:"ip,omitempty"`
}
type IncidentDetail struct {
	CreatedBy    string `json:"createdBy,omitempty"`
	CreationDate string `json:"creationDate,omitempty"`
	Observation  string `json:"observation,omitempty"`
	Source       string `json:"source,omitempty"`
}
type AlertHistory struct {
	Action    string `json:"action,omitempty"`
	NewValue  string `json:"newValue,omitempty"`
	Timestamp string `json:"timestamp,omitempty"`
	User      string `json:"user,omitempty"`
}
