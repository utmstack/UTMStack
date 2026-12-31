package database

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"

	"github.com/glebarez/sqlite"
	"github.com/utmstack/UTMStack/agent/config"
	"github.com/utmstack/UTMStack/agent/utils"
	"github.com/utmstack/UTMStack/shared/fs"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var (
	dbInstance *Database
	dbOnce     sync.Once
	dbInitErr  error
)

type Database struct {
	db     *gorm.DB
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

const HardCapMultiplier = 5

const deleteBatchSize = 500

// liveBytesLocked returns the live page bytes (page_count - freelist_count)
// of the database. DELETE does not shrink the file; the freed pages stay in
// the freelist until reused, so physical file size overstates live data.
// Caller must hold d.locker.
func (d *Database) liveBytesLocked() (int64, error) {
	var pageCount, freelistCount, pageSize int64
	if err := d.db.Raw("PRAGMA page_count;").Scan(&pageCount).Error; err != nil {
		return 0, fmt.Errorf("reading sqlite page_count: %w", err)
	}
	if err := d.db.Raw("PRAGMA freelist_count;").Scan(&freelistCount).Error; err != nil {
		return 0, fmt.Errorf("reading sqlite freelist_count: %w", err)
	}
	if err := d.db.Raw("PRAGMA page_size;").Scan(&pageSize).Error; err != nil {
		return 0, fmt.Errorf("reading sqlite page_size: %w", err)
	}
	if pageSize <= 0 {
		pageSize = 4096
	}
	live := pageCount - freelistCount
	if live < 0 {
		live = 0
	}
	return live * pageSize, nil
}

// onDiskBytes returns the physical bytes occupied by the SQLite database
// including its WAL file when WAL mode is active.
func (d *Database) onDiskBytes() (int64, error) {
	return sqliteFilesBytes(config.LogsDBFile)
}

func sqliteFilesBytes(dbPath string) (int64, error) {
	fi, err := os.Stat(dbPath)
	if err != nil {
		return 0, err
	}
	total := fi.Size()
	if wal, err := os.Stat(dbPath + "-wal"); err == nil {
		total += wal.Size()
	}
	return total, nil
}

// DeleteOld reclaims space in bounded per-batch lock slices so live writers
// are never starved during cleanup. It gates on live page bytes, not physical
// file size, so freed-but-unreused pages cannot make the hard-cap loop wipe
// undelivered (processed = false) rows.
func (d *Database) DeleteOld(data interface{}, retentionMegabytes int) (processedDeleted int, unprocessedDeleted int, err error) {
	if retentionMegabytes < 1 {
		retentionMegabytes = 1
	}
	retentionBytes := int64(retentionMegabytes) * 1024 * 1024
	hardCapBytes := retentionBytes * HardCapMultiplier

	for {
		d.locker.Lock()
		liveBytes, sizeErr := d.liveBytesLocked()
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

	for {
		d.locker.Lock()
		liveBytes, sizeErr := d.liveBytesLocked()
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

	if processedDeleted+unprocessedDeleted > 0 {
		d.locker.Lock()
		// Checkpoint and truncate the WAL so freed pages are returned to the
		// main file and reclaimed on disk before evaluating VACUUM.
		_ = d.db.Exec("PRAGMA wal_checkpoint(TRUNCATE);").Error
		liveBytes, errLive := d.liveBytesLocked()
		onDisk, errDisk := d.onDiskBytes()
		if errLive == nil && errDisk == nil && onDisk > hardCapBytes && onDisk-liveBytes > liveBytes {
			if vErr := d.db.Exec("VACUUM;").Error; vErr != nil {
				utils.Logger.ErrorF("database: VACUUM after DeleteOld failed (database stays above the hard cap): %v", vErr)
			}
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

func openSQLite(path string) (*Database, error) {
	conn, err := gorm.Open(sqlite.Open(path), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, fmt.Errorf("connecting with database: %w", err)
	}
	if sqlDB, err := conn.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	// WAL + synchronous=NORMAL avoids per-row fsync stalls on burst-throttled
	// cloud disks (which otherwise cap Create/Update throughput to ~5-15 eps)
	// while preserving durability against agent crashes.
	for _, pragma := range []string{
		"PRAGMA journal_mode=WAL;",
		"PRAGMA synchronous=NORMAL;",
		"PRAGMA busy_timeout=5000;",
	} {
		if err := conn.Exec(pragma).Error; err != nil {
			return nil, fmt.Errorf("applying %s: %w", pragma, err)
		}
	}
	return &Database{db: conn}, nil
}

func GetDB() (*Database, error) {
	dbOnce.Do(func() {
		path := filepath.Join(fs.GetExecutablePath(), "logs_process")
		if err := fs.CreateDirIfNotExist(path); err != nil {
			dbInitErr = fmt.Errorf("creating database path: %w", err)
			return
		}

		path = config.LogsDBFile
		if _, err := os.Stat(path); os.IsNotExist(err) {
			file, err := os.Create(path)
			if err != nil {
				dbInitErr = fmt.Errorf("creating database file: %w", err)
				return
			}
			file.Close()
		}

		db, err := openSQLite(path)
		if err != nil {
			dbInitErr = err
			return
		}

		dbInstance = db
	})

	if dbInitErr != nil {
		return nil, dbInitErr
	}
	return dbInstance, nil
}

func GetDatabaseSizeInMB() (int, error) {
	total, err := sqliteFilesBytes(config.LogsDBFile)
	if err != nil {
		return 0, err
	}
	return int(total / (1024 * 1024)), nil
}
