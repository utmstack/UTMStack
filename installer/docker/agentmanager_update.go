package docker

import (
	"fmt"
	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
)

func shouldReexposeAgentManager9001(oldMajor, currentMajor int) bool {
	return oldMajor > 0 && oldMajor < currentMajor
}

func shouldCloseEventProcessorPort8000(oldMajor int) bool {
	return oldMajor == 11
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

// CloseEventProcessorPort8000 unpublishes 8000 from the event processor
// manager before an update is applied. The v11 compose published 8000:8000
// there; v12 gives that port to bitdefender, so the manager still holding it
// would keep the new service from binding. A no-op unless the running stack
// is on the v11 line.
func CloseEventProcessorPort8000() {
	if !shouldCloseEventProcessorPort8000(oldStackMajor()) {
		return
	}

	fmt.Print("Closing event processor port 8000 before update")
	if err := unpublishServicePort("8000", "utmstack_event-processor-manager"); err != nil {
		fmt.Printf(" [WARNING]\nwarning: could not unpublish 8000 on utmstack_event-processor-manager: %v\n", err)
		return
	}
	fmt.Println(" [OK]")
}

