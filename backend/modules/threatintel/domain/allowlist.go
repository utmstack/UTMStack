package domain

import (
	"net"
	"regexp"
	"strconv"
	"strings"
)

var (
	ipv4Pattern  = regexp.MustCompile(`^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$`)
	ipv6Pattern  = regexp.MustCompile(`^[0-9a-fA-F:.]+$`)
	domainLabel  = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
	numericLabel = regexp.MustCompile(`^\d+$`)
)

type ValidationError struct{ Message string }

func (e *ValidationError) Error() string { return e.Message }

func invalid(message string) error { return &ValidationError{Message: message} }

func tokenize(raw string) []string {
	var out []string
	for _, token := range strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r'
	}) {
		token = strings.TrimSpace(token)
		if token != "" {
			out = append(out, token)
		}
	}
	return out
}

func ValidateAndNormalize(rawValue string) (string, error) {
	var (
		normalized []string
		seen       = map[string]struct{}{}
	)

	for _, token := range tokenize(rawValue) {
		canonical, err := ValidateEntry(token)
		if err != nil {
			return "", err
		}
		key := strings.ToLower(canonical)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		normalized = append(normalized, canonical)
	}

	return strings.Join(normalized, ","), nil
}

func ValidateEntry(raw string) (string, error) {
	entry := strings.TrimSpace(raw)
	if entry == "" {
		return "", invalid("allowlist entry must not be blank")
	}

	if strings.Contains(entry, "/") {
		return validateCidr(entry)
	}
	if ipv4Pattern.MatchString(entry) {
		return entry, nil
	}
	if strings.Contains(entry, ":") {
		return canonicalIPv6(entry)
	}
	return canonicalDomain(entry)
}

func validateCidr(cidr string) (string, error) {
	slash := strings.Index(cidr, "/")
	if slash <= 0 || slash != strings.LastIndex(cidr, "/") || slash == len(cidr)-1 {
		return "", invalid("invalid CIDR entry: '" + cidr + "'")
	}
	ipPart := cidr[:slash]
	prefix, err := strconv.Atoi(cidr[slash+1:])
	if err != nil {
		return "", invalid("invalid CIDR prefix: '" + cidr + "'")
	}

	if ipv4Pattern.MatchString(ipPart) {
		if prefix < 0 || prefix > 32 {
			return "", invalid("IPv4 CIDR prefix must be between 0 and 32: '" + cidr + "'")
		}
		return ipPart + "/" + strconv.Itoa(prefix), nil
	}
	if strings.Contains(ipPart, ":") {
		normalized, err := canonicalIPv6(ipPart)
		if err != nil {
			return "", err
		}
		if prefix < 0 || prefix > 128 {
			return "", invalid("IPv6 CIDR prefix must be between 0 and 128: '" + cidr + "'")
		}
		return normalized + "/" + strconv.Itoa(prefix), nil
	}
	return "", invalid("invalid CIDR IP address: '" + cidr + "'")
}

func canonicalIPv6(value string) (string, error) {
	if !ipv6Pattern.MatchString(value) {
		return "", invalid("invalid IPv6 address: '" + value + "'")
	}
	ip := net.ParseIP(value)
	if ip == nil || ip.To4() != nil {
		return "", invalid("invalid IPv6 address: '" + value + "'")
	}
	return ip.String(), nil
}

func canonicalDomain(raw string) (string, error) {
	d := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(raw), "."))
	wildcard := strings.HasPrefix(d, "*.")
	host := strings.TrimPrefix(d, "*.")
	if host == "" || len(host) > 253 {
		return "", invalid("invalid domain/hostname entry: '" + raw + "'")
	}
	if wildcard && !strings.Contains(host, ".") {
		return "", invalid("wildcard domain must contain a dot (e.g. *.example.com): '" + raw + "'")
	}
	labels := strings.Split(host, ".")
	allNumeric := true
	for _, label := range labels {
		if !domainLabel.MatchString(label) {
			return "", invalid("invalid domain/hostname entry: '" + raw + "'")
		}
		if !numericLabel.MatchString(label) {
			allNumeric = false
		}
	}
	if allNumeric {
		return "", invalid("invalid IP or domain entry: '" + raw + "'")
	}
	if wildcard {
		return "*." + host, nil
	}
	return host, nil
}
