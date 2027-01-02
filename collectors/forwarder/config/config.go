package config

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/google/uuid"
	"github.com/utmstack/UTMStack/collectors/forwarder/utils"
	"github.com/utmstack/UTMStack/shared/fs"
	"gopkg.in/yaml.v3"
)

type InstallationUUID struct {
	UUID string `yaml:"uuid"`
}

type Config struct {
	Server             string `yaml:"server"`
	CollectorID        uint   `yaml:"collector-id"`
	CollectorKey       string `yaml:"collector-key"`
	SkipCertValidation bool   `yaml:"insecure"`
	NoRemoteControl    bool   `yaml:"no-remote-control"`
}

var (
	cnf                = Config{}
	confErr            error
	confOnce           sync.Once
	installationId     = ""
	installationIdErr  error
	installationIdOnce sync.Once
)

func resetCacheForTest() {
	cnf = Config{}
	confErr = nil
	confOnce = sync.Once{}
	installationId = ""
	installationIdErr = nil
	installationIdOnce = sync.Once{}
}

func GetCurrentConfig() (*Config, error) {
	confOnce.Do(func() {
		var encryptConfig Config
		if err := fs.ReadYAML(ConfigurationFile, &encryptConfig); err != nil {
			confErr = fmt.Errorf("error reading config file: %v", err)
			return
		}

		id, err := GetUUID()
		if err != nil {
			confErr = fmt.Errorf("failed to get uuid: %v", err)
			return
		}

		collectorKey, err := utils.DecryptAES(encryptConfig.CollectorKey, REPLACE_KEY, id)
		if err != nil {
			confErr = fmt.Errorf("error decrypting collector key: %v", err)
			return
		}

		cnf.Server = encryptConfig.Server
		cnf.CollectorID = encryptConfig.CollectorID
		cnf.CollectorKey = collectorKey
		cnf.SkipCertValidation = encryptConfig.SkipCertValidation
		cnf.NoRemoteControl = encryptConfig.NoRemoteControl
	})
	if confErr != nil {
		return nil, confErr
	}
	return &cnf, nil
}

func SaveConfig(cnf *Config) error {
	id, err := uuid.NewRandom()
	if err != nil {
		return fmt.Errorf("failed to generate uuid: %v", err)
	}
	uuidStr := id.String()

	encryptedKey, err := utils.EncryptAES(cnf.CollectorKey, REPLACE_KEY, uuidStr)
	if err != nil {
		return fmt.Errorf("error encrypting collector key: %v", err)
	}

	// Verify round-trip before touching files on disk so a bad build key or
	// encryption error cannot leave collector-uuid.yml and collector-config.yml
	// out of sync.
	if roundTrip, err := utils.DecryptAES(encryptedKey, REPLACE_KEY, uuidStr); err != nil || roundTrip != cnf.CollectorKey {
		return fmt.Errorf("error verifying encrypted collector key: %v", err)
	}

	encryptConf := &Config{
		Server:             cnf.Server,
		CollectorID:        cnf.CollectorID,
		CollectorKey:       encryptedKey,
		SkipCertValidation: cnf.SkipCertValidation,
		NoRemoteControl:    cnf.NoRemoteControl,
	}

	if err := writeYAMLAtomic(UUIDFileName, InstallationUUID{UUID: uuidStr}, 0o600); err != nil {
		return fmt.Errorf("error writing uuid file: %v", err)
	}
	if err := writeYAMLAtomic(ConfigurationFile, encryptConf, 0o600); err != nil {
		return err
	}
	return nil
}

func GenerateNewUUID() (string, error) {
	id, err := uuid.NewRandom()
	if err != nil {
		return "", fmt.Errorf("failed to generate uuid: %v", err)
	}

	installUUID := InstallationUUID{
		UUID: id.String(),
	}

	if err = writeYAMLAtomic(UUIDFileName, installUUID, 0o600); err != nil {
		return "", fmt.Errorf("error writing uuid file: %v", err)
	}

	return installUUID.UUID, nil
}

func GetUUID() (string, error) {
	installationIdOnce.Do(func() {
		var id = InstallationUUID{}
		if err := fs.ReadYAML(UUIDFileName, &id); err != nil {
			installationIdErr = fmt.Errorf("error reading uuid file: %v", err)
			return
		}

		installationId = id.UUID
	})

	if installationIdErr != nil {
		return "", installationIdErr
	}

	return installationId, nil
}

// writeYAMLAtomic marshals data to a temp file in the same directory with
// restricted permissions, syncs it, and atomically renames it over dest.
func writeYAMLAtomic(dest string, data interface{}, mode os.FileMode) error {
	yamlData, err := yaml.Marshal(data)
	if err != nil {
		return fmt.Errorf("error marshaling YAML: %w", err)
	}

	dir := filepath.Dir(dest)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("error creating directory %s: %w", dir, err)
	}

	tmp, err := os.CreateTemp(dir, "."+filepath.Base(dest)+".tmp-*")
	if err != nil {
		return fmt.Errorf("error creating temp YAML file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("error setting temp YAML permissions: %w", err)
	}
	if _, err := tmp.Write(yamlData); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("error writing temp YAML file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("error syncing temp YAML file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("error closing temp YAML file: %w", err)
	}
	if err := os.Rename(tmpPath, dest); err != nil {
		return fmt.Errorf("error renaming temp YAML file: %w", err)
	}
	cleanup = false
	if err := os.Chmod(dest, mode); err != nil {
		return fmt.Errorf("error restricting permissions on %s: %w", dest, err)
	}
	return nil
}
