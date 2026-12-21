package collector

import (
	"net"
	"os"
	"strconv"
	"testing"

	"github.com/utmstack/UTMStack/collectors/forwarder/config"
)

// ---- Re-enabling an integration that is already listening on the same port ----
//
// A forwarder that took over an older agent's listeners opens them at boot from
// the carried-over config file, so the stored state can already say "enabled on
// port X" before the console asks for it. Asking for that same state again must
// be a no-op, not a port conflict: the process holding the port is itself.
//
// IsPortBindable is the guard that made this fail — it probes the port with
// net.Listen, which the forwarder's own listener rejects, and reported the
// result as "already in use by another process".

const alreadyListeningCatalog = `{"user_datatypes":{"firewall-barracuda":{"kind":"syslog","udp":"7100","tcp":"7101"}}}`

func writeAlreadyListening(t *testing.T, proto, port string) {
	t.Helper()
	udp, tcp := `{"enabled": false, "value": ""}`, `{"enabled": false, "value": ""}`
	if proto == "udp" {
		udp = `{"enabled": true, "value": "` + port + `"}`
	} else {
		tcp = `{"enabled": true, "value": "` + port + `"}`
	}
	body := `{"integrations":{"firewall-barracuda":{"udp_port":` + udp + `,"tcp_port":` + tcp + `}}}`
	if err := os.WriteFile(config.CollectorFileName, []byte(body), 0644); err != nil {
		t.Fatal(err)
	}
}

// holdPort keeps a listener bound on a free localhost port for the duration of
// the test, and returns that port as a string, so the guard under change has
// something real to collide with.
func holdPort(t *testing.T, proto string) string {
	t.Helper()
	addr := "127.0.0.1:0"
	switch proto {
	case "udp":
		conn, err := net.ListenPacket("udp", addr)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return strconv.Itoa(conn.LocalAddr().(*net.UDPAddr).Port)
	case "tcp":
		l, err := net.Listen("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		return strconv.Itoa(l.Addr().(*net.TCPAddr).Port)
	}
	t.Fatalf("unsupported proto %q", proto)
	return ""
}

// The state the migration leaves behind: already enabled on the port it is
// asking for. This must succeed and leave the stored state untouched.
func TestChangeIntegrationStatusIsNoOpWhenAlreadyListening(t *testing.T) {
	for _, proto := range []string{"udp", "tcp"} {
		t.Run(proto, func(t *testing.T) {
			ensureTestLogger()
			sandboxPointers(t, t.TempDir())
			writeCatalog(t, alreadyListeningCatalog)

			port := holdPort(t, proto)
			writeAlreadyListening(t, proto, port)

			got, err := ChangeIntegrationStatus("firewall-barracuda", proto, true, "")
			if err != nil {
				t.Fatalf("re-enable on the port already listening: %v", err)
			}
			if got != port {
				t.Errorf("returned port = %q, want %q", got, port)
			}
			cnf := readStored(t)
			stored := cnf.Integrations["firewall-barracuda"]
			if proto == "udp" {
				if !stored.UDP.IsListen || stored.UDP.Port != port {
					t.Errorf("stored udp = %+v, want listening on %s", stored.UDP, port)
				}
			} else if !stored.TCP.IsListen || stored.TCP.Port != port {
				t.Errorf("stored tcp = %+v, want listening on %s", stored.TCP, port)
			}
		})
	}
}

// A genuinely occupied port by a different process is still refused: the no-op
// is for the state we are already in, not for any collision.
func TestChangeIntegrationStatusStillRefusesForeignPort(t *testing.T) {
	ensureTestLogger()
	sandboxPointers(t, t.TempDir())
	writeCatalog(t, alreadyListeningCatalog)

	// Stored as disabled on a port another process holds, so the enable is a
	// real change rather than the no-op above.
	busy := holdPort(t, "udp")
	writeAlreadyListening(t, "udp", "")
	body := `{"integrations":{"firewall-barracuda":{"udp_port":{"enabled": false, "value": "` + busy + `"}}}}`
	if err := os.WriteFile(config.CollectorFileName, []byte(body), 0644); err != nil {
		t.Fatal(err)
	}

	if _, err := ChangeIntegrationStatus("firewall-barracuda", "udp", true, ""); err == nil {
		t.Fatal("enable on a port held by another process must fail")
	}
}

// Disabling stays a no-op too, and must not trip the bind check on the way out.
func TestChangeIntegrationStatusDisableDoesNotProbePort(t *testing.T) {
	ensureTestLogger()
	sandboxPointers(t, t.TempDir())
	writeCatalog(t, alreadyListeningCatalog)

	port := holdPort(t, "udp")
	writeAlreadyListening(t, "udp", port)

	if _, err := ChangeIntegrationStatus("firewall-barracuda", "udp", false, ""); err != nil {
		t.Fatalf("disable while listening: %v", err)
	}
	stored := readStored(t).Integrations["firewall-barracuda"].UDP
	if stored.IsListen {
		t.Error("udp still listening after disable")
	}
	if stored.Port != port {
		t.Errorf("stored udp port = %q, want the port kept at %q", stored.Port, port)
	}
}
