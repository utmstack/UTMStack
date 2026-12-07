package docker

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
)

func shouldReexposeAgentManager9001(oldMajor, currentMajor int) bool {
	return oldMajor > 0 && oldMajor < currentMajor
}

func ReexposeAgentManagerPort() {
	oldMajor := stackMajorFrom(config.OldVersionFilePath)
	currentMajor := stackMajorFrom(config.VersionFilePath)
	if !shouldReexposeAgentManager9001(oldMajor, currentMajor) {
		return
	}
	if err := utils.RunCmd("docker", "service", "update",
		"--force",
		"--publish-add", "9001:9001", "utmstack_agentmanager"); err != nil {
		fmt.Printf(" [WARNING]\nwarning: could not publish 9001 on utmstack_agentmanager: %v\n", err)
		return
	}
	fmt.Println(" [OK]")
}

func stackMajorFrom(path string) int {
	if !utils.CheckIfPathExist(path) {
		return 0
	}
	var vf struct {
		Version string `json:"version"`
	}
	if err := utils.ReadJson(path, &vf); err != nil {
		return 0
	}
	return stackMajor(vf.Version)
}

func stackMajor(version string) int {
	version = strings.TrimSpace(version)
	version = strings.TrimPrefix(version, "v")
	parts := strings.Split(version, ".")
	major, err := strconv.Atoi(strings.SplitN(parts[0], "-", 2)[0])
	if err != nil {
		return 0
	}
	return major
}
