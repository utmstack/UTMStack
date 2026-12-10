import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@/shared/components/ui/button'
import { useBilling } from '@/features/billing'
import { createApiClient } from '@/shared/lib/api-client'
import { CodeBlock } from '../components/ui/CodeBlock'
import { ClientPicker } from '../components/setup/SetupWithAI'
import { clients, clientConfig, mcpEndpoint, type SetupClient } from '../utils/setupGuide'

export function McpPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const [client, setClient] = useState<SetupClient>(() => clients.find(name => name === params.get('client')) ?? 'Claude Code')
  const { license } = useBilling()
  const enterprise = license?.edition === 'enterprise'
  const [credential, setCredential] = useState<'key' | 'token'>('key')
  const bearer = !enterprise || credential === 'token'
  const [status, setStatus] = useState<'idle' | 'checking' | 'ready' | 'unavailable'>('idle')
  const endpoint = mcpEndpoint()
  const config = clientConfig(client, endpoint, bearer)
  async function checkHealth() {
    setStatus('checking')
    try {
      const result = await createApiClient().get<{ enabled: boolean }>('/mcp/health')
      setStatus(result.enabled === true ? 'ready' : 'unavailable')
    } catch {
      setStatus('unavailable')
    }
  }
  return <main className="mx-auto max-w-3xl space-y-5 p-6">
    <h1 className="text-2xl font-semibold">{t('integrations.ai.connect')}</h1>
    <p>{t('integrations.ai.endpoint')}</p>
    <CodeBlock code={endpoint} lang="config" />
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={checkHealth} disabled={status === 'checking'}>{t('integrations.ai.check')}</Button>
      <span role="status" className="text-sm">{status !== 'idle' && t('integrations.ai.' + status)}</span>
    </div>
    <div className="flex flex-wrap gap-4">
      <ClientPicker client={client} change={setClient} />
      <label className="inline-flex items-center gap-2 text-sm">{t('integrations.ai.auth')}
        <select className="rounded border border-border bg-background px-2 py-1.5" value={bearer ? 'token' : 'key'}
          onChange={e => setCredential(e.target.value === 'token' ? 'token' : 'key')}>
          {enterprise && <option value="key">{t('integrations.ai.key')}</option>}<option value="token">{t('integrations.ai.token')}</option>
        </select>
      </label>
    </div>
    <ol className="list-decimal space-y-4 pl-5 text-sm">
      <li>{!bearer && <><Link to="/settings/api-keys" className="text-primary underline">{t('integrations.ai.keys')}</Link>{' · '}</>}
        {t(bearer ? 'integrations.ai.setToken' : 'integrations.ai.setKey', { variable: config.env })}
        {bearer && <details className="mt-2"><summary className="cursor-pointer text-primary">{t('integrations.ai.howToken')}</summary>
          <p className="mt-1">{t('integrations.ai.signInHelp')}</p></details>}</li>
      <li>{t('integrations.ai.merge', { file: config.file })}<CodeBlock code={config.text} lang="config" /></li>
      <li>{t('integrations.ai.verify', { client })}</li>
    </ol>
    <Link className="text-sm text-primary underline" to="/integrations">{t('integrations.title')}</Link>
  </main>
}
