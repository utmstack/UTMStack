// @vitest-environment node
/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { SHIPPED_CONTENT, integrationLevel } from './integrationLevel'
import { TECHNOLOGY_GUIDES } from './technologyGuides'

// The repository's shipped content: frontend/ sits next to definitions/.
const DEFINITIONS = path.resolve(__dirname, '../../../../../definitions')

function yamlFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry): string[] => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return yamlFiles(full)
    return /\.ya?ml$/.test(entry.name) ? [full] : []
  })
}

function dataTypesOf(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object') return []
  const types = (doc as { dataTypes?: unknown }).dataTypes
  return Array.isArray(types) ? types.map(String) : []
}

// Every `dataType` equality filter anywhere in a dashboard document.
function dashboardDataTypes(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((child) => dashboardDataTypes(child, out))
    return
  }
  if (!node || typeof node !== 'object') return
  const record = node as Record<string, unknown>
  if (record.field === 'dataType' && (record.op === 'eq' || record.op === 'in')) {
    const values = Array.isArray(record.value) ? record.value : [record.value]
    values.forEach((v) => out.add(String(v)))
  }
  if (typeof record.dataType === 'string') out.add(record.dataType)
  Object.values(record).forEach((child) => dashboardDataTypes(child, out))
}

function readShipped() {
  const filters = new Set<string>()
  for (const file of yamlFiles(path.join(DEFINITIONS, 'filters'))) {
    const doc = yaml.load(fs.readFileSync(file, 'utf8')) as { pipeline?: unknown[] }
    for (const stage of doc?.pipeline ?? []) dataTypesOf(stage).forEach((t) => filters.add(t))
  }

  const rules = new Map<string, number>()
  for (const file of yamlFiles(path.join(DEFINITIONS, 'rules'))) {
    for (const t of dataTypesOf(yaml.load(fs.readFileSync(file, 'utf8')))) rules.set(t, (rules.get(t) ?? 0) + 1)
  }

  const dashboards = new Set<string>()
  for (const file of yamlFiles(path.join(DEFINITIONS, 'dashboards'))) {
    dashboardDataTypes(yaml.load(fs.readFileSync(file, 'utf8')), dashboards)
  }
  return { filters, rules, dashboards }
}

describe('SHIPPED_CONTENT', () => {
  const shipped = readShipped()

  it('lists every data type that has a filter or rules in definitions/', () => {
    const fromDisk = new Set([...shipped.filters, ...shipped.rules.keys()])
    expect([...fromDisk].sort()).toEqual(Object.keys(SHIPPED_CONTENT).sort())
  })

  it.each(Object.entries(SHIPPED_CONTENT))('%s matches definitions/', (dataType, content) => {
    expect({
      filter: shipped.filters.has(dataType),
      rules: shipped.rules.get(dataType) ?? 0,
      dashboard: shipped.dashboards.has(dataType),
    }).toEqual(content)
  })
})

describe('integrationLevel', () => {
  it('is advanced for a catalog integration with its own filter and rules', () => {
    expect(integrationLevel({ dataType: 'firewall-paloalto', systemOwner: true })).toBe('advanced')
  })

  it('is basic when the data type ships no rules', () => {
    expect(integrationLevel({ dataType: 'utmstack', systemOwner: true })).toBe('basic')
    expect(integrationLevel({ dataType: 'oracle', systemOwner: true })).toBe('basic')
  })

  it('is basic for technology cards and custom integrations', () => {
    expect(integrationLevel({ dataType: 'syslog', systemOwner: true, guideOnly: true })).toBe('basic')
    expect(integrationLevel({ dataType: 'aws', systemOwner: true, guideOnly: true })).toBe('basic')
    expect(integrationLevel({ dataType: 'my-app', systemOwner: false })).toBe('basic')
  })
})

describe('technology catalog', () => {
  const PUBLIC = path.resolve(__dirname, '../../../../public')

  it('has unique ids and names', () => {
    expect(new Set(TECHNOLOGY_GUIDES.map((t) => t.id)).size).toBe(TECHNOLOGY_GUIDES.length)
    expect(new Set(TECHNOLOGY_GUIDES.map((t) => t.name.toLowerCase())).size).toBe(TECHNOLOGY_GUIDES.length)
  })

  it('links to the product vendor, not to Datadog', () => {
    const datadogDocs = TECHNOLOGY_GUIDES.filter((t) => t.docs?.includes('datadoghq.com') && !/datadog/i.test(t.vendor))
    expect(datadogDocs.map((t) => t.id)).toEqual([])
  })

  it('sets a transport only on Collector cards and a Windows channel only on Windows agent cards', () => {
    expect(TECHNOLOGY_GUIDES.filter((t) => t.proto && t.channel !== 'syslog' && t.channel !== 'json-tcp').map((t) => t.id)).toEqual([])
    expect(TECHNOLOGY_GUIDES.filter((t) => t.windowsChannel && t.channel !== 'windows-agent').map((t) => t.id)).toEqual([])
  })

  it('gives every connector a name and an https link', () => {
    const broken = TECHNOLOGY_GUIDES.filter((t) => t.bridge && (!t.bridge.name || !t.bridge.url.startsWith('https://')))
    expect(broken.map((t) => t.id)).toEqual([])
  })

  it.each(['de', 'es', 'fr', 'it', 'pt', 'ru'])('keeps the %s notes aligned with the catalog', (locale) => {
    const translations = JSON.parse(fs.readFileSync(
      path.resolve(__dirname, '../../../shared/i18n/locales', locale, 'integrations.json'), 'utf8',
    )).technology as { note: Record<string, string>; format: Record<string, string> }
    expect(Object.keys(translations.note).sort()).toEqual(TECHNOLOGY_GUIDES.map((tech) => tech.id).sort())
    for (const tech of TECHNOLOGY_GUIDES) {
      const note = translations.note[tech.id]
      expect(note.trim(), tech.id).not.toBe('')
      expect(translations.format[tech.format], tech.id).toBeTruthy()
      for (const [example] of tech.note.matchAll(/`[^`]+`/g)) {
        expect(note, tech.id).toContain(example)
      }
    }
  })

  it('links every technology to its source and keeps additional channels on Windows cards', () => {
    for (const tech of TECHNOLOGY_GUIDES) {
      expect(new URL(tech.docs!).protocol, tech.id).toBe('https:')
      if (tech.extraChannels?.length) expect(tech.channel, tech.id).toBe('windows-agent')
    }
  })

  it('ships every logo it names', () => {
    const missing = TECHNOLOGY_GUIDES.flatMap((t) => [t.logo, t.logoDark])
      .filter((file): file is string => !!file && !file.startsWith('data:'))
      .filter((file) => !fs.existsSync(path.join(PUBLIC, 'integrations/technologies', path.basename(file))))
    expect(missing).toEqual([])
  })
})
