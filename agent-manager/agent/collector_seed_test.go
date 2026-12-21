package agent

import (
	"encoding/json"
	"testing"

	"github.com/utmstack/UTMStack/agent-manager/database"
	"github.com/utmstack/UTMStack/agent-manager/models"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func seedDB(t *testing.T) *database.DB {
	t.Helper()
	conn, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := conn.AutoMigrate(&models.CollectorIntegrationConfig{}); err != nil {
		t.Fatal(err)
	}
	return database.NewDB(conn)
}

func confs(pairs ...string) []*CollectorGroupConfigurations {
	var out []*CollectorGroupConfigurations
	for i := 0; i+1 < len(pairs); i += 2 {
		out = append(out, &CollectorGroupConfigurations{ConfKey: pairs[i], ConfValue: pairs[i+1]})
	}
	return out
}

func group(name string, c []*CollectorGroupConfigurations) *CollectorConfigGroup {
	return &CollectorConfigGroup{GroupName: name, Configurations: c}
}

func stored(t *testing.T, db *database.DB, collectorID uint, dataType string) *models.CollectorIntegrationConfig {
	t.Helper()
	row := &models.CollectorIntegrationConfig{}
	if err := db.GetFirst(row, "collector_id = ? AND data_type = ?", collectorID, dataType); err != nil {
		t.Fatalf("row for %s not found: %v", dataType, err)
	}
	return row
}

func TestSeedIntegrationStateCreatesMissingRow(t *testing.T) {
	db := seedDB(t)
	s := &CollectorService{DBConnection: db}

	s.seedIntegrationState(7, &IntegrationStateReport{
		Groups: []*CollectorConfigGroup{
			group("firewall-barracuda", confs("enabled", "true", "proto", "udp", "port", "7100")),
		},
	})

	row := stored(t, db, 7, "firewall-barracuda")
	if row.ConfigStatus != ConfigAcked.String() {
		t.Errorf("config_status = %q, want %q", row.ConfigStatus, ConfigAcked.String())
	}

	var got []*CollectorGroupConfigurations
	if err := json.Unmarshal([]byte(row.DesiredStateJSON), &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"enabled": "true", "proto": "udp", "port": "7100"}
	if len(got) != len(want) {
		t.Fatalf("stored %d confs, want %d", len(got), len(want))
	}
	for _, c := range got {
		if want[c.GetConfKey()] != c.GetConfValue() {
			t.Errorf("conf %s = %q, want %q", c.GetConfKey(), c.GetConfValue(), want[c.GetConfKey()])
		}
	}
}

// A row the server already holds is newer than anything on the host: the report
// must not overwrite it, or a forwarder restarting with an older file would
// undo a change the user made from the console.
func TestSeedIntegrationStateNeverOverwritesExistingRow(t *testing.T) {
	db := seedDB(t)
	s := &CollectorService{DBConnection: db}

	existing := &models.CollectorIntegrationConfig{
		CollectorID:      7,
		DataType:         "firewall-barracuda",
		DesiredStateJSON: `[{"conf_key":"enabled","conf_value":"false"}]`,
		ConfigStatus:     ConfigAcked.String(),
	}
	if err := db.Create(existing); err != nil {
		t.Fatal(err)
	}

	s.seedIntegrationState(7, &IntegrationStateReport{
		Groups: []*CollectorConfigGroup{
			group("firewall-barracuda", confs("enabled", "true", "proto", "udp", "port", "7100")),
		},
	})

	row := stored(t, db, 7, "firewall-barracuda")
	if row.DesiredStateJSON != existing.DesiredStateJSON {
		t.Errorf("existing row was overwritten: %q", row.DesiredStateJSON)
	}

	var count int64
	db.GormDB().Model(&models.CollectorIntegrationConfig{}).Where("collector_id = ?", 7).Count(&count)
	if count != 1 {
		t.Errorf("seed created %d rows, want the existing one untouched (1)", count)
	}
}

func TestSeedIntegrationStateSkipsEmptyAndReserved(t *testing.T) {
	db := seedDB(t)
	s := &CollectorService{DBConnection: db}

	s.seedIntegrationState(7, &IntegrationStateReport{
		Groups: []*CollectorConfigGroup{
			group("", confs("enabled", "true")),
			group(ReservedTLSCertsGroup, confs("enabled", "true")),
		},
	})

	var count int64
	db.GormDB().Model(&models.CollectorIntegrationConfig{}).Count(&count)
	if count != 0 {
		t.Errorf("seeded %d rows, want none", count)
	}
}

func TestSeedIntegrationStateKeepsOtherCollectors(t *testing.T) {
	db := seedDB(t)
	s := &CollectorService{DBConnection: db}

	if err := db.Create(&models.CollectorIntegrationConfig{
		CollectorID: 8, DataType: "syslog", DesiredStateJSON: `[]`, ConfigStatus: ConfigAcked.String(),
	}); err != nil {
		t.Fatal(err)
	}

	s.seedIntegrationState(7, &IntegrationStateReport{
		Groups: []*CollectorConfigGroup{group("firewall-barracuda", confs("enabled", "true"))},
	})

	stored(t, db, 8, "syslog")
	stored(t, db, 7, "firewall-barracuda")
}