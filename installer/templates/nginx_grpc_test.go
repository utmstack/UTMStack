package templates

import (
	"bytes"
	"regexp"
	"strings"
	"testing"
	"text/template"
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

// FrontEnd must proxy to tasks.backend (bypassing Docker Swarm's VIP SNAT so
// backend sees tasks.frontend as RemoteAddr) and forward X-Real-IP from the
// host nginx only when x-shared-key matches (avoiding the Swarm ingress IP
// clobbering X-Forwarded-For and breaking API-key IP whitelists).
func TestFrontEndRealClientIPPropagation(t *testing.T) {
	tmpl, err := template.New("frontend").Parse(FrontEnd)
	if err != nil {
		t.Fatalf("parse FrontEnd template: %v", err)
	}
	var buf bytes.Buffer
	if err := tmpl.Execute(&buf, struct{ SharedKey string }{SharedKey: "TestSharedKey1234567890ABCDEFGH"}); err != nil {
		t.Fatalf("execute FrontEnd template: %v", err)
	}
	rendered := buf.String()

	for _, want := range []string{
		`map $http_x_shared_key $utm_from_host_proxy`,
		`"TestSharedKey1234567890ABCDEFGH" 1;`,
		`map "$utm_from_host_proxy:$http_x_real_ip" $utm_client_ip`,
		`set $utmstack_backend http://tasks.backend:8080;`,
		`proxy_set_header X-Real-IP $utm_client_ip;`,
		`proxy_set_header X-Forwarded-For $utm_client_ip;`,
	} {
		if !strings.Contains(rendered, want) {
			t.Errorf("rendered FrontEnd config missing %q", want)
		}
	}
	if strings.Contains(rendered, "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;") {
		t.Errorf("rendered FrontEnd config must not append Swarm ingress IP via $proxy_add_x_forwarded_for")
	}
}
