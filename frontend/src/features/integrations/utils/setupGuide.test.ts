import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TECHNOLOGY_GUIDES } from '../constants/technologyGuides'
import { clients, clientConfig, recipes, recipeCode, setupPrompt } from './setupGuide'
import type { Integration } from '../types'

describe('native MCP client configuration', () => {
  it.each(clients)('uses the selected credential header for %s', client => {
    const url = 'https://tenant.example/api/v1/mcp'
    for (const bearer of [true, false]) {
      const config = clientConfig(client, url, bearer)
      expect(config.text).toContain(url)
      expect(config.text).toContain(config.env)
      if (client === 'Codex') {
        expect(config.text).toContain(bearer ? 'bearer_token_env_var' : 'env_http_headers')
      } else {
        const server = JSON.parse(config.text).mcpServers.utmstack
        expect(server[client === 'Gemini CLI' ? 'httpUrl' : 'url']).toBe(url)
        expect(Object.keys(server.headers)).toEqual([bearer ? 'Authorization' : 'Utm-Api-Key'])
      }
    }
  })
})

describe('integration setup instructions', () => {
  it('carries the chosen destination and the tested commands into the prompt', () => {
    const tech = TECHNOLOGY_GUIDES.find(row => row.id === 'docker-engine')!
    const card = { name: tech.name, dataType: 'syslog', technology: tech } as Integration
    const prompt = setupPrompt(card, { host: 'collector.example', port: '1514', proto: 'tcp' })
    expect(prompt).toContain('tcp://collector.example:1514')
    expect(prompt).toContain('mcp://utmstack/guides/docker-engine')
    expect(prompt).toContain('store.search')
    expect(prompt).toContain('docker inspect')
  })

  it('formats IPv6 authorities and keeps invalid receiver values out of executable snippets', () => {
    const code = 'tcp://FORWARDER_HOST:PORT'
    expect(recipeCode(code, { host: '2001:db8::1', port: '7014', proto: 'tcp' })).toBe('tcp://[2001:db8::1]:7014')
    expect(recipeCode(code, { host: 'invalid host', port: '70000', proto: 'tcp' })).toBe(code)
  })

  it.each(['de', 'es', 'fr', 'it', 'pt', 'ru'])('has every manual step in %s', language => {
    const file = path.resolve(__dirname, '../../../shared/i18n/locales', language, 'integrations.json')
    const { detailedGuides } = JSON.parse(readFileSync(file, 'utf8'))
    for (const [slug, recipe] of Object.entries(recipes)) {
      expect(detailedGuides[slug].title).toBeTruthy()
      expect(Object.keys(detailedGuides[slug].steps).sort()).toEqual(recipe!.steps.map(step => step.id).sort())
      for (const step of recipe!.steps) {
        expect(detailedGuides[slug].steps[step.id].text).toBeTruthy()
      }
    }
  })

  it('ships each detailed recipe on a discoverable integration card', () => {
    for (const id of Object.keys(recipes)) {
      expect(TECHNOLOGY_GUIDES.some(t => t.id === id)).toBe(true)
      expect(recipes[id]?.steps.some(step => step.code)).toBe(true)
    }
  })
})
