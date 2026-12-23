package docker

import (
	"strconv"
	"strings"
	"testing"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/system"
	"github.com/utmstack/UTMStack/installer/utils"
)

// 16 GB is the smallest host the README supports; the cases are what the VM reports, a little under its nominal size.
const sixteenGB = 15996

func TestDefaultServicesFitASixteenGBHost(t *testing.T) {
	services := defaultServices(false)

	got, err := system.BalanceMemory(services, sixteenGB)
	if err != nil {
		t.Fatalf("the floors do not fit in a 16 GB host: %v", err)
	}

	sum := 0

	for _, s := range services {
		a := got[s.Name].AssignedMemory
		if a < s.MinMemory || (s.MaxMemory != 0 && a > s.MaxMemory) {
			t.Errorf("%s is assigned %d MB, outside %d..%d", s.Name, a, s.MinMemory, s.MaxMemory)
		}

		sum += a
	}

	if want := sixteenGB - system.SYSTEM_RESERVED_MEMORY; sum != want {
		t.Errorf("the services add up to %d MB, the host has %d to give", sum, want)
	}
}

func TestDefaultServicesWithOpenSearchFitASixteenGBHost(t *testing.T) {
	services := defaultServices(true)

	got, err := system.BalanceMemory(services, sixteenGB)
	if err != nil {
		t.Fatalf("dual-engine v11->v12 upgrade floors do not fit in a 16 GB host: %v", err)
	}

	sum := 0
	for _, s := range services {
		a := got[s.Name].AssignedMemory
		if a < s.MinMemory || (s.MaxMemory != 0 && a > s.MaxMemory) {
			t.Errorf("%s is assigned %d MB, outside %d..%d", s.Name, a, s.MinMemory, s.MaxMemory)
		}
		sum += a
	}

	if want := sixteenGB - system.SYSTEM_RESERVED_MEMORY; sum != want {
		t.Errorf("the services add up to %d MB, the host has %d to give", sum, want)
	}
	if got["opensearch"].AssignedMemory < 2048 {
		t.Errorf("opensearch assigned %d MB, want at least 2048 MB (1024 MB JVM heap)", got["opensearch"].AssignedMemory)
	}
	if got["clickhouse"].AssignedMemory < 3072 {
		t.Errorf("clickhouse assigned %d MB, want at least 3072 MB", got["clickhouse"].AssignedMemory)
	}
}

func TestSecondaryOpenSearchIsCappedOnLargeHosts(t *testing.T) {
	got, err := system.BalanceMemory(defaultServices(true), 64*1024)
	if err != nil {
		t.Fatalf("64 GB dual-engine balance failed: %v", err)
	}
	if got["opensearch"].AssignedMemory > 8*1024 {
		t.Errorf("read-only secondary opensearch assigned %d MB on 64 GB host, want <= 8192 MB", got["opensearch"].AssignedMemory)
	}
	if got["clickhouse"].AssignedMemory <= got["opensearch"].AssignedMemory {
		t.Errorf("primary clickhouse (%d MB) should receive more RAM than secondary opensearch (%d MB)",
			got["clickhouse"].AssignedMemory, got["opensearch"].AssignedMemory)
	}
}

func TestEventProcessorIsTwoServicesWithTheirOwnFloors(t *testing.T) {
	have := map[string]system.ServiceConfig{}
	for _, s := range defaultServices(false) {
		have[s.Name] = s
	}

	if _, one := have["event-processor"]; one {
		t.Fatal("event-processor is one service again: its limit would be applied to both containers and counted once")
	}

	for _, name := range []string{"event-processor-worker", "event-processor-manager"} {
		if have[name].MinMemory == 0 {
			t.Errorf("%s has no memory floor", name)
		}
	}
}

// What the services are given is what their containers are limited to, summed over every container: a container
// with a limit the balance did not count made the host's limits add up to 126% of its memory.
func TestComposeLimitsAddUpToWhatWasBalanced(t *testing.T) {
	got, err := system.BalanceMemory(defaultServices(false), sixteenGB)
	if err != nil {
		t.Fatal(err)
	}

	c := composeWith(t, got)

	limits, sum := map[string]int{}, 0

	for name, svc := range c.Services {
		if svc.Deploy == nil || svc.Deploy.Resources == nil || svc.Deploy.Resources.Limits == nil || svc.Deploy.Resources.Limits.Memory == nil {
			continue
		}

		mb, err := strconv.Atoi(strings.TrimSuffix(*svc.Deploy.Resources.Limits.Memory, "M"))
		if err != nil {
			t.Fatalf("%s: limit %q is not a number of MB", name, *svc.Deploy.Resources.Limits.Memory)
		}

		limits[name] = mb
		sum += mb
	}

	if sum != sixteenGB-system.SYSTEM_RESERVED_MEMORY {
		t.Errorf("the containers' limits add up to %d MB, but %d MB were balanced: %v", sum, sixteenGB-system.SYSTEM_RESERVED_MEMORY, limits)
	}

	for _, name := range []string{"event-processor-worker", "event-processor-manager"} {
		if limits[name] != got[name].AssignedMemory {
			t.Errorf("%s is limited to %d MB, it was assigned %d", name, limits[name], got[name].AssignedMemory)
		}
	}
}

func TestFrontendIsNotGivenLessThanNginxNeeds(t *testing.T) {
	for _, s := range defaultServices(false) {
		if s.Name == "frontend" && s.MinMemory < 256 {
			t.Fatalf("the frontend floor is %d MB: nginx was killed in a loop at 80 MB on instances with traffic", s.MinMemory)
		}
	}
}

func TestAnAllocationFromBeforeTheSplitKeepsItsValues(t *testing.T) {
	was := Services
	defer func() { Services = was }()

	Services = defaultServices(false)

	rsrcs := map[string]*system.ServiceConfig{
		"event-processor": {Name: "event-processor", AssignedMemory: 3144},
		"clickhouse":      {Name: "clickhouse", AssignedMemory: 8192},
	}

	if !migrateLegacyEventProcessor(rsrcs) {
		t.Fatal("the old entry was not migrated")
	}

	if _, still := rsrcs["event-processor"]; still {
		t.Error("the old entry is still there")
	}

	for _, name := range []string{"event-processor-worker", "event-processor-manager"} {
		if got := rsrcs[name]; got == nil || got.AssignedMemory != 3144 {
			t.Errorf("%s: %+v, want the 3144 MB both containers ran with", name, got)
		}
	}

	if rsrcs["clickhouse"].AssignedMemory != 8192 {
		t.Error("another service's value was touched")
	}

	if migrateLegacyEventProcessor(rsrcs) {
		t.Error("an allocation that is already migrated was migrated again")
	}
}

func TestMigrationRespectsTheNewFloorsAndCeilings(t *testing.T) {
	was := Services
	defer func() { Services = was }()

	Services = defaultServices(false)

	for _, tc := range []struct{ legacy, worker, manager int }{
		{1500, 3072, 2048},
		{20000, 20000, 8192},
	} {
		rsrcs := map[string]*system.ServiceConfig{"event-processor": {AssignedMemory: tc.legacy}}
		migrateLegacyEventProcessor(rsrcs)

		if rsrcs["event-processor-worker"].AssignedMemory != tc.worker || rsrcs["event-processor-manager"].AssignedMemory != tc.manager {
			t.Errorf("from %d: worker %d, manager %d; want %d and %d", tc.legacy, rsrcs["event-processor-worker"].AssignedMemory, rsrcs["event-processor-manager"].AssignedMemory, tc.worker, tc.manager)
		}
	}
}

func TestLoadingAnOldAllocationFileMigratesItInPlace(t *testing.T) {
	was, wasPath := Services, config.MemoryAllocationPath
	defer func() { Services, config.MemoryAllocationPath = was, wasPath }()

	Services = defaultServices(false)
	config.MemoryAllocationPath = t.TempDir() + "/memory-allocation.json"

	old := map[string]*system.ServiceConfig{}
	for _, s := range Services {
		if !strings.HasPrefix(s.Name, "event-processor") {
			old[s.Name] = &system.ServiceConfig{Name: s.Name, AssignedMemory: s.MinMemory + 10}
		}
	}

	old["event-processor"] = &system.ServiceConfig{Name: "event-processor", AssignedMemory: 3144}
	old["clickhouse"].AssignedMemory = 8192

	if err := utils.WriteJSON(config.MemoryAllocationPath, old); err != nil {
		t.Fatal(err)
	}

	got, ok := loadPersistedMemoryAllocation()
	if !ok {
		t.Fatal("an allocation written before the split was discarded and would be balanced again")
	}

	if got["clickhouse"].AssignedMemory != 8192 || got["event-processor-worker"].AssignedMemory != 3144 {
		t.Errorf("the administrator's values were lost: clickhouse %d, worker %d", got["clickhouse"].AssignedMemory, got["event-processor-worker"].AssignedMemory)
	}

	var saved map[string]*system.ServiceConfig
	if err := utils.ReadJson(config.MemoryAllocationPath, &saved); err != nil || saved["event-processor-manager"] == nil || saved["event-processor"] != nil {
		t.Errorf("the file was not rewritten in the new shape: %v %v", err, saved)
	}
}
