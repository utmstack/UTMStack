package database

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/agent/models"
	"github.com/utmstack/UTMStack/shared/fs"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var (
	dbInstance *Database
	dbOnce     sync.Once
	dbInitErr  error
)

const (
	deleteBatchSize = 500
	insertBatchSize = 100
)

type Database struct {
	db     *gorm.DB
	path   string
	locker sync.RWMutex
}

func (d *Database) Migrate(data interface{}) error {
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.AutoMigrate(data)
}

func (d *Database) Create(data interface{}) error {
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.Create(data).Error
}

func (d *Database) CreateBatch(logs []*models.Log) error {
	if len(logs) == 0 {
		return nil
	}
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.CreateInBatches(logs, insertBatchSize).Error
}

func (d *Database) MarkProcessedBatch(ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.Model(&models.Log{}).Where("id IN ?", ids).Update("processed", true).Error
}

func (d *Database) Find(data interface{}, field string, value interface{}) (bool, error) {
	d.locker.RLock()
	defer d.locker.RUnlock()
	err := d.db.Where(fmt.Sprintf("%v = ?", field), value).Find(data).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func (d *Database) GetAll(data interface{}) error {
	d.locker.RLock()
	defer d.locker.RUnlock()
	if err := d.db.Find(data).Error; err != nil {
		return err
	}
	return nil
}

func (d *Database) Update(data interface{}, searchField string, searchValue string, modifyField string, newValue interface{}) error {
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.Model(data).Where(fmt.Sprintf("%v = ?", searchField), searchValue).Update(modifyField, newValue).Error
}

func (d *Database) Delete(data interface{}, field string, value string) error {
	d.locker.Lock()
	defer d.locker.Unlock()
	return d.db.Where(fmt.Sprintf("%v = ?", field), value).Delete(data).Error
}

func (d *Database) Close() error {
	d.locker.Lock()
	defer d.locker.Unlock()
	sqlDB, err := d.db.DB()
	if err != nil {
		return err
	}
	return sqlDB.Close()
}

// FindUnprocessedOlderThan returns at most limit unprocessed logs created before cutoff,
// ordered oldest-first, so in-flight rows awaiting acks are not prematurely re-enqueued.
func (d *Database) FindUnprocessedOlderThan(cutoff time.Time, limit int) ([]models.Log, error) {
	if limit <= 0 {
		limit = 2000
	}
	d.locker.RLock()
	defer d.locker.RUnlock()
	var logs []models.Log
	err := d.db.Where("processed = ? AND created_at < ?", false, cutoff).
		Order("created_at ASC").
		Limit(limit).
		Find(&logs).Error
	if err != nil {
		return nil, err
	}
	return logs, nil
}

const HardCapMultiplier = 5

// liveAndDiskBytesLocked returns (liveBytes, freelistBytes, onDiskBytes).
// Caller must hold d.locker (RLock or Lock).
func (d *Database) liveAndDiskBytesLocked() (int64, int64, int64, error) {
	var pageCount, freelistCount, pageSize int64
	if err := d.db.Raw("PRAGMA page_count;").Scan(&pageCount).Error; err != nil {
		return 0, 0, 0, fmt.Errorf("reading sqlite page_count: %w", err)
	}
	if err := d.db.Raw("PRAGMA freelist_count;").Scan(&freelistCount).Error; err != nil {
		return 0, 0, 0, fmt.Errorf("reading sqlite freelist_count: %w", err)
	}
	if err := d.db.Raw("PRAGMA page_size;").Scan(&pageSize).Error; err != nil {
		return 0, 0, 0, fmt.Errorf("reading sqlite page_size: %w", err)
	}
	if pageSize <= 0 {
		pageSize = 4096
	}
	livePages := pageCount - freelistCount
	if livePages < 0 {
		livePages = 0
	}
	liveBytes := livePages * pageSize
	freelistBytes := freelistCount * pageSize

	var onDiskBytes int64
	dbPath := d.path
	if dbPath == "" {
		dbPath = config.LogsDBFile
	}
	for _, p := range []string{dbPath, dbPath + "-wal", dbPath + "-shm"} {
		if fi, err := os.Stat(p); err == nil {
			onDiskBytes += fi.Size()
		}
	}
	return liveBytes, freelistBytes, onDiskBytes, nil
}

// DeleteOld reclaims space in bounded per-batch lock slices so live writers
// (CreateBatch / MarkProcessedBatch) are never starved during cleanup.
// Uses SQLite live page accounting (page_count - freelist_count) rather than raw
// file size inside the DELETE loop so WAL tombstones cannot trick the loop into
// wiping undelivered (processed = false) logs.
func (d *Database) DeleteOld(data interface{}, retentionMegabytes int) (processedDeleted int, unprocessedDeleted int, err error) {
	if retentionMegabytes < 1 {
		retentionMegabytes = 1
	}
	retentionBytes := int64(retentionMegabytes) * 1024 * 1024
	hardCapBytes := retentionBytes * HardCapMultiplier

	// Phase 1: delete oldest processed rows in small lock slices until live data
	// fits within retentionBytes (or no processed rows remain).
	for {
		d.locker.Lock()
		liveBytes, _, _, sizeErr := d.liveAndDiskBytesLocked()
		if sizeErr != nil {
			d.locker.Unlock()
			return processedDeleted, unprocessedDeleted, sizeErr
		}
		if liveBytes <= retentionBytes {
			d.locker.Unlock()
			break
		}
		result := d.deleteOldestBatch(data, "processed = ?", true)
		d.locker.Unlock()

		if result.Error != nil {
			return processedDeleted, unprocessedDeleted, result.Error
		}
		if result.RowsAffected == 0 {
			break
		}
		processedDeleted += int(result.RowsAffected)
		runtime.Gosched()
	}

	// Checkpoint WAL to truncate tombstone pages before deciding whether
	// undelivered logs actually exceed the hard cap.
	d.locker.Lock()
	_, _, onDiskBeforeCheckpoint, sizeErr := d.liveAndDiskBytesLocked()
	if sizeErr == nil && (processedDeleted > 0 || onDiskBeforeCheckpoint > retentionBytes) {
		_ = d.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);").Error
	}
	d.locker.Unlock()

	// Phase 2: only delete undelivered (processed = false) rows if actual LIVE
	// page bytes still exceed hardCapBytes after all processed rows are gone.
	for {
		d.locker.Lock()
		liveBytes, _, _, sizeErr := d.liveAndDiskBytesLocked()
		if sizeErr != nil {
			d.locker.Unlock()
			return processedDeleted, unprocessedDeleted, sizeErr
		}
		if liveBytes <= hardCapBytes {
			d.locker.Unlock()
			break
		}
		result := d.deleteOldestBatch(data, "processed = ?", false)
		d.locker.Unlock()

		if result.Error != nil {
			return processedDeleted, unprocessedDeleted, result.Error
		}
		if result.RowsAffected == 0 {
			break
		}
		unprocessedDeleted += int(result.RowsAffected)
		runtime.Gosched()
	}

	// Phase 3: checkpoint WAL and only run VACUUM when physical disk usage exceeds
	// the hard cap and at least half of the database pages are reclaimable freelist.
	// Otherwise SQLite reuses freelist pages directly without blocking live writers.
	if processedDeleted+unprocessedDeleted > 0 {
		d.locker.Lock()
		_ = d.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);").Error
		liveBytes, freelistBytes, onDiskBytes, sizeErr := d.liveAndDiskBytesLocked()
		if sizeErr == nil && onDiskBytes > hardCapBytes && freelistBytes > liveBytes {
			_ = d.db.Exec("VACUUM;").Error
			_ = d.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);").Error
		}
		d.locker.Unlock()
	}

	return processedDeleted, unprocessedDeleted, nil
}

func (d *Database) deleteOldestBatch(data interface{}, cond string, condArgs ...interface{}) *gorm.DB {
	subquery := d.db.Model(data).Select("id").
		Where(cond, condArgs...).
		Order("created_at ASC").
		Limit(deleteBatchSize)
	return d.db.Where("id IN (?)", subquery).Delete(data)
}

// Open initializes a SQLite database at path with WAL mode and busy timeout
// configured for concurrent high-throughput log buffering.
func Open(path string) (*Database, error) {
	if _, err := os.Stat(path); os.IsNotExist(err) {
		file, err := os.Create(path)
		if err != nil {
			return nil, fmt.Errorf("creating database file: %w", err)
		}
		file.Close()
	}

	conn, err := gorm.Open(sqlite.Open(path), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, fmt.Errorf("connecting with database: %w", err)
	}

	for _, pragma := range []string{
		"PRAGMA journal_mode=WAL;",
		"PRAGMA synchronous=NORMAL;",
		"PRAGMA busy_timeout=5000;",
	} {
		if err := conn.Exec(pragma).Error; err != nil {
			return nil, fmt.Errorf("applying sqlite pragma %q: %w", pragma, err)
		}
	}

	return &Database{db: conn, path: path}, nil
}

func GetDB() (*Database, error) {
	dbOnce.Do(func() {
		path := filepath.Join(fs.GetExecutablePath(), "logs_process")
		if err := fs.CreateDirIfNotExist(path); err != nil {
			dbInitErr = fmt.Errorf("creating database path: %w", err)
			return
		}

		dbInstance, dbInitErr = Open(config.LogsDBFile)
	})

	if dbInitErr != nil {
		return nil, dbInitErr
	}
	return dbInstance, nil
}

func GetDatabaseSizeInMB() (int, error) {
	fileInfo, err := os.Stat(config.LogsDBFile)
	if err != nil {
		return 0, err
	}
	totalSize := fileInfo.Size()
	if walInfo, err := os.Stat(config.LogsDBFile + "-wal"); err == nil {
		totalSize += walInfo.Size()
	}
	return int(totalSize / (1024 * 1024)), nil
}
