package system

import "testing"

func services() []ServiceConfig {
	return []ServiceConfig{
		{Name: "clickhouse", Priority: 1, MinMemory: 5120, MaxMemory: 60 * 1024},
		{Name: "nats", Priority: 3, MinMemory: 256, MaxMemory: 2 * 1024},
	}
}

func assignedOf(ch, nats int) map[string]*ServiceConfig {
	return map[string]*ServiceConfig{
		"clickhouse": {Name: "clickhouse", AssignedMemory: ch},
		"nats":       {Name: "nats", AssignedMemory: nats},
	}
}

func TestRaiseFloorsOnAKill(t *testing.T) {
	floors, reasons := RaiseFloors(nil, services(), assignedOf(6000, 256), map[string]Observation{
		"nats": {PeakMB: 200, OOMKills: 2},
	})
	if floors["nats"] != 320 {
		t.Fatalf("nats floor = %d, want 320 (a quarter over its 256MB)", floors["nats"])
	}
	if len(reasons) != 1 {
		t.Fatalf("reasons = %v", reasons)
	}
	if _, ok := floors["clickhouse"]; ok {
		t.Error("a service that was not short of memory was touched")
	}
}

func TestRaiseFloorsOnSustainedPressureUsesThePeak(t *testing.T) {
	floors, _ := RaiseFloors(nil, services(), assignedOf(6000, 256), map[string]Observation{
		"nats": {PeakMB: 240, HighSamples: 3},
	})
	if floors["nats"] != 312 {
		t.Fatalf("nats floor = %d, want 312 (peak 240 x 1.3)", floors["nats"])
	}
}

func TestRaiseFloorsIgnoresAShortSpike(t *testing.T) {
	floors, reasons := RaiseFloors(nil, services(), assignedOf(6000, 256), map[string]Observation{
		"nats": {PeakMB: 255, HighSamples: 2},
	})
	if len(reasons) != 0 || len(floors) != 0 {
		t.Fatalf("a two-sample spike changed floors: %v %v", floors, reasons)
	}
}

func TestRaiseFloorsRespectsTheMaximum(t *testing.T) {
	floors, _ := RaiseFloors(nil, services(), assignedOf(6000, 2000), map[string]Observation{
		"nats": {PeakMB: 2040, OOMKills: 1},
	})
	if floors["nats"] != 2048 {
		t.Fatalf("nats floor = %d, want the 2048MB maximum", floors["nats"])
	}
}

func TestRaiseFloorsDoesNothingWhenTheFloorIsAlreadyThere(t *testing.T) {
	floors, reasons := RaiseFloors(map[string]int{"nats": 400}, services(), assignedOf(6000, 400), map[string]Observation{
		"nats": {PeakMB: 300, HighSamples: 5},
	})
	if len(reasons) != 0 || floors["nats"] != 400 {
		t.Fatalf("floors=%v reasons=%v", floors, reasons)
	}
}

func TestApplyFloorsOnlyRaises(t *testing.T) {
	out := ApplyFloors(services(), map[string]int{"nats": 400, "clickhouse": 100})
	if out[1].MinMemory != 400 || out[0].MinMemory != 5120 {
		t.Fatalf("got %+v", out)
	}
}

func TestHostMemoryChanged(t *testing.T) {
	a := assignedOf(10000, 2000)
	if HostMemoryChanged(a, 13000) {
		t.Error("the same machine was reported as resized")
	}
	if !HostMemoryChanged(a, 20000) {
		t.Error("a machine that grew was not noticed")
	}
	if !HostMemoryChanged(a, 8000) {
		t.Error("a machine that shrank was not noticed")
	}
}
