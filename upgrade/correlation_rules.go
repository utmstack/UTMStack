package upgrade

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/threatwinds/go-sdk/catcher"
	"gopkg.in/yaml.v3"
	"gorm.io/gorm"
)

// v11CorrelationRule mirrors the utm_correlation_rules columns the converter
// reads. The *_def columns are raw JSON strings; NULL means "empty".
// DataTypes comes from a subquery over the join tables when they exist.
type v11CorrelationRule struct {
	ID                   int64
	RuleName             string
	RuleConfidentiality  int
	RuleIntegrity        int
	RuleAvailability     int
	RuleCategory         string
	RuleTechnique        string
	RuleAdversary        string
	RuleDescription      *string
	RuleReferencesDef    *string
	RuleDefinitionDef    string
	RuleActive           bool
	RuleAfterEventsDef   *string
	RuleGroupByDef       *string
	RuleDeduplicateByDef *string
	DataTypes            string `gorm:"column:data_types"`
}

// v12Rule mirrors the event-engine domain.Rule yaml tags so the converter
// writes exactly what RuleStore reads.
type v12Rule struct {
	DataTypes     []string  `yaml:"dataTypes"`
	Name          string    `yaml:"name"`
	Impact        v12Impact `yaml:"impact"`
	Category      string    `yaml:"category"`
	Technique     string    `yaml:"technique"`
	Adversary     string    `yaml:"adversary"`
	References    []any     `yaml:"references,omitempty"`
	Description   string    `yaml:"description,omitempty"`
	Where         string    `yaml:"where"`
	Correlation   any       `yaml:"correlation,omitempty"`
	GroupBy       []string  `yaml:"groupBy,omitempty"`
	DeduplicateBy []string  `yaml:"deduplicateBy,omitempty"`
	TenantId      string    `yaml:"tenantId,omitempty"`
}

type v12Impact struct {
	Confidentiality int `yaml:"confidentiality"`
	Integrity       int `yaml:"integrity"`
	Availability    int `yaml:"availability"`
}

// tenantsFile mirrors the event-engine domain.TenantsFile. Every field is kept
// so a read-modify-write never drops entries another writer added.
type tenantsFile struct {
	Tenants []tenantEntry `yaml:"tenants"`
}

type tenantEntry struct {
	ID                string   `yaml:"id"`
	Name              string   `yaml:"name"`
	Assets            []any    `yaml:"assets,omitempty"`
	DisabledRules     []string `yaml:"disabledRules,omitempty"`
	DisabledPipelines []string `yaml:"disabledPipelines,omitempty"`
	PipelineOrder     []string `yaml:"pipelineOrder,omitempty"`
}

// event-engine tenants.yaml name is in constants.go as eventEngineTenantName.
var (
	ruleSlugNonAlnum = regexp.MustCompile(`[^a-z0-9]+`)
	// v11 field prefixes utm.* / event.* are log.* in v12; the rest of the
	// CEL string is untouched.
	fieldPrefixRe = regexp.MustCompile(`\b(utm|event)\.`)
)

// maxRuleFilenameBytes matches Linux NAME_MAX so rule YAML files never fail
// with ENAMETOOLONG.
const maxRuleFilenameBytes = 255

// ruleSlug reproduces the event-engine RuleStore slug algorithm.
func ruleSlug(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = ruleSlugNonAlnum.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		s = "rule"
	}
	return s
}

// boundedRuleIdentity returns "<slug>-<tenantID>" bounded so "<identity>.yaml"
// never exceeds maxRuleFilenameBytes. When truncation is required, a short
// deterministic hash of the full name is appended so distinct long names do not
// collide.
func boundedRuleIdentity(name, tenantID string) string {
	s := ruleSlug(name)
	suffix := "-" + tenantID
	maxSlug := maxRuleFilenameBytes - len(".yaml") - len(suffix)
	if len(s) > maxSlug {
		sum := sha256.Sum256([]byte(strings.TrimSpace(name)))
		hash := hex.EncodeToString(sum[:4]) // 8 hex chars
		prefixLen := maxSlug - 1 - len(hash)
		if prefixLen < 1 {
			prefixLen = 1
		}
		prefix := strings.TrimRight(s[:prefixLen], "-")
		if prefix == "" {
			prefix = "rule"
		}
		s = prefix + "-" + hash
	}
	return s + suffix
}

// sanitizeCELStringEscapes doubles invalid backslash escape sequences inside
// non-raw CEL string literals ("..." / '...'), while leaving raw strings
// (r"...", R"...", r'...', R'...') and valid CEL escapes untouched.
// v11 rules often contain regex escapes such as \., \(, \), \D, or \M inside
// double-quoted strings, which cel-go rejects in v12.
func sanitizeCELStringEscapes(expr string) string {
	var b strings.Builder
	b.Grow(len(expr))

	n := len(expr)
	for i := 0; i < n; {
		ch := expr[i]

		// Raw string prefix: r"..." / R"..." / r'...' / R'...' (only when not part of an identifier).
		if (ch == 'r' || ch == 'R') && i+1 < n && (expr[i+1] == '"' || expr[i+1] == '\'') &&
			(i == 0 || !isIdentChar(expr[i-1])) {
			quote := expr[i+1]
			b.WriteByte(ch)
			i++
			if i+2 < n && expr[i+1] == quote && expr[i+2] == quote {
				b.WriteString(expr[i : i+3])
				i += 3
				for i < n {
					if i+2 < n && expr[i] == quote && expr[i+1] == quote && expr[i+2] == quote {
						b.WriteString(expr[i : i+3])
						i += 3
						break
					}
					b.WriteByte(expr[i])
					i++
				}
			} else {
				b.WriteByte(quote)
				i++
				for i < n {
					b.WriteByte(expr[i])
					if expr[i] == quote {
						i++
						break
					}
					i++
				}
			}
			continue
		}

		// Standard string literal ("..." / '...' / """...""" / '''...''').
		if ch == '"' || ch == '\'' {
			quote := ch
			triple := i+2 < n && expr[i+1] == quote && expr[i+2] == quote
			if triple {
				b.WriteString(expr[i : i+3])
				i += 3
			} else {
				b.WriteByte(quote)
				i++
			}
			for i < n {
				if triple {
					if i+2 < n && expr[i] == quote && expr[i+1] == quote && expr[i+2] == quote {
						b.WriteString(expr[i : i+3])
						i += 3
						break
					}
				} else if expr[i] == quote {
					b.WriteByte(quote)
					i++
					break
				}
				if expr[i] == '\\' {
					if i+1 >= n {
						b.WriteString(`\\`)
						i++
						continue
					}
					if adv := validCELEscapeLen(expr, i); adv > 0 {
						b.WriteString(expr[i : i+adv])
						i += adv
						continue
					}
					// Invalid CEL escape: escape the backslash so cel-go accepts it.
					b.WriteString(`\\`)
					b.WriteByte(expr[i+1])
					i += 2
					continue
				}
				b.WriteByte(expr[i])
				i++
			}
			continue
		}

		b.WriteByte(ch)
		i++
	}
	return b.String()
}

func isIdentChar(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

func isOctalDigit(c byte) bool {
	return c >= '0' && c <= '7'
}

// validCELEscapeLen returns the byte length of the valid CEL escape sequence
// starting at expr[i] ('\\'), or 0 if the escape is not valid in CEL.
func validCELEscapeLen(expr string, i int) int {
	n := len(expr)
	if i+1 >= n {
		return 0
	}
	next := expr[i+1]
	switch next {
	case '\\', '"', '\'', '`', '?', 'a', 'b', 'f', 'n', 'r', 't', 'v':
		return 2
	case 'x', 'X':
		if i+3 < n && isHexDigit(expr[i+2]) && isHexDigit(expr[i+3]) {
			return 4
		}
		return 0
	case 'u':
		if i+5 < n && isHexDigit(expr[i+2]) && isHexDigit(expr[i+3]) && isHexDigit(expr[i+4]) && isHexDigit(expr[i+5]) {
			return 6
		}
		return 0
	case 'U':
		if i+9 < n {
			for k := 2; k < 10; k++ {
				if !isHexDigit(expr[i+k]) {
					return 0
				}
			}
			return 10
		}
		return 0
	case '0', '1', '2', '3':
		if i+3 < n && isOctalDigit(expr[i+2]) && isOctalDigit(expr[i+3]) {
			return 4
		}
		return 0
	default:
		return 0
	}
}

// systemRuleIDsByName walks v12 system rule directories and maps normalized rule
// names to their v12 rule identities (filename stem without .yaml).
func systemRuleIDsByName(dirs ...string) map[string]string {
	out := make(map[string]string)
	for _, dir := range dirs {
		if strings.TrimSpace(dir) == "" {
			continue
		}
		if _, err := os.Stat(dir); err != nil {
			continue
		}
		_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || filepath.Ext(path) != ".yaml" {
				return nil
			}
			data, rerr := os.ReadFile(path)
			if rerr != nil {
				return nil
			}
			var meta struct {
				Name string `yaml:"name"`
			}
			if yerr := yaml.Unmarshal(data, &meta); yerr != nil {
				return nil
			}
			key := strings.ToLower(strings.TrimSpace(meta.Name))
			if key == "" {
				return nil
			}
			if _, exists := out[key]; !exists {
				base := filepath.Base(path)
				out[key] = strings.TrimSuffix(base, filepath.Ext(base))
			}
			return nil
		})
	}
	return out
}

func jsonAnySlice(s *string, src string) []any {
	if s == nil || strings.TrimSpace(*s) == "" {
		return nil
	}
	var out []any
	if err := json.Unmarshal([]byte(*s), &out); err != nil {
		catcher.Warn("v11 upgrade: JSON parse failed, field discarded", map[string]any{"field": src, "error": err.Error()})
		return nil
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func jsonStrSlice(s *string, src string) []string {
	if s == nil || strings.TrimSpace(*s) == "" {
		return nil
	}
	var out []string
	if err := json.Unmarshal([]byte(*s), &out); err != nil {
		catcher.Warn("v11 upgrade: JSON parse failed, field discarded", map[string]any{"field": src, "error": err.Error()})
		return nil
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// rewriteCorrelationFields replaces utm./event. prefixes in every `field`
// value of the correlation structure, including nested with[] and or[] lists.
func rewriteCorrelationFields(entries []any) {
	for _, entry := range entries {
		m, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		if f, ok := m["field"].(string); ok {
			m["field"] = fieldPrefixRe.ReplaceAllString(f, "log.")
		}
		if with, ok := m["with"].([]any); ok {
			rewriteCorrelationFields(with)
		}
		if or, ok := m["or"].([]any); ok {
			rewriteCorrelationFields(or)
		}
	}
}

// addDisabledRule appends id to the default tenant's disabledRules in path,
// creating the file when it is missing. Idempotent.
func addDisabledRule(path, id string) error {
	tf := tenantsFile{}
	if data, err := os.ReadFile(path); err == nil {
		if err := yaml.Unmarshal(data, &tf); err != nil {
			return err
		}
	}

	var entry *tenantEntry
	for i := range tf.Tenants {
		if tf.Tenants[i].ID == defaultTenantID.String() {
			entry = &tf.Tenants[i]
			break
		}
	}
	if entry == nil {
		tf.Tenants = append(tf.Tenants, tenantEntry{ID: defaultTenantID.String(), Name: eventEngineTenantName})
		entry = &tf.Tenants[len(tf.Tenants)-1]
	}
	for _, r := range entry.DisabledRules {
		if r == id {
			return nil
		}
	}
	entry.DisabledRules = append(entry.DisabledRules, id)

	data, err := yaml.Marshal(tf)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func convertCorrelationRules(db *gorm.DB, rulesDir, systemRulesDir, engineDir string) error {
	if !tableExists(db, "utm_correlation_rules") {
		logSkipTable("utm_correlation_rules")
		return nil
	}

	query := `SELECT r.id, r.rule_name, r.rule_confidentiality, r.rule_integrity, r.rule_availability,
		r.rule_category, r.rule_technique, r.rule_adversary, r.rule_description, r.rule_references_def,
		r.rule_definition_def, r.rule_active, r.rule_after_events_def, r.rule_group_by_def, r.rule_deduplicate_by_def`
	if tableExists(db, "utm_group_rules_data_type") && tableExists(db, "utm_data_types") {
		query += `, array_to_string((SELECT array_agg(DISTINCT dt.data_type) FROM utm_group_rules_data_type gr
			JOIN utm_data_types dt ON dt.id = gr.data_type_id WHERE gr.rule_id = r.id), ',') AS data_types`
	}
	query += ` FROM utm_correlation_rules r WHERE r.system_owner = false ORDER BY r.id`

	var src []v11CorrelationRule
	if err := db.Raw(query).Scan(&src).Error; err != nil {
		return err
	}

	tenantsPath := filepath.Join(engineDir, "tenants.yaml")
	converted, skipped, disabled := 0, 0, 0
	for _, row := range src {
		where := fieldPrefixRe.ReplaceAllString(row.RuleDefinitionDef, "log.")
		where = sanitizeCELStringEscapes(where)
		rule := v12Rule{
			DataTypes:   splitDataTypes(row.DataTypes),
			Name:        row.RuleName,
			Impact:      v12Impact{Confidentiality: row.RuleConfidentiality, Integrity: row.RuleIntegrity, Availability: row.RuleAvailability},
			Category:    row.RuleCategory,
			Technique:   row.RuleTechnique,
			Adversary:   row.RuleAdversary,
			References:  jsonAnySlice(row.RuleReferencesDef, row.RuleName+".references"),
			Description: strFrom(row.RuleDescription),
			Where:       where,
			TenantId:    defaultTenantID.String(),
		}
		if row.RuleAfterEventsDef != nil && strings.TrimSpace(*row.RuleAfterEventsDef) != "" {
			if corr := jsonAnySlice(row.RuleAfterEventsDef, row.RuleName+".afterEvents"); corr != nil {
				rewriteCorrelationFields(corr)
				rule.Correlation = corr
			}
		}
		if row.RuleGroupByDef != nil {
			rule.GroupBy = rewriteStrings(jsonStrSlice(row.RuleGroupByDef, row.RuleName+".groupBy"))
		}
		if row.RuleDeduplicateByDef != nil {
			rule.DeduplicateBy = rewriteStrings(jsonStrSlice(row.RuleDeduplicateByDef, row.RuleName+".deduplicateBy"))
		}

		identity := boundedRuleIdentity(row.RuleName, defaultTenantID.String())
		target := filepath.Join(rulesDir, "user", defaultTenantID.String(), identity+".yaml")
		if _, err := os.Stat(target); err == nil {
			skipped++
			catcher.Info("v11 upgrade: correlation rule file already exists, skipping", map[string]any{"rule": row.RuleName, "file": target})
		} else {
			data, err := yaml.Marshal(rule)
			if err != nil {
				return err
			}
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			if err := os.WriteFile(target, data, 0o644); err != nil {
				return err
			}
			converted++
		}

		if !row.RuleActive {
			if err := addDisabledRule(tenantsPath, identity); err != nil {
				return err
			}
			disabled++
		}
	}

	// Preserve disabled state of v11 built-in system rules by matching their
	// names against v12 system rule files and recording their identities in
	// tenants.yaml (disabledRules).
	systemDisabled, systemUnmatched := 0, 0
	var disabledSysNames []string
	if err := db.Raw(`SELECT r.rule_name FROM utm_correlation_rules r WHERE r.system_owner = true AND r.rule_active = false ORDER BY r.id`).Scan(&disabledSysNames).Error; err != nil {
		return err
	}
	if len(disabledSysNames) > 0 {
		sysIndex := systemRuleIDsByName(systemRulesDir, filepath.Join(rulesDir, "system"))
		for _, name := range disabledSysNames {
			key := strings.ToLower(strings.TrimSpace(name))
			id, ok := sysIndex[key]
			if !ok {
				systemUnmatched++
				continue
			}
			if err := addDisabledRule(tenantsPath, id); err != nil {
				return err
			}
			systemDisabled++
		}
	}

	catcher.Info("v11 upgrade: correlation rules converted", map[string]any{
		"converted": converted, "skipped": skipped, "disabled": disabled,
		"systemDisabled": systemDisabled, "systemUnmatched": systemUnmatched,
	})
	return nil
}

func rewriteStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	out := make([]string, len(in))
	for i, s := range in {
		out[i] = fieldPrefixRe.ReplaceAllString(s, "log.")
	}
	return out
}

func splitDataTypes(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	if len(parts) == 0 {
		return nil
	}
	return parts
}
