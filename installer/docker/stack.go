package docker

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	sigar "github.com/cloudfoundry/gosigar"
	"github.com/shirou/gopsutil/v3/cpu"
	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/system"
	"github.com/utmstack/UTMStack/installer/utils"
)

type StackConfig struct {
	FrontEndNginx         string
	ServiceResources      map[string]*system.ServiceConfig
	Threads               int
	ClickHouseData        string
	ClickHouseSchema      string
	ClickHouseConf        string
	ClickHouseConfigD     string
	ClickHouseCold        string
	NATSData              string
	ValkeyData            string
	ESData                string
	ESBackups             string
	OpenSearchEnabled     bool
	OpenSearchServiceName string
	Cert                  string
	EventsEngineWorkdir   string
	LocksDir              string
	ShmFolder             string
}

var (
	stackConfig     *StackConfig
	stackConfigOnce sync.Once
	Services        = []system.ServiceConfig{}
)

func GetStackConfig() *StackConfig {
	stackConfigOnce.Do(func() {
		cnf := config.GetConfig()

		cores, err := cpu.Counts(false)
		if err != nil {
			fmt.Printf("error getting cpu cores: %v\n", err)
			os.Exit(1)
		}

		mem := sigar.Mem{}
		err = mem.Get()
		if err != nil {
			fmt.Printf("error getting memory: %v\n", err)
			os.Exit(1)
		}

		stackConfig = &StackConfig{}
		stackConfig.Threads = cores
		stackConfig.Cert = utils.MakeDir(0777, cnf.DataDir, "cert")
		stackConfig.FrontEndNginx = utils.MakeDir(0777, cnf.DataDir, "front-end", "nginx")
		stackConfig.EventsEngineWorkdir = utils.MakeDir(0777, cnf.DataDir, "events-engine-workdir")
		stackConfig.ClickHouseData = utils.MakeDir(0777, cnf.DataDir, "clickhouse", "data")
		// The server runs whatever is here on first boot, which is how the
		// tables come to exist without anything else having to create them.
		stackConfig.ClickHouseSchema = utils.MakeDir(0777, cnf.DataDir, "clickhouse", "init")
		stackConfig.ClickHouseConf = utils.MakeDir(0777, cnf.DataDir, "clickhouse", "conf")
		// Server configuration the backend writes and ClickHouse reads: today
		// the cold-storage declaration, which is why both mount it.
		stackConfig.ClickHouseConfigD = utils.MakeDir(0777, cnf.DataDir, "clickhouse", "config.d")
		// Backs a local cold disk: a plain folder, or an NFS share the operator
		// mounts over it on the host.
		stackConfig.ClickHouseCold = utils.MakeDir(0777, cnf.DataDir, "clickhouse", "cold")
		stackConfig.NATSData = utils.MakeDir(0777, cnf.DataDir, "nats")
		stackConfig.ValkeyData = utils.MakeDir(0777, cnf.DataDir, "valkey")
		// Detect a legacy opensearch container/service and keep it alive on
		// update. Detection runs before StackUP prunes anything.
		if info, err := DetectOpenSearchInfo(); err == nil && info != nil {
			updated := false
			if cnf.OpenSearchPassword == "" && info.Password != "" {
				cnf.OpenSearchPassword = info.Password
				updated = true
			}
			if cnf.OpenSearchServiceName == "" && info.ServiceName != "" {
				cnf.OpenSearchServiceName = info.ServiceName
				updated = true
			}
			if updated {
				if err := cnf.Set(); err != nil {
					fmt.Printf("warning: could not persist opensearch detection: %v\n", err)
				}
			}
		}
		// Opensearch exists when we detected a running container or the config
		// already carries it; then its data dirs live on the host.
		if cnf.OpenSearchPassword != "" || cnf.OpenSearchServiceName != "" {
			stackConfig.OpenSearchEnabled = true
			stackConfig.OpenSearchServiceName = cnf.OpenSearchServiceName
			if stackConfig.OpenSearchServiceName == "" {
				stackConfig.OpenSearchServiceName = "node1"
			}
			stackConfig.ESData = utils.MakeDir(0777, cnf.DataDir, "opensearch", "data")
			stackConfig.ESBackups = utils.MakeDir(0777, cnf.DataDir, "opensearch", "backups")
		}
		stackConfig.LocksDir = utils.MakeDir(0777, cnf.DataDir, "locks")
		stackConfig.ShmFolder = utils.MakeDir(0777, cnf.DataDir, "tmpfs")

		Services = defaultServices(stackConfig.OpenSearchEnabled)

		if rsrcs, ok := loadPersistedMemoryAllocation(); ok {
			stackConfig.ServiceResources = rsrcs
			return
		}

		rsrcs, err := balanceMemoryNow()
		if err != nil {
			fmt.Printf("error balancing memory: %v\n", err)
			os.Exit(1)
		}
		stackConfig.ServiceResources = rsrcs
	})

	return stackConfig
}

// defaultServices is every service that gets a memory limit, with what each one needs at least and the most it can
// use. The balancer shares the host's memory among these, so a container that has a limit and is not here is memory
// the balance did not count: the event processor runs as two containers, which is why it is two services.
func defaultServices(openSearch bool) []system.ServiceConfig {
	clickHouseMin := 5120
	if openSearch {
		// During the 90-day v11->v12 transition, ClickHouse and read-only
		// secondary OpenSearch share the 5 GiB storage floor (3 GiB + 2 GiB) so
		// 16 GB v11 hosts (the README minimum) can upgrade without failing the
		// memory balance. ClickHouse retains Priority 1 and scales up on larger
		// hosts while secondary OpenSearch caps at 8 GiB.
		clickHouseMin = 3072
	}

	services := []system.ServiceConfig{
		// The two halves of the event processor add up to 5 GiB, what the one entry asked for before it was
		// split. The manager holds the rules and the playground (about 1.3 GiB with 750 rules loaded) and the
		// worker holds the pipeline.
		{Name: "event-processor-worker", Priority: 1, MinMemory: 3072, MaxMemory: 60 * 1024},
		{Name: "event-processor-manager", Priority: 2, MinMemory: 2048, MaxMemory: 8 * 1024},
		{Name: "clickhouse", Priority: 1, MinMemory: clickHouseMin, MaxMemory: 60 * 1024},
		{Name: "log-input", Priority: 2, MinMemory: 256, MaxMemory: 1024},
		// 1 GiB, not 256 MB: after a restart NATS rebuilds the index of every stream from the files on
		// disk, and a day's backlog of INGEST_LOGS (tens of GB) did not fit in 264 MB. It was killed at
		// about 268 MB each time, restarted and began the rebuild again, which ended only when the limit
		// was raised by hand.
		{Name: "nats", Priority: 3, MinMemory: 1024, MaxMemory: 2 * 1024},
		{Name: "valkey", Priority: 3, MinMemory: 128, MaxMemory: 1024},
		{Name: "backend", Priority: 3, MinMemory: 700, MaxMemory: 2 * 1024},
		{Name: "postgres", Priority: 2, MinMemory: 500, MaxMemory: 2 * 1024},
		{Name: "agentmanager", Priority: 3, MinMemory: 200, MaxMemory: 1024},
		// nginx: at 80 MB it was killed again and again on instances that carry agent and ingest traffic.
		{Name: "frontend", Priority: 3, MinMemory: 256, MaxMemory: 1024},
		{Name: "soc-ai", Priority: 3, MinMemory: 256, MaxMemory: 1024},
	}

	// A puller with nothing configured sits at 6 to 9 MB. 64 MB is the least it is given, and the balancer adds
	// its share of what is left on top; the auto-tuner raises the floor of one that is killed.
	for _, name := range Integrations {
		services = append(services, system.ServiceConfig{Name: integrationServiceName(name), Priority: 3, MinMemory: 64, MaxMemory: 1024})
	}

	if openSearch {
		// Secondary OpenSearch is read-only historical storage during the
		// transition window; 2 GiB (1 GiB JVM heap) is sufficient as a floor
		// and capping at 8 GiB prevents it from starving live ClickHouse and
		// event-processor-worker on larger hosts.
		services = append(services, system.ServiceConfig{Name: "opensearch", Priority: 2, MinMemory: 2048, MaxMemory: 8 * 1024})
	}

	return services
}

func totalSystemMemoryMB() (int, error) {
	mem := sigar.Mem{}
	if err := mem.Get(); err != nil {
		return 0, err
	}
	return int(mem.Total / 1024 / 1024), nil
}

func balanceMemoryNow() (map[string]*system.ServiceConfig, error) {
	total, err := totalSystemMemoryMB()
	if err != nil {
		return nil, fmt.Errorf("error getting memory: %v", err)
	}
	rsrcs, err := system.BalanceMemory(system.ApplyFloors(Services, loadMemoryFloors()), total)
	if err != nil {
		return nil, fmt.Errorf("error balancing memory: %v", err)
	}

	if err := utils.WriteJSON(config.MemoryAllocationPath, rsrcs); err != nil {
		fmt.Printf("warning: could not persist memory allocation: %v\n", err)
	}

	return rsrcs, nil
}

// loadMemoryFloors reads the floors the auto-tuner raised: services that ran out of memory and are
// given more than their built-in minimum whenever memory is balanced.
func loadMemoryFloors() map[string]int {
	floors := map[string]int{}
	if utils.CheckIfPathExist(config.MemoryFloorsPath) {
		if err := utils.ReadJson(config.MemoryFloorsPath, &floors); err != nil {
			fmt.Printf("warning: could not read memory floors, ignoring them: %v\n", err)
			return map[string]int{}
		}
	}
	return floors
}

// Retune raises the memory of the services that were seen short of it and balances again, or follows a
// host whose memory was resized. It writes the new allocation and returns why, and does not redeploy:
// the caller does, when changed is true.
func Retune(obs map[string]system.Observation) (changed bool, reasons []string, err error) {
	stack := GetStackConfig()

	total, err := totalSystemMemoryMB()
	if err != nil {
		return false, nil, err
	}

	current, ok := loadPersistedMemoryAllocation()
	if !ok {
		return false, nil, fmt.Errorf("no usable memory allocation at %s", config.MemoryAllocationPath)
	}

	oldFloors := loadMemoryFloors()
	floors, floorReasons := system.RaiseFloors(oldFloors, Services, current, obs)
	reasons = floorReasons
	if system.HostMemoryChanged(current, total) {
		reasons = append(reasons, fmt.Sprintf("host memory is now %dMB and the allocation was balanced for another size", total))
	}
	if len(reasons) == 0 {
		return false, nil, nil
	}

	if len(floorReasons) > 0 {
		if err := utils.WriteJSON(config.MemoryFloorsPath, floors); err != nil {
			return false, nil, fmt.Errorf("saving memory floors: %v", err)
		}
	}

	rsrcs, err := balanceMemoryNow()
	if err != nil {
		// The floors do not fit in this machine. Keeping them would make every later balance fail.
		if len(floorReasons) > 0 {
			_ = utils.WriteJSON(config.MemoryFloorsPath, oldFloors)
		}
		return false, reasons, err
	}
	stack.ServiceResources = rsrcs

	return true, reasons, nil
}

// migrateLegacyEventProcessor turns the single "event-processor" entry of an allocation written before the worker and
// the manager were separate services into one entry for each. That entry was the limit of both containers, so each
// keeps exactly that value, within its own floor and ceiling: an administrator's hand-edited allocation survives the
// update instead of being thrown away and balanced again. It reports whether it changed anything.
func migrateLegacyEventProcessor(rsrcs map[string]*system.ServiceConfig) bool {
	legacy := rsrcs["event-processor"]
	if legacy == nil {
		return false
	}

	changed := false

	for _, svc := range Services {
		if (svc.Name != "event-processor-worker" && svc.Name != "event-processor-manager") || rsrcs[svc.Name] != nil {
			continue
		}

		mem := max(legacy.AssignedMemory, svc.MinMemory)
		if svc.MaxMemory != 0 {
			mem = min(mem, svc.MaxMemory)
		}

		rsrcs[svc.Name] = &system.ServiceConfig{Name: svc.Name, Priority: svc.Priority, AssignedMemory: mem, MinMemory: svc.MinMemory, MaxMemory: svc.MaxMemory}
		changed = true
	}

	if changed {
		delete(rsrcs, "event-processor")
	}

	return changed
}

func loadPersistedMemoryAllocation() (map[string]*system.ServiceConfig, bool) {
	if !utils.CheckIfPathExist(config.MemoryAllocationPath) {
		return nil, false
	}

	var rsrcs map[string]*system.ServiceConfig
	if err := utils.ReadJson(config.MemoryAllocationPath, &rsrcs); err != nil {
		fmt.Printf("warning: could not read persisted memory allocation, recalculating: %v\n", err)
		return nil, false
	}

	if migrateLegacyEventProcessor(rsrcs) {
		if err := utils.WriteJSON(config.MemoryAllocationPath, rsrcs); err != nil {
			fmt.Printf("warning: could not save the migrated memory allocation: %v\n", err)
		}
	}

	for _, svc := range Services {
		if rsrcs[svc.Name] == nil {
			fmt.Printf("warning: persisted memory allocation is missing %q (service list changed since it was written), recalculating\n", svc.Name)
			return nil, false
		}
	}

	return rsrcs, true
}

// ApplyMemory loads and validates the persisted allocation, then applies it to this
// stack config. It never rewrites the file, so admin edits survive this call
// and the next update.
func (s *StackConfig) ApplyMemory() (map[string]*system.ServiceConfig, error) {
	total, err := totalSystemMemoryMB()
	if err != nil {
		return nil, fmt.Errorf("error getting memory: %v", err)
	}

	rsrcs, ok := loadPersistedMemoryAllocation()
	if !ok {
		return nil, fmt.Errorf("no usable memory allocation at %s; fix the file or run --recalculate-memory to regenerate", config.MemoryAllocationPath)
	}

	if err := system.ValidateMemoryAllocation(rsrcs, Services, total); err != nil {
		return nil, err
	}

	for _, svc := range Services {
		s.ServiceResources[svc.Name] = rsrcs[svc.Name]
	}

	return rsrcs, nil
}

func RecalculateMemory() error {
	stack := GetStackConfig() // ensures Services and directories are set up

	rsrcs, err := balanceMemoryNow()
	if err != nil {
		return err
	}

	stack.ServiceResources = rsrcs
	return nil
}

func StackUP(tag string) error {
	var compose = new(Compose)
	err := compose.Populate(config.GetConfig(), GetStackConfig())
	if err != nil {
		return err
	}

	d, err := compose.Encode()
	if err != nil {
		return err
	}

	err = os.WriteFile(filepath.Join(utils.GetMyPath(), "compose.yml"), d, 0644)
	if err != nil {
		return err
	}

	if config.ConnectedToInternet {
		fmt.Println("  Downloading images:")
		for _, service := range compose.Services {
			image := strings.ReplaceAll(*service.Image, "${UTMSTACK_TAG}", tag)
			fmt.Printf("    Downloading %s...", image)
			if err := utils.RunCmd("docker", "pull", image); err != nil {
				return err
			}
			fmt.Println(" [OK]")
		}
	} else {
		fmt.Println("  Loading images from local folder:")

		files, err := filepath.Glob(filepath.Join(config.ImagesPath, "*.tar"))
		if err != nil {
			return fmt.Errorf("failed to list tar files: %w", err)
		}

		if len(files) == 0 {
			return fmt.Errorf("no .tar files found in %s", config.ImagesPath)
		}

		for _, tarPath := range files {
			fileName := filepath.Base(tarPath)
			fmt.Printf("    Importing %s...", fileName)

			if err := utils.RunCmd("docker", "load", "-i", tarPath); err != nil {
				return fmt.Errorf("failed to load image from %s: %w", tarPath, err)
			}
			fmt.Println(" [OK]")
		}

	}

	env := []string{"UTMSTACK_TAG=" + tag}
	if err := utils.RunEnvCmd(env, "docker", "stack", "deploy", "--prune", "-c", filepath.Join(utils.GetMyPath(), "compose.yml"), "utmstack"); err != nil {
		return err
	}

	return nil
}

// Integrations are the pullers, one container each, built from integrations/<name>.
var Integrations = []string{
	"aws",
	"azure",
	"bitdefender",
	"crowdstrike",
	"gcp",
	"o365",
	"o365_graph",
	"sophos",
}

func integrationServiceName(name string) string { return "integration-" + name }
