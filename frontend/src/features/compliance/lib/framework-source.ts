// Links belong to the shipped edition. Tenant frameworks carry their own provenance.
const sources: Record<string, string> = {
  'cmmc-2.0': 'https://www.ecfr.gov/current/title-32/section-170.14',
  hipaa: 'https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164/subpart-C',
  gdpr: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng',
  'nist-800-171': 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/800-171r3/NIST.SP.800-171r3.html',
  'nist-csf-2.0': 'https://doi.org/10.6028/NIST.CSWP.29',
  'iso-27001-2022': 'https://www.iso.org/standard/27001',
  soc2: 'https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022',
  'pci-dss-4.0': 'https://www.pcisecuritystandards.org/document_library/',
  'pci-dss-4.0-desv': 'https://www.pcisecuritystandards.org/document_library/',
}

export function frameworkSource(key?: string, id?: string): string | undefined {
  if (!key) return
  if (id && key === 'gdpr') {
    const article = id.match(/^Art\.(\d+)/)?.[1]
    return article ? sources.gdpr + '#art_' + article : sources.gdpr
  }
  if (id && key === 'hipaa') return 'https://www.ecfr.gov/current/title-45/section-' + id.split('(')[0] + '#p-' + id
  if (id && key === 'nist-800-171') return sources[key] + '#sec-sec_' + id
  if (id && key === 'cmmc-2.0') {
    if (id.includes('.L1-')) return 'https://www.acquisition.gov/far/52.204-21'
    if (id.includes('.L2-')) return 'https://doi.org/10.6028/NIST.SP.800-171r2'
  }
  return sources[key]
}
