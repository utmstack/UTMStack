package domain

import (
	"net/netip"
	"regexp"
	"strings"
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

// The two local-account playbooks interpolate one quoted argument. Limit it to
// portable account characters, including ASCII apostrophes escaped by both shells.
var localAccount = regexp.MustCompile(`^[\p{L}\p{N}_.][\p{L}\p{M}\p{N}_ .'$-]*$`)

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
		return localAccount.MatchString(value) && strings.Trim(value, ".") != "" && !strings.EqualFold(value, "unknown")
	}
	return false
}
