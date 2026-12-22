package updater

import (
	"testing"

	"github.com/utmstack/UTMStack/installer/docker"
	"github.com/utmstack/UTMStack/installer/system"
)

func TestParseMemUsage(t *testing.T) {
	s, ok := parseMemUsage("2.387GiB / 12GiB")
	if !ok || s.usedMB != 2444 || s.limitMB != 12288 {
		t.Fatalf("got %+v %v", s, ok)
	}
	s, ok = parseMemUsage("193.5MiB / 256MiB")
	if !ok || s.usedMB != 193 || s.limitMB != 256 {
		t.Fatalf("got %+v %v", s, ok)
	}
	if _, ok := parseMemUsage("garbage"); ok {
		t.Fatal("garbage parsed")
	}
}

func TestServiceOfContainerKeepsTheEventProcessorHalvesApart(t *testing.T) {
	was := docker.Services
	defer func() { docker.Services = was }()

	docker.Services = []system.ServiceConfig{{Name: "event-processor-worker"}, {Name: "event-processor-manager"}, {Name: "nats"}}

	for name, want := range map[string]string{
		"utmstack_event-processor-worker.zom85mworaex33uwhxe7o5wr7.1.mks3ne624vesd22a5l87rl3ox": "event-processor-worker",
		"utmstack_event-processor-manager.1.k3gwju22i9bo7z4i202700hjn":                          "event-processor-manager",
		"utmstack_nats.1.oobwi5lhdutt4mbq5h2e4fgsi":                                             "nats",
		"utmstack_something-else.1.x":                                                           "",
	} {
		if got := serviceOfContainer(name); got != want {
			t.Errorf("%s: got %q, want %q", name, got, want)
		}
	}
}
