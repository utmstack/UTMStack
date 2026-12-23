package docker

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
)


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


func oldStackMajor() int {
	if major := stackMajorFrom(config.OldVersionFilePath); major > 0 {
		return major
	}
	return runningStackMajor("utmstack_event-processor-manager")
}

func runningStackMajor(service string) int {
	return stackMajor(runningStackVersion(service))
}

func runningStackVersion(service string) string {
	out, err := utils.RunCmdWithOutput("docker", "service", "inspect",
		"--format", "{{.Spec.TaskTemplate.ContainerSpec.Image}}", service)
	if err != nil || len(out) == 0 {
		return ""
	}
	return imageTag(strings.TrimSpace(out[0]))
}

func imageTag(image string) string {
	image = strings.TrimSpace(image)
	if at := strings.Index(image, "@"); at >= 0 {
		image = image[:at]
	}
	lastSlash := strings.LastIndex(image, "/")
	lastColon := strings.LastIndex(image, ":")
	if lastColon > lastSlash {
		return image[lastColon+1:]
	}
	return ""
}

func PopulateOldVersionFile() {
	if utils.CheckIfPathExist(config.OldVersionFilePath) {
		return
	}

	version := runningStackVersion("utmstack_event-processor-manager")
	if version == "" {
		return
	}

	if err := writeOldVersionFile(version); err != nil {
		fmt.Printf(" [WARNING]\nwarning: could not populate old version file: %v\n", err)
		return
	}

	fmt.Printf(" [OK] populated old version file with %s\n", version)
}

func writeOldVersionFile(version string) error {
	oldVer := struct {
		Version   string `json:"version"`
		Changelog string `json:"changelog"`
		Edition   string `json:"edition"`
	}{
		Version: version,
	}
	return utils.WriteJSON(config.OldVersionFilePath, &oldVer)
}

func unpublishServicePort(port, service string) error {
	for attempt := range 5 {
		if attempt > 0 {
			time.Sleep(time.Second)
		}
		if err := utils.RunCmd("docker", "service", "update",
			"--force", "--publish-rm", port, service); err == nil {
			return nil
		}
	}
	return fmt.Errorf("could not unpublish %s on %s after 5 attempts", port, service)
}
