/* Operators for a rule condition row. Mirrors backend FilterOperator
   (pkg/common_models/filter_type.go). `needs` controls the value editor:
   - none: no value (EXIST / DOES_NOT_EXIST)
   - one:  single text input
   - list: comma-separated values for the *_ONE_OF / IS_BETWEEN ranges
*/
export type OperatorNeeds = 'none' | 'one' | 'list'

export interface TaggingOperator {
  id: string
  label: string
  needs: OperatorNeeds
}

export const RULE_OPERATORS: TaggingOperator[] = [
  { id: 'IS', label: 'is', needs: 'one' },
  { id: 'IS_NOT', label: 'is not', needs: 'one' },
  { id: 'CONTAIN', label: 'contains', needs: 'one' },
  { id: 'DOES_NOT_CONTAIN', label: 'does not contain', needs: 'one' },
  { id: 'START_WITH', label: 'starts with', needs: 'one' },
  { id: 'NOT_START_WITH', label: 'does not start with', needs: 'one' },
  { id: 'ENDS_WITH', label: 'ends with', needs: 'one' },
  { id: 'NOT_ENDS_WITH', label: 'does not end with', needs: 'one' },
  { id: 'IS_ONE_OF', label: 'is one of', needs: 'list' },
  { id: 'IS_NOT_ONE_OF', label: 'is not one of', needs: 'list' },
  { id: 'CONTAIN_ONE_OF', label: 'contains one of', needs: 'list' },
  { id: 'DOES_NOT_CONTAIN_ONE_OF', label: 'does not contain one of', needs: 'list' },
  { id: 'IS_BETWEEN', label: 'is between', needs: 'list' },
  { id: 'IS_NOT_BETWEEN', label: 'is not between', needs: 'list' },
  { id: 'EXIST', label: 'exists', needs: 'none' },
  { id: 'DOES_NOT_EXIST', label: 'does not exist', needs: 'none' },
]

export function operatorById(id: string): TaggingOperator | undefined {
  return RULE_OPERATORS.find((o) => o.id === id)
}

// Fields a tagging rule may match on. The legacy app intentionally excluded
// triage/audit fields (status, notes, history, …); the catalog below mirrors
// that — anything the user can usefully match in raw alert data.
export const RULE_FIELDS: { label: string; field: string; key: string }[] = [
  { label: 'Alert name', field: 'name', key: 'name' },
  { label: 'Category', field: 'category', key: 'category' },
  { label: 'Technique', field: 'technique', key: 'technique' },
  { label: 'Datasource', field: 'dataSource', key: 'dataSource' },
  { label: 'Data type', field: 'dataType', key: 'dataType' },
  { label: 'Severity', field: 'severity', key: 'severity' },
  { label: 'Impact score', field: 'impactScore', key: 'impactScore' },
  { label: 'Adversary IP', field: 'adversary.ip', key: 'adversaryIp' },
  { label: 'Adversary host', field: 'adversary.host', key: 'adversaryHost' },
  { label: 'Adversary user', field: 'adversary.user', key: 'adversaryUser' },
  { label: 'Adversary domain', field: 'adversary.domain', key: 'adversaryDomain' },
  { label: 'Adversary URL', field: 'adversary.url', key: 'adversaryUrl' },
  { label: 'Adversary command', field: 'adversary.command', key: 'adversaryCommand' },
  { label: 'Adversary process', field: 'adversary.process', key: 'adversaryProcess' },
  { label: 'Adversary path', field: 'adversary.path', key: 'adversaryPath' },
  { label: 'Adversary country', field: 'adversary.geolocation.country', key: 'adversaryCountry' },
  { label: 'Adversary ASN', field: 'adversary.geolocation.asn', key: 'adversaryAsn' },
  { label: 'Adversary ASO', field: 'adversary.geolocation.aso', key: 'adversaryAso' },
  { label: 'Target IP', field: 'target.ip', key: 'targetIp' },
  { label: 'Target host', field: 'target.host', key: 'targetHost' },
  { label: 'Target user', field: 'target.user', key: 'targetUser' },
  { label: 'Target domain', field: 'target.domain', key: 'targetDomain' },
  { label: 'Target URL', field: 'target.url', key: 'targetUrl' },
  { label: 'Target country', field: 'target.geolocation.country', key: 'targetCountry' },
  { label: 'Target ASN', field: 'target.geolocation.asn', key: 'targetAsn' },
  { label: 'Target ASO', field: 'target.geolocation.aso', key: 'targetAso' },
]

export const TAGGING_RULES_PAGE_SIZE = 20

/** Walk a dotted path on a plain object (handles undefined nodes safely). */
function readPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined),
    obj
  )
}

/** Build a FilterType[] from an alert's fields — one IS-equals condition per
 *  RULE_FIELDS entry that has a non-empty value on the alert. Used by the
 *  "create rule from this alert" deep-link on the alerts list. */
export function alertToRuleConditions(alert: unknown): { field: string; operator: string; value: string }[] {
  const out: { field: string; operator: string; value: string }[] = []
  for (const f of RULE_FIELDS) {
    const v = readPath(alert, f.field)
    if (v == null) continue
    const s = typeof v === 'number' || typeof v === 'boolean' ? String(v) : typeof v === 'string' ? v : ''
    if (!s.trim()) continue
    out.push({ field: f.field, operator: 'IS', value: s })
  }
  return out
}

export const SELECT_CLS =
  'h-9 cursor-pointer rounded-md border border-input bg-background px-2 text-sm transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
