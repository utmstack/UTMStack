package database

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/agent/models"
)

func TestOpenConfiguresWALAndBatchOperations(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "agent_logs.db")
	db, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer db.Close()

	var journalMode string
	if err := db.db.Raw("PRAGMA journal_mode;").Scan(&journalMode).Error; err != nil {
		t.Fatalf("failed to read journal_mode: %v", err)
	}
	if journalMode != "wal" {
		t.Fatalf("journal_mode = %q, want %q", journalMode, "wal")
	}

	var busyTimeout int
	if err := db.db.Raw("PRAGMA busy_timeout;").Scan(&busyTimeout).Error; err != nil {
		t.Fatalf("failed to read busy_timeout: %v", err)
	}
	if busyTimeout < 5000 {
		t.Fatalf("busy_timeout = %d, want >= 5000", busyTimeout)
	}

	if err := db.Migrate(&models.Log{}); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	now := time.Now().UTC()
	batch := []*models.Log{
		{ID: "log-1", CreatedAt: now, DataSource: "host-a", Type: "linux_agent", Log: "msg-1", Processed: false},
		{ID: "log-2", CreatedAt: now, DataSource: "host-a", Type: "linux_agent", Log: "msg-2", Processed: false},
		{ID: "log-3", CreatedAt: now, DataSource: "host-a", Type: "syslog", Log: "msg-3", Processed: false},
	}
	if err := db.CreateBatch(batch); err != nil {
		t.Fatalf("CreateBatch failed: %v", err)
	}

	if err := db.MarkProcessedBatch([]string{"log-1", "log-3"}); err != nil {
		t.Fatalf("MarkProcessedBatch failed: %v", err)
	}

	var remaining []models.Log
	if _, err := db.Find(&remaining, "processed", false); err != nil {
		t.Fatalf("Find unprocessed failed: %v", err)
	}
	if len(remaining) != 1 || remaining[0].ID != "log-2" {
		t.Fatalf("unprocessed logs = %+v, want only log-2", remaining)
	}
}

func TestDeleteOldPreservesUnprocessedWhenProcessedRowsExceedRetention(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "retention_test.db")
	db, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer db.Close()

	if err := db.Migrate(&models.Log{}); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	// Insert ~2.5 MB of processed logs (above 1 MB retention) plus 10 undelivered logs.
	// With the old os.Stat() loop, WAL tombstones prevented the file from shrinking during
	// DELETE, causing Phase 2 to wipe all undelivered (processed=false) rows.
	payload := string(make([]byte, 2048))
	base := time.Now().UTC().Add(-10 * time.Minute)
	batch := make([]*models.Log, 0, 1300)
	for i := 0; i < 1250; i++ {
		batch = append(batch, &models.Log{
			ID:         "proc-" + time.Duration(i).String(),
			CreatedAt:  base.Add(time.Duration(i) * time.Millisecond),
			DataSource: "10.5.100.13",
			Type:       "syslog",
			Log:        payload,
			Processed:  true,
		})
	}
	for i := 0; i < 10; i++ {
		batch = append(batch, &models.Log{
			ID:         "unproc-" + time.Duration(i).String(),
			CreatedAt:  base.Add(time.Duration(2000+i) * time.Millisecond),
			DataSource: "10.5.100.13",
			Type:       "syslog",
			Log:        payload,
			Processed:  false,
		})
	}
	if err := db.CreateBatch(batch); err != nil {
		t.Fatalf("CreateBatch failed: %v", err)
	}

	procDel, unprocDel, err := db.DeleteOld(&models.Log{}, 1)
	if err != nil {
		t.Fatalf("DeleteOld failed: %v", err)
	}
	if procDel == 0 {
		t.Fatalf("expected processed rows to be deleted when > 1 MB, got procDel=0")
	}
	if unprocDel != 0 {
		t.Fatalf("expected 0 undelivered rows deleted (live unprocessed << 5 MB hard cap), got unprocDel=%d", unprocDel)
	}

	remaining, err := db.FindUnprocessedOlderThan(time.Now().UTC(), 100)
	if err != nil {
		t.Fatalf("FindUnprocessedOlderThan failed: %v", err)
	}
	if len(remaining) != 10 {
		t.Fatalf("remaining unprocessed = %d, want 10", len(remaining))
	}
}

func TestFindUnprocessedOlderThanSkipsInFlightAndCapsLimit(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "cutoff_test.db")
	db, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer db.Close()

	if err := db.Migrate(&models.Log{}); err != nil {
		t.Fatalf("Migrate failed: %v", err)
	}

	now := time.Now().UTC()
	if err := db.CreateBatch([]*models.Log{
		{ID: "old-1", CreatedAt: now.Add(-2 * time.Minute), DataSource: "h", Type: "syslog", Log: "a", Processed: false},
		{ID: "old-2", CreatedAt: now.Add(-1 * time.Minute), DataSource: "h", Type: "syslog", Log: "b", Processed: false},
		{ID: "fresh", CreatedAt: now.Add(-5 * time.Second), DataSource: "h", Type: "syslog", Log: "c", Processed: false},
	}); err != nil {
		t.Fatalf("CreateBatch failed: %v", err)
	}

	got, err := db.FindUnprocessedOlderThan(now.Add(-30*time.Second), 1)
	if err != nil {
		t.Fatalf("FindUnprocessedOlderThan failed: %v", err)
	}
	if len(got) != 1 || got[0].ID != "old-1" {
		t.Fatalf("got %+v, want [old-1] (oldest, limited to 1, skipping fresh)", got)
	}
}
