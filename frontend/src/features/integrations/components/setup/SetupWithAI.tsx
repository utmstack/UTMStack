import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Sparkles } from 'lucide-react'
import { IS_FEDERATION } from '@/shared/config/mode'
import type { Integration } from '../../types'
import { clients, recipes, recipeCode, setupPrompt, type GuideReceiver, type SetupClient } from '../../utils/setupGuide'
import { CodeBlock } from '../ui/CodeBlock'

export function ClientPicker({ client, change }: { client: SetupClient; change: (value: SetupClient) => void }) {
  const { t } = useTranslation()
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      {t('integrations.ai.client')}
      <select className="rounded border border-border bg-background px-2 py-1.5" value={client}
        onChange={e => change(e.target.value as SetupClient)}>
        {clients.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
  )
}

export function SetupWithAI({ integration, receiver }: { integration: Integration; receiver?: GuideReceiver }) {
  const { t } = useTranslation()
  const [client, setClient] = useState<SetupClient>('Claude Code')
  return (
    <details className="rounded-lg border border-border bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold"><Sparkles size={15} className="mr-2 inline" />{t('integrations.ai.setup')}</summary>
      <div className="mt-3 space-y-3">
        <ClientPicker client={client} change={setClient} />
        <p className="text-sm">{t('integrations.ai.paste', { client })}</p>
        <CodeBlock lang="config" code={setupPrompt(integration, receiver)} />
        {!IS_FEDERATION && <Link className="text-sm text-primary underline" to={'/mcp?client=' + encodeURIComponent(client)}>{t('integrations.ai.connect')}</Link>}
      </div>
    </details>
  )
}

export function RecipeSteps({ id, receiver }: { id: string; receiver?: GuideReceiver }) {
  const { t } = useTranslation()
  const root = 'integrations.detailedGuides.' + id
  const guide = recipes[id]
  if (!guide) return null
  return (
    <section className="mt-4 space-y-4 text-sm">
      <h3 className="font-semibold">{t(root + '.title', { defaultValue: guide.title })}</h3>
      {guide.steps.map(step => <div key={step.id}>
        <h4 className="font-medium">{t(root + '.steps.' + step.id + '.title', { defaultValue: step.title })}</h4>
        <p className="mt-1 text-foreground/90">{t(root + '.steps.' + step.id + '.text', { defaultValue: step.text, skipInterpolation: true })}</p>
        {step.code && <CodeBlock lang="config" code={recipeCode(step.code, receiver)} />}
      </div>)}
      <ul className="space-y-1">{guide.sources.map(source => <li key={source}>
        <a className="break-all text-xs text-primary underline" href={source} target="_blank" rel="noreferrer">{source}</a>
      </li>)}</ul>
    </section>
  )
}
