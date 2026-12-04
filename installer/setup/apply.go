package setup

import (
	"fmt"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/docker"
	"github.com/utmstack/UTMStack/installer/network"
	"github.com/utmstack/UTMStack/installer/services"
	"github.com/utmstack/UTMStack/installer/system"
	"github.com/utmstack/UTMStack/installer/utils"
)

func Apply(version string, updating bool) (string, error) {
	cnf := config.GetConfig()

	fmt.Println("Generating Stack configuration...")
	stack := docker.GetStackConfig()

	// The memory distribution in memory-allocation.json is authoritative and is
	// only ever rewritten by --recalculate-memory (or the one-time fresh-install
	// seed below). On an update we must therefore be able to read it: if it is
	// missing or unparseable, GetStackConfig produced a non-authoritative
	// in-memory balance, and deploying that would silently reset the distribution
	// the operator has on file. Fail loudly instead of guessing.
	if updating && !stack.MemoryAuthoritative {
		return "", fmt.Errorf(
			"memory distribution is missing or corrupt at %s and an update will not re-balance it; "+
				"restore the file from backup, or run the installer with --recalculate-memory to regenerate it deliberately",
			config.MemoryAllocationPath)
	}

	// On a fresh install there is no stored distribution to preserve, so seed
	// the authority file now (one-time baseline). On an update this is a no-op
	// because stack.MemoryAuthoritative is true (the file already exists).
	if !updating {
		if err := docker.EnsureMemoryBaseline(); err != nil {
			return "", err
		}
	}

	// Check distro (always needed for later steps)
	distro, err := system.CheckDistro()
	if err != nil {
		return "", err
	}

	if utils.GetLock(202501131200, stack.LocksDir) {
		fmt.Print("Checking system requirements")
		if err := system.CheckCPU(config.RequiredMinCPUCores); err != nil {
			return "", err
		}
		if err := system.CheckDisk(config.RequiredMinDiskSpace); err != nil {
			return "", err
		}

		// Check verifying prerequisites for AirGap mode
		if !config.ConnectedToInternet {
			fmt.Println(" [OK]")
			fmt.Print("AirGap mode detected - verifying prerequisites...")
			if err := system.VerifyAirGapPrerequisites(); err != nil {
				return "", fmt.Errorf("AirGap prerequisites check failed: %w", err)
			}
		}

		if err := utils.SetLock(202501131200, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(1, stack.LocksDir) {
		fmt.Print("Generating certificates")
		if err := utils.GenerateCerts(stack.Cert); err != nil {
			return "", err
		}
		if err := utils.SetLock(1, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(2, stack.LocksDir) {
		fmt.Print("Preparing system to run UTMStack")
		if err := system.PrepareSystem(distro); err != nil {
			return "", err
		}
		if err := utils.SetLock(2, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(202402081552, stack.LocksDir) {
		fmt.Print("Preparing kernel to run UTMStack")
		if err := system.PrepareKernel(); err != nil {
			return "", err
		}
		if err := utils.SetLock(202402081552, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(202402081553, stack.LocksDir) {
		fmt.Print("Configuring VLAN")
		iface, err := utils.GetMainIface(cnf.MainServer)
		if err != nil {
			return "", err
		}
		// Check AirGap
		if config.ConnectedToInternet {
			if err := network.InstallVlan(distro); err != nil {
				return "", err
			}
		}

		if err := network.ConfigureVLAN(iface, distro); err != nil {
			return "", err
		}
		if err := utils.SetLock(202402081553, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(3, stack.LocksDir) {
		fmt.Print("Configuring Docker")
		// Check AirGap
		if !config.ConnectedToInternet {
			fmt.Println(" [SKIPPED] (AirGap mode detected, skipping Docker installation)")
		} else {
			if err := docker.InstallDocker(distro); err != nil {
				return "", err
			}
		}
		if err := utils.SetLock(3, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(4, stack.LocksDir) {
		fmt.Print("Initializing Swarm")
		// Check AirGap
		if !config.ConnectedToInternet {
			mainIP, err := utils.GetMainIPInAirGapMode()
			if err != nil {
				return "", err
			}
			if err := docker.InitSwarm(mainIP); err != nil {
				return "", err
			}

		} else {
			mainIP, err := utils.GetMainIP()
			if err != nil {
				return "", err
			}
			if err := docker.InitSwarm(mainIP); err != nil {
				return "", err
			}
		}

		if err := utils.SetLock(4, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if !utils.GetLock(5, stack.LocksDir) && utils.GetLock(202407051241, stack.LocksDir) {
		fmt.Print("Removing old services")
		if err := docker.RemoveServices([]string{
			"utmstack_aws",
			"utmstack_bitdefender",
			"utmstack_correlation",
			"utmstack_filebrowser",
			"utmstack_log-auth-proxy",
			"utmstack_logstash",
			"utmstack_mutate",
			"utmstack_office365",
			"utmstack_sophos",
			"utmstack_socai",
		}); err != nil {
			return "", err
		}
		if err := utils.SetLock(202407051241, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	time.Sleep(10 * time.Second)

	err = docker.StackUP(version)
	if err != nil {
		return "", err
	}

	fmt.Print("Installing reverse proxy. This may take a while.")
	if config.ConnectedToInternet {
		if err := network.InstallNginx(distro); err != nil {
			return "", err
		}
	}

	if err := network.ConfigureNginx(stack, distro); err != nil {
		return "", err
	}

	fmt.Println(" [OK]")

	if utils.GetLock(5, stack.LocksDir) {
		fmt.Print("Installing Administration Tools")
		// Check AirGap
		if config.ConnectedToInternet {
			if err := system.InstallTools(distro); err != nil {
				return "", err
			}
		}

		if err := utils.SetLock(5, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(6, stack.LocksDir) {
		fmt.Print("Initializing UTMStack and AgentManager databases")
		for i := 0; i < 10; i++ {
			if err := services.InitPgUtmstack(cnf); err != nil {
				if i > 8 {
					return "", err
				}
				time.Sleep(10 * time.Second)
			} else {
				break
			}
		}

		if err := utils.SetLock(6, stack.LocksDir); err != nil {
			return "", err
		}

		fmt.Println(" [OK]")
	}

	if utils.GetLock(202311301747, stack.LocksDir) {
		fmt.Print("Initializing User Auditor database")
		for i := 0; i < 10; i++ {
			if err := services.InitPgUserAuditor(cnf); err != nil {
				if i > 8 {
					return "", err
				}
				time.Sleep(10 * time.Second)
			} else {
				break
			}
		}

		if err := utils.SetLock(202311301747, stack.LocksDir); err != nil {
			return "", err
		}

		fmt.Println(" [OK]")
	}

	if utils.GetLock(7, stack.LocksDir) {
		fmt.Print("Initializing OpenSearch. This may take a while.")
		if err := services.InitOpenSearch(); err != nil {
			return "", err
		}

		if err := utils.SetLock(7, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}else if utils.GetLock(20260926001, stack.LocksDir) {
		fmt.Print("Updating OpenSearch.")
		if err := services.UpdateOpenSearch(); err != nil {
			return "", err
		}

		if err := utils.SetLock(20260926001, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(20261001001, stack.LocksDir) {
		fmt.Print("Pinning event/controls OpenSearch mappings.")
		if err := services.UpdateOpenSearch(); err != nil {
			return "", err
		}

		if err := utils.SetLock(20261001001, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(20261204001, stack.LocksDir) {
		fmt.Print("Updating canonical OpenSearch index templates.")
		if err := services.UpdateOpenSearch(); err != nil {
			return "", err
		}

		if err := utils.SetLock(20261204001, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if !updating {
		fmt.Print("Waiting for Backend to be ready. This may take a while.")

		if err := services.Backend(); err != nil {
			return "", err
		}
	}

	fmt.Println(" [OK]")

	if utils.GetLock(8, stack.LocksDir) {
		fmt.Print("Generating Connection Key")
		if err := services.RegenerateKey(cnf.InternalKey); err != nil {
			return "", err
		}

		if err := utils.SetLock(8, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(9, stack.LocksDir) {
		fmt.Print("Generating Base URL")
		if err := services.SetBaseURL(cnf.ServerName); err != nil {
			return "", err
		}

		if err := utils.SetLock(9, stack.LocksDir); err != nil {
			return "", err
		}
		fmt.Println(" [OK]")
	}

	if utils.GetLock(10, stack.LocksDir) {
	// 	fmt.Print("Sending sample logs")
	// 	if err := SendSampleData(); err != nil {
	// 		fmt.Printf("error sending sample data: %v", err)
	// 	}

		if err := utils.SetLock(10, stack.LocksDir); err != nil {
			return "",err
		}
		fmt.Println(" [OK]")
	}

	return cnf.Password, nil
}
