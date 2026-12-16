package system

import (
	"fmt"

	sigar "github.com/cloudfoundry/gosigar"
	"github.com/shirou/gopsutil/v3/cpu"
	"github.com/shirou/gopsutil/v3/host"
	"github.com/utmstack/UTMStack/installer/config"
)

func CheckMem(size uint64) error {
	m := sigar.Mem{}
	err := m.Get()
	if err != nil {
		return err
	}

	total := m.Total / 1024 / 1024 / 1024
	if total < size-1 {
		return fmt.Errorf("your system does not have the minimum required memory: %v GB", size)
	}
	return nil
}

func CheckDisk(size uint64) error {
	d := sigar.FileSystemUsage{}
	err := d.Get("/")
	if err != nil {
		return err
	}

	free := d.Free / 1024 / 1024
	if free < size-1 {
		return fmt.Errorf("your system does not have the minimum required free disk space: %v GB", size)
	}

	return nil
}

func CheckCPU(cores int) error {
	c, _ := cpu.Counts(true)
	if c < cores {
		return fmt.Errorf("your system does not have the minimum required CPU cores: %v", cores)
	}
	return nil
}

func CheckDistro() (string, error) {
	info, _ := host.Info()

	distro := info.Platform
	if distro != config.RequiredDistroUbuntu && distro != config.RequiredDistroDebian && distro != config.RequiredDistroRHEL {
		return "", fmt.Errorf("your Linux distribution (%s) is not supported. Supported distributions are: %s, %s, %s",
			distro, config.RequiredDistroUbuntu, config.RequiredDistroDebian, config.RequiredDistroRHEL)
	}

	return distro, nil
}

const (
	minIngestQueueBytes = 1 << 30
	maxIngestQueueBytes = 500 << 30
)

// IngestQueueMaxBytes is how much disk the log queue in NATS may use: a quarter of what is free where it
// lives, so a flood of logs costs the oldest queued logs and never the disk the rest of the stack needs.
func IngestQueueMaxBytes(path string) uint64 {
	d := sigar.FileSystemUsage{}
	if err := d.Get(path); err != nil {
		return minIngestQueueBytes
	}

	n := d.Avail * 1024 / 4
	if n < minIngestQueueBytes {
		return minIngestQueueBytes
	}
	if n > maxIngestQueueBytes {
		return maxIngestQueueBytes
	}
	return n
}
