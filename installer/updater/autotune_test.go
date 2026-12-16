package updater

import "testing"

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
