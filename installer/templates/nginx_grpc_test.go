package templates

import (
	"regexp"
	"strings"
	"testing"
)

var locationBlockRe = regexp.MustCompile(`(?s)location\s+[^{]+\{[^}]*\}`)

// Every gRPC location block must disable client_max_body_size (set to 0) so
// long-lived streaming RPCs from agents and forwarders are not severed by the
// server-level 200M HTTP upload cap.
func TestGRPCLocationsDisableMaxBodySize(t *testing.T) {
	configs := map[string]string{
		"FrontEnd":    FrontEnd,
		"ProxyUbuntu": ProxyUbuntu,
		"ProxyRHEL":   ProxyRHEL,
	}

	for name, cfg := range configs {
		t.Run(name, func(t *testing.T) {
			if !strings.Contains(cfg, "client_max_body_size 200M;") {
				t.Fatalf("%s must retain server-level client_max_body_size 200M; for HTTP uploads", name)
			}

			blocks := locationBlockRe.FindAllString(cfg, -1)
			grpcBlocks := 0
			for _, block := range blocks {
				if !strings.Contains(block, "grpc_pass") {
					continue
				}
				grpcBlocks++
				if !strings.Contains(block, "client_max_body_size 0;") {
					t.Errorf("%s gRPC location block missing 'client_max_body_size 0;':\n%s", name, block)
				}
			}
			if grpcBlocks == 0 {
				t.Fatalf("%s had no grpc_pass location blocks", name)
			}
		})
	}
}
