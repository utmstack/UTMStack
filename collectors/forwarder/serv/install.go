package serv

import (
	"fmt"
	"os"

	"github.com/kardianos/service"
	"github.com/utmstack/UTMStack/shared/svc"
)

// InstallServiceE installs, configures failure recovery for, and starts the
// forwarder system service, returning any error so callers can clean up locks
// or surface errors cleanly.
func InstallServiceE() error {
	svcConfig := GetConfigServ()
	prg := new(program)
	newService, err := service.New(prg, svcConfig)
	if err != nil {
		return fmt.Errorf("error creating new service: %w", err)
	}
	if err := newService.Install(); err != nil {
		return fmt.Errorf("error installing new service: %w", err)
	}

	if err := svc.EnsureRecovery(svcConfig.Name); err != nil {
		fmt.Printf("\nWarning configuring service recovery: %v\n", err)
	}

	if err := newService.Start(); err != nil {
		return fmt.Errorf("error starting new service: %w", err)
	}
	return nil
}

func InstallService() {
	if err := InstallServiceE(); err != nil {
		fmt.Println("\n" + err.Error())
		os.Exit(1)
	}
}
