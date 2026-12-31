package database

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/agent/models"
)

// newTestDatabase also points config.LogsDBFile (what GetDatabaseSizeInMB
// reads) at the same temp file, since DeleteOld's cap checks go through that
// package-level path rather than the *Database it's called on.
func newTestDatabase(t *testing.T) *Database {
	t.Helper()
	path := filepath.Join(t.TempDir(), "logs.db")
	previous := config.LogsDBFile
	config.LogsDBFile = path
	t.Cleanup(func() { config.LogsDBFile = previous })

	db, err := openSQLite(path)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(&models.Log{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

// ING-F7: deleteOldestBatch is what DeleteOld relies on to evict "just
// enough" rows to get back under the hard disk cap. Plain SQLite (including
// the pure-Go glebarez/sqlite driver this agent uses) doesn't support a
// DELETE ... LIMIT clause — a prior version of this code called
// .Limit(n).Delete(data) directly, which GORM/SQLite silently ignore the
// Limit on, deleting every matching row regardless of n. The fix wraps the
// bound in a SELECT subquery (LIMIT works there) and deletes WHERE id IN
// (that subquery) — this test proves exactly that bound holds today, with
// far more candidate rows than the batch size so a regression back to
// "delete everything" would be caught immediately.
func TestDeleteOldestBatchBoundsRowCount(t *testing.T) {
	db := newTestDatabase(t)
	const total = deleteBatchSize*2 + 200

	base := time.Now().Add(-time.Duration(total) * time.Second)
	for i := 0; i < total; i++ {
		row := models.Log{
			ID:        fmt.Sprintf("id-%04d", i),
			CreatedAt: base.Add(time.Duration(i) * time.Second), // ascending: id-0000 is oldest
			Processed: false,
		}
		if err := db.db.Create(&row).Error; err != nil {
			t.Fatalf("seed row %d: %v", i, err)
		}
	}

	result := db.deleteOldestBatch(&models.Log{}, "processed = ?", false)
	if result.Error != nil {
		t.Fatalf("deleteOldestBatch: %v", result.Error)
	}
	if result.RowsAffected != int64(deleteBatchSize) {
		t.Fatalf("deleted %d rows in one call, want exactly %d (an unbounded DELETE would have wiped all %d)",
			result.RowsAffected, deleteBatchSize, total)
	}

	var remaining int64
	if err := db.db.Model(&models.Log{}).Count(&remaining).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if want := int64(total - deleteBatchSize); remaining != want {
		t.Fatalf("remaining rows = %d, want %d", remaining, want)
	}

	// Oldest-first: the surviving rows must be the newest ones, i.e. id-0000
	// (the very oldest) must be gone and the newest row must still be there.
	var oldestStillThere, newestStillThere int64
	db.db.Model(&models.Log{}).Where("id = ?", "id-0000").Count(&oldestStillThere)
	db.db.Model(&models.Log{}).Where("id = ?", fmt.Sprintf("id-%04d", total-1)).Count(&newestStillThere)
	if oldestStillThere != 0 {
		t.Fatalf("the oldest row survived a batch delete meant to evict oldest-first")
	}
	if newestStillThere != 1 {
		t.Fatalf("the newest row did not survive a batch delete meant to evict oldest-first")
	}
}

// DeleteOld must gate its hard-cap eviction on live logical bytes, not physical
// file size. A DELETE leaves the freed pages in SQLite's freelist, so the file
// stays large until reused; measuring the file makes the old loop believe the
// DB is over the hard cap and wipe undelivered (processed = false) rows even
// though the live data is tiny.
func TestDeleteOldKeepsUnprocessedWhenOnlyTheFileIsInflated(t *testing.T) {
	db := newTestDatabase(t)

	// 80 rows x ~100KB so the physical file settles around 8MB (>= 6MB in whole
	// megabytes, which is what the old GetDatabaseSizeInMB gates on).
	big := make([]byte, 100*1024)
	for i := 0; i < 80; i++ {
		row := models.Log{ID: fmt.Sprintf("big-%03d", i), DataSource: "src", Type: "t",
			Log: string(big), CreatedAt: time.Now().Add(time.Duration(i) * time.Second), Processed: true}
		if err := db.db.Create(&row).Error; err != nil {
			t.Fatalf("seed %d: %v", i, err)
		}
	}

	// Delete all of them: pages go to the freelist, file size unchanged. Live
	// data is now just the schema rows, so Phase 1 (retention) stays idle.
	res := db.db.Where("id IN (SELECT id FROM logs ORDER BY created_at ASC LIMIT 80)").Delete(&models.Log{})
	if res.Error != nil {
		t.Fatalf("delete 80: %v", res.Error)
	}

	// Two undelivered rows added afterwards (live data is tiny, file is inflated freelist).
	for i := 0; i < 2; i++ {
		row := models.Log{ID: fmt.Sprintf("keep-%d", i), DataSource: "src", Type: "t",
			Log: string(big), CreatedAt: time.Now().Add(time.Duration(i) * time.Second), Processed: false}
		if err := db.db.Create(&row).Error; err != nil {
			t.Fatalf("keep seed: %v", err)
		}
	}

	// retention=1MB -> hardCap=5MB. Live data (2 rows) is under 1MB and the
	// file is ~8MB only because of the freelist, so no row may be dropped.
	_ = db.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);").Error
	onDisk, err := db.onDiskBytes()
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if onDisk < 6*1024*1024 {
		t.Fatalf("test setup wrong: physical file is only %d bytes, need it >= 6MB so the old whole-MB gate (file > 5x retention) fires", onDisk)
	}

	processedDeleted, unprocessedDeleted, err := db.DeleteOld(&models.Log{}, 1)
	if err != nil {
		t.Fatalf("DeleteOld: %v", err)
	}
	if processedDeleted != 0 || unprocessedDeleted != 0 {
		t.Fatalf("DeleteOld dropped %d processed / %d unprocessed rows although live data is under the retention", processedDeleted, unprocessedDeleted)
	}
	var unprocessed int64
	if err := db.db.Model(&models.Log{}).Where("processed = ?", false).Count(&unprocessed).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if unprocessed != 2 {
		t.Fatalf("unprocessed rows = %d, want 2 (both must survive)", unprocessed)
	}
}

// DeleteOld must stop issuing hard-cap deletes once the remaining rows no
// longer exceed the cap, rather than always running until nothing is left —
// the other half of ING-F7's "not just enough" complaint.
func TestDeleteOldDoesNotDeleteEverythingWhenNothingIsOverTheSoftCap(t *testing.T) {
	db := newTestDatabase(t)
	row := models.Log{ID: "only-row", CreatedAt: time.Now(), Processed: true}
	if err := db.db.Create(&row).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	// A huge retention figure means both the soft cap and the hard cap
	// (retention * HardCapMultiplier) are far above this tiny table's size.
	processedDeleted, unprocessedDeleted, err := db.DeleteOld(&models.Log{}, 1_000_000)
	if err != nil {
		t.Fatalf("DeleteOld: %v", err)
	}
	if processedDeleted != 0 || unprocessedDeleted != 0 {
		t.Fatalf("deleted %d/%d rows, want 0/0 (nothing is over either cap)", processedDeleted, unprocessedDeleted)
	}

	var remaining int64
	db.db.Model(&models.Log{}).Count(&remaining)
	if remaining != 1 {
		t.Fatalf("remaining rows = %d, want 1", remaining)
	}
}

func TestOpenSQLiteConfiguresWALAndNormalSync(t *testing.T) {
	db := newTestDatabase(t)

	var journalMode string
	if err := db.db.Raw("PRAGMA journal_mode;").Scan(&journalMode).Error; err != nil {
		t.Fatalf("PRAGMA journal_mode: %v", err)
	}
	if !strings.EqualFold(journalMode, "wal") {
		t.Fatalf("journal_mode = %q, want wal", journalMode)
	}

	var syncMode int
	if err := db.db.Raw("PRAGMA synchronous;").Scan(&syncMode).Error; err != nil {
		t.Fatalf("PRAGMA synchronous: %v", err)
	}
	// SQLite PRAGMA synchronous: 0=OFF, 1=NORMAL, 2=FULL, 3=EXTRA.
	if syncMode != 1 {
		t.Fatalf("synchronous = %d, want 1 (NORMAL)", syncMode)
	}

	var busyTimeout int
	if err := db.db.Raw("PRAGMA busy_timeout;").Scan(&busyTimeout).Error; err != nil {
		t.Fatalf("PRAGMA busy_timeout: %v", err)
	}
	if busyTimeout < 5000 {
		t.Fatalf("busy_timeout = %d, want >= 5000", busyTimeout)
	}
}
