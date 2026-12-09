package domain

import (
	"net/netip"
	"strings"
	"unicode"
)

type StartFlowOptions struct {
	Manual                            bool
	Agent, TriggeredBy, ResponseField string
}

// Only shipped single-purpose playbooks implement the role-specific actions.
func (sf StoredFlow) ResponseField() string {
	if !sf.System {
		return ""
	}
	for _, os := range []string{"linux", "windows", "macos"} {
		switch sf.RelPath {
		case "iocMatch-" + os + "-host-block-ip.yaml":
			return "adversary.ip"
		case os + "-disable-adversary-user.yaml":
			return "adversary.user"
		case os + "-disable-target-user.yaml":
			return "target.user"
		}
	}
	return ""
}

func ValidResponseValue(field, value string) bool {
	if value == "" || strings.TrimSpace(value) != value {
		return false
	}
	switch field {
	case "adversary.ip":
		addr, err := netip.ParseAddr(value)
		return err == nil && addr.Zone() == "" && addr.Unmap().IsGlobalUnicast()
	case "adversary.user", "target.user":
		// These playbooks operate on one literal local account on the chosen endpoint.
		return !strings.HasPrefix(value, "-") && !strings.ContainsAny(value, `/\@*?[]`) &&
			strings.IndexFunc(value, unicode.IsControl) < 0 && !strings.EqualFold(value, "unknown") &&
			!strings.EqualFold(value, "(null)") && !strings.EqualFold(value, "n/a")
	}
	return false
}
