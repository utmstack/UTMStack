import data from '../../../../../backend/modules/mcp/guides/recipes.json'
import type { Integration } from '../types'

interface Recipe {
  title: string
  steps: { id: string; title: string; text: string; code?: string }[]
  sources: string[]
}

export const recipes: Record<string, Recipe | undefined> = data
export const clients = ['Claude Code', 'Codex', 'Cursor', 'Gemini CLI'] as const
export type SetupClient = typeof clients[number]

export function mcpEndpoint() {
  const base = import.meta.env.VITE_API_URL || '/api/v1'
  return new URL(base.replace(/\/$/, '') + '/mcp', window.location.origin).href
}

export function clientConfig(client: SetupClient, url: string, bearer: boolean) {
  const env = client === 'Cursor' ? 'UTMSTACK_MCP_AUTH' : bearer ? 'UTMSTACK_ACCESS_TOKEN' : 'UTMSTACK_API_KEY'
  const header = bearer ? 'Authorization' : 'Utm-Api-Key'
  if (client === 'Codex') {
    const auth = bearer ? 'bearer_token_env_var = "' + env + '"' : 'env_http_headers = { "Utm-Api-Key" = "' + env + '" }'
    return { env, file: '~/.codex/config.toml', text: '[mcp_servers.utmstack]\nurl = ' + JSON.stringify(url) + '\n' + auth }
  }
  const files = { 'Claude Code': '.mcp.json', Cursor: '.cursor/mcp.json', 'Gemini CLI': '.gemini/settings.json' }
  const variable = '${' + (client === 'Cursor' ? 'env:' : '') + env + '}'
  const transport = client === 'Gemini CLI' ? { httpUrl: url } : client === 'Cursor' ? { url } : { type: 'http', url }
  return { env, file: files[client], text: JSON.stringify({ mcpServers: { utmstack: { ...transport,
    headers: { [header]: (bearer ? 'Bearer ' : '') + variable },
  } } }, null, 2) }
}

export interface GuideReceiver {
  host?: string
  port: string
  proto: string
}

// Substitute only validated receiver values into executable examples.
export function recipeCode(code: string, receiver?: GuideReceiver) {
  if (!receiver) return code
  const host = receiver.host
  const port = /^\d+$/.test(receiver.port) && Number(receiver.port) > 0 && Number(receiver.port) <= 65535
    ? receiver.port : 'PORT'
  const address = host && /^[a-zA-Z0-9.:-]+$/.test(host) ? host : 'FORWARDER_HOST'
  const authority = address.includes(':') ? '[' + address + ']' : address
  return code.replaceAll('tcp://FORWARDER_HOST', 'tcp://' + authority)
    .replaceAll('FORWARDER_HOST', address).replace(/\bPORT\b/g, port)
}

export function setupPrompt(integration: Integration, receiver?: GuideReceiver) {
  const tech = integration.technology
  const recipe = tech && recipes[tech.id]
  const lines = [
    'Set up ' + integration.name + ' log collection for UTMStack v12 in this environment.',
    'Inspect the existing configuration first. Reuse the existing receiver or shipper where possible. Resolve placeholders with the operator. Ask before restarting production workloads. Use the local secret store for credentials.',
    'Collection method: ' + (tech?.channel ?? integration.guideChannel ?? integration.ingestType ?? integration.kind) + '.',
    integration.dataType && 'Expected UTMStack data type: ' + integration.dataType + '.',
    !tech && 'Use the built-in UTMStack guide for ' + (integration.moduleName || integration.name) +
      '. Read its setup component and the corresponding integrations.json instructions in this release. Match the vendor version and verify vendor-side settings against its official documentation. Ask the operator for their receiver selection or any missing deployment details.',
    !tech && 'https://github.com/utmstack/UTMStack/tree/release/v12.0.5/frontend/src/features/integrations/components/setup',
    !tech && 'https://github.com/utmstack/UTMStack/blob/release/v12.0.5/frontend/src/shared/i18n/locales/en/integrations.json',
    !tech && integration.guideSetting,
    receiver && 'Selected Forwarder: ' + (receiver.host || 'choose an address reachable from the source') + ', ' + receiver.proto.toUpperCase() + ' port ' + receiver.port + '. Confirm the enabled listener matches before changing the source.',
    recipe && 'Choose the applicable route from the following steps. Apply only one path per event stream.',
    ...(recipe?.steps.map(s => [s.title, s.text, s.code && recipeCode(s.code, receiver)].filter(Boolean).join('\n')) ?? []),
    tech?.note,
    tech?.bridge && 'Required bridge: ' + tech.bridge.name + ' (' + tech.bridge.url + ')',
    tech?.windowsChannel && 'Windows Event Log: ' + tech.windowsChannel,
    tech?.extraChannels?.length && 'Use a v12 agent build with configurable Windows subscriptions. Add these channels to windows-event-channels.yml next to the agent: ' + tech.extraChannels.join(', '),
    tech?.channelDisabled && 'Enable the required Windows event channels on the host.',
    tech?.docs,
    recipe && 'The native MCP also serves this guide at mcp://utmstack/guides/' + tech?.id,
    ...(recipe?.sources ?? []),
    'Send a uniquely identifiable test event through the actual source. If UTMStack MCP is connected and you have log read access, use store.search to find the marker in the expected data type. Otherwise show the exact Log Explorer check. Report the observed timestamp and source, or clearly identify which verification is still pending.',
  ]
  return lines.filter(Boolean).join('\n\n')
}
