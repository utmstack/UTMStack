package serv

import "testing"

func TestGetConfigServEnablesRunAtLoadAndKeepAlive(t *testing.T) {
	cfg := GetConfigServ()
	if got, _ := cfg.Option["RunAtLoad"].(bool); !got {
		t.Fatalf("Option[RunAtLoad] = %v, want true", cfg.Option["RunAtLoad"])
	}
	if got, _ := cfg.Option["KeepAlive"].(bool); !got {
		t.Fatalf("Option[KeepAlive] = %v, want true", cfg.Option["KeepAlive"])
	}
}
