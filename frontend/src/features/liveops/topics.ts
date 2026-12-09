import type { Alert } from '@/features/alerts/types/alert.types'

// The topic chooses a visual motif. Only event and alert fields supply scene facts.
const techniques = {
  bruteForce: ['T1110', 'T1621'],
  lateral: ['T1021', 'T1550', 'T1210'],
  processInjection: ['T1055'],
  webAttack: ['T1190'],
  phishing: ['T1566'],
  credDump: ['T1003', 'T1555'],
  dataDestruction: ['T1485', 'T1561', 'T1488'],
  toolDownload: ['T1105'],
  c2tunnel: ['T1572'],
  outbound: ['T1071', 'T1095'],
  ransomware: ['T1486'],
  persistence: ['T1053', 'T1543', 'T1547', 'T1546'],
  exfil: ['T1041', 'T1048', 'T1567', 'T1537'],
  defenseEvasion: ['T1562', 'T1070', 'T1685'],
  privEsc: ['T1548', 'T1068', 'T1134'],
  userExec: ['T1204'],
  kerberosTicket: ['T1558'],
  vmEscape: ['T1611'],
  accountChange: ['T1136', 'T1098', 'T1531'],
  powershellAbuse: ['T1059.001'],
  discovery: ['T1087', 'T1082', 'T1083', 'T1518', 'T1016', 'T1057', 'T1007', 'T1033', 'T1135', 'T1012'],
  collection: ['T1005', 'T1560', 'T1530', 'T1213', 'T1114', 'T1113', 'T1056'],
  execution: ['T1059', 'T1106', 'T1047', 'T1569'],
  network: ['T1498', 'T1499', 'T1557', 'T1040'],
  identity: ['T1078', 'T1552', 'T1528'],
  softwareDeploy: ['T1072'],
  scan: ['T1046', 'T1595'],
} as const

export type TemplateId =
  | keyof typeof techniques
  | 'malware'
  | 'travel'
  | 'cloud'
  | 'iocMatch'
  | 'perimeterDetect'
  | 'reverseShell'
  | 'anomaly'
  | 'system'
  | 'generic'

const byTechnique = new Map<string, TemplateId>()
for (const [topic, ids] of Object.entries(techniques)) {
  for (const id of ids) byTechnique.set(id, topic as TemplateId)
}

export function templateFor(a: Alert): TemplateId {
  const n = (a.name ?? '').toLowerCase()
  const category = (a.category ?? '').toLowerCase()
  if (category === 'system' && n.startsWith('circuit breaker:')) return 'system'
  if (category === 'user behavioral profiling' || n === 'user behavior anomaly') return 'anomaly'
  if (
    category === 'threat intelligence' ||
    /known malicious (host|ip|domain) detected|indicator of compromise|\bioc\b/.test(n)
  )
    return 'iocMatch'
  if (/impossible travel|logins from different countries/.test(n)) return 'travel'
  if (/reverse shell/.test(n)) return 'reverseShell'
  if (/\b(phishing|spearphishing)\b/.test(n)) return 'phishing'
  if (/kerberoast|as-rep roast|golden ticket|silver ticket/.test(n)) return 'kerberosTicket'
  if (/ransomware/.test(n)) return 'ransomware'
  if (/process injection/.test(n)) return 'processInjection'
  if (/threat intelligence match/.test(n)) return 'iocMatch'
  if (/intrusion prevention system|\b(ips|ids)\b/.test(n)) return 'perimeterDetect'
  if (
    /account (added|created|deleted)|new user account|policy changed|trust created|account enabled|restore mode password|group policy object changed/.test(
      n,
    )
  )
    return 'accountChange'
  if (/os credential dumping/.test(n)) return 'credDump'
  if (/remote services/i.test(a.technique ?? '')) return 'lateral'
  if (/authentication failure|admin login from/.test(n)) return 'identity'
  if (/antivirus protection disabled|firewall turned off/.test(n)) return 'defenseEvasion'
  const id = a.technique?.match(/\bT\d{4}(?:\.\d{3})?\b/i)?.[0].toUpperCase()
  const topic = id && (byTechnique.get(id) ?? byTechnique.get(id.split('.')[0]))
  if (topic) return topic
  if (/brute[ -]force|password spray/.test(n)) return 'bruteForce'
  if (/port scan|network scan/.test(n)) return 'scan'
  if (/powershell/.test(n)) return 'powershellAbuse'
  if (/account manipulation/i.test(a.technique || '')) return 'accountChange'
  if (/command and scripting interpreter/i.test(a.technique ?? '')) return 'execution'
  if (/^(discovery|reconnaissance)$/.test(category)) return 'discovery'
  if (category === 'collection') return 'collection'
  if (category === 'credential access') return 'identity'
  if (/exfiltration/.test(category)) return 'exfil'
  if (/intrusion detection|intrusion prevention/.test(category)) return 'perimeterDetect'
  if (/malware|antivirus/.test(category)) return 'malware'
  if (/privilege escalation/.test(category)) return 'privEsc'
  if (/defense evasion/.test(category)) return 'defenseEvasion'
  if (/persistence/.test(category)) return 'persistence'
  if (/lateral movement/.test(category)) return 'lateral'
  if (/command and control/.test(category)) return 'outbound'
  if (/^(netflow|firewall-|cisco-|suricata)/.test(a.dataType ?? '')) return 'network'
  if (/^antivirus-|^deceptive-bytes$|^sophos-central$/.test(a.dataType ?? '')) return 'malware'
  if (/json hijacking|jsonp|mass assignment/.test(n)) return 'webAttack'
  if (/miner binary|child process/.test(n)) return 'execution'
  if (
    /containment|inhibit system recovery|backup deletion|hash mismatch|repository manipulation|shutdown or reboot/.test(
      n,
    )
  )
    return 'system'
  if (/^(aws|azure|google|o365|o365-graph|github)$/.test(a.dataType ?? '')) return 'cloud'
  return 'generic'
}
