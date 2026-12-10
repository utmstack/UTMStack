import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ExternalLink } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { Section } from '@/features/integrations/components/ui/Section'
import { CodeBlock } from '@/features/integrations/components/ui/CodeBlock'
import { RecipeSteps, SetupWithAI } from './SetupWithAI'
import { AgentSetup } from '@/features/integrations/components/setup/AgentSetup'
import { FlowDiagram, ForwarderGuide } from '@/features/integrations/components/setup/collector/ForwarderGuide'
import type { RemoteEnableSelection } from '@/features/integrations/components/setup/collector/RemoteEnablePanel'
import type { Proto } from '@/features/integrations/components/setup/collector/protoCatalog'
import { CHANNEL_META } from '@/features/integrations/utils/technologyIntegration'
import type { Integration, TechnologyEntry } from '@/features/integrations/types'

// Setup guide for a technology card: a product that has no integration of its
// own and reaches UTMStack through a channel the release already ships. The
// guide reuses that channel's real setup (Collector listener, agent install or
// cloud integration) and adds what has to be set on the product side.

const ROOT = 'integrations.technology.guide'

interface TechnologyGuideProps {
  integration: Integration
  /** Opens another card of the catalog, by module name (cloud channels). */
  onOpenIntegration?: (moduleName: string) => void
}

export function TechnologyGuide({ integration, onOpenIntegration }: TechnologyGuideProps) {
  const tech = integration.technology
  if (!tech) return null

  const ai = <SetupWithAI key={tech.id} integration={integration} />
  switch (tech.channel) {
    case 'application-json':
      return <div className="space-y-4">{ai}<RecipeSteps id={tech.id} /></div>
    case 'syslog':
    case 'json-tcp':
    case 'netflow':
      return <CollectorChannelGuide integration={integration} tech={tech} />
    case 'windows-agent':
    case 'linux-agent':
      return <div className="space-y-4">{ai}<AgentChannelGuide integration={integration} tech={tech} /></div>
    case 'aws':
    case 'azure':
    case 'gcp':
      return <div className="space-y-4">{ai}<CloudChannelGuide tech={tech} onOpenIntegration={onOpenIntegration} /></div>
  }
  return null
}

function DocsLink({ tech }: { tech: TechnologyEntry }) {
  const { t } = useTranslation()
  if (!tech.docs) return null
  return (
    <a
      href={tech.docs}
      target="_blank"
      rel="noreferrer noopener"
      className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
    >
      <ExternalLink size={12} />
      {t(`${ROOT}.docs`)}
    </a>
  )
}

// The product-side steps, translated when the locale has them and in English otherwise.
function Note({ tech }: { tech: TechnologyEntry }) {
  const { t, i18n } = useTranslation()
  const note = t(`integrations.technology.note.${tech.id}`, { defaultValue: tech.note, skipInterpolation: true })
  return (
    <div className="mt-3 text-sm text-foreground/90">
      <p>{note}</p>
      {i18n.resolvedLanguage !== 'en' && note !== tech.note && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">{t(`${ROOT}.original`)}</summary>
          <p lang="en" className="mt-1">{tech.note}</p>
        </details>
      )}
    </div>
  )
}

function BridgeNote({ tech }: { tech: TechnologyEntry }) {
  const { t } = useTranslation()
  if (!tech.bridge) return null
  return (
    <div className="mt-3 rounded-md border border-border px-3 py-2 text-sm">
      <span className="font-medium">{t(`${ROOT}.bridge.label`)}</span>{' '}
      <a href={tech.bridge.url} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">
        {tech.bridge.name}
      </a>
      <p className="mt-1 text-[11px] text-muted-foreground">{t(`${ROOT}.bridge.${tech.bridge.kind}`, { vendor: tech.vendor })}</p>
    </div>
  )
}

function WhatYouGet({ integration, tech }: { integration: Integration; tech: TechnologyEntry }) {
  const { t } = useTranslation()
  return (
    <Section title={t(`${ROOT}.result.title`)}>
      <p className="text-sm text-foreground/90">
        {t(`${ROOT}.result.body`, {
          name: tech.name,
          dataType: integration.dataType,
          format: t(`integrations.technology.format.${tech.format}`),
        })}
      </p>
      {integration.logFilterField && (
        <p className="mt-2 text-sm text-foreground/90">{t(`${ROOT}.result.filter.${integration.logFilterField === 'dataSource' ? 'sender' : 'exporter'}`)}</p>
      )}
      <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
        {t(`${ROOT}.result.basic`)}
      </p>
    </Section>
  )
}

// ── Collector channels: syslog, JSON lines, NetFlow ─────────────────────────

const TCP_EXAMPLE: Proto[] = ['tcp']
const JSON_PROTOS: Proto[] = ['tcp', 'tls']
const RECIPE_PROTOS: Record<'udp' | 'tls', Proto[]> = { udp: ['udp'], tls: ['tls'] }

function CollectorChannelGuide({ integration, tech }: { integration: Integration; tech: TechnologyEntry }) {
  const { t } = useTranslation()
  const sourceType = CHANNEL_META[tech.channel].dataType
  const isJson = tech.channel === 'json-tcp'
  const isNetflow = tech.channel === 'netflow'
  const fallbackPort = isJson ? '7015' : isNetflow ? '2055' : '7014'
  const initialProto: Proto = isNetflow ? 'udp' : tech.proto ?? 'tcp'
  const supportedProtos = tech.id === 'docker-engine' || tech.id === 'kubernetes' ? TCP_EXAMPLE
    : tech.proto === 'udp' || tech.proto === 'tls'
    ? RECIPE_PROTOS[tech.proto]
    : isJson ? JSON_PROTOS : undefined
  const [selection, setSelection] = useState<RemoteEnableSelection>({
    proto: initialProto,
    port: fallbackPort,
  })
  const onSetSelection = useCallback((s: RemoteEnableSelection) => setSelection(s), [])

  const host = selection.collector?.ip || '<collector-host>'
  const receiver = { host: selection.collector?.ip, port: selection.port || fallbackPort, proto: selection.proto }
  const proto = selection.proto.toUpperCase()
  const port = selection.port || fallbackPort

  const destination = [
    `${t(`${ROOT}.target.host`)}: ${host}`,
    `${t(`${ROOT}.target.port`)}: ${port}`,
    `${t(`${ROOT}.target.protocol`)}: ${proto}`,
    `${t(`${ROOT}.target.format`)}: ${t(`integrations.technology.format.${tech.format}`)}`,
  ].join('\n')

  return (
    <ForwarderGuide
      source={tech.name}
      sourceType={sourceType}
      port={port}
      defaultPort={fallbackPort}
      defaultProto={initialProto}
      availableProtos={supportedProtos}
      onSetSelection={onSetSelection}
      header={<>
        <SetupWithAI integration={integration} receiver={receiver} />
        <Section title={t(`${ROOT}.intro.title`)}>
          <p className="text-sm text-foreground/90">
            {t(`${ROOT}.intro.${tech.bridge ? 'bodyBridge' : 'body'}`, { source: tech.name, bridge: tech.bridge?.name })}
          </p>
          <FlowDiagram source={tech.name} port={port} targetSub={t(`${ROOT}.intro.target`)} />
        </Section>
      </>}
    >
      <Section title={t(`${ROOT}.product.title`, { name: tech.name })} step={2}>
        <p className="text-sm text-foreground/90">
          {t(`${ROOT}.product.${tech.bridge ? 'bridge' : tech.channel}`, { name: tech.name })}
        </p>
        {supportedProtos && !supportedProtos.includes(selection.proto) ? (
          <p role="alert" className="mt-2 text-sm text-amber-700 dark:text-amber-300">
            {t(`${ROOT}.product.incompatible`, { protocol: proto, required: supportedProtos.join(' / ').toUpperCase() })}
          </p>
        ) : (
          <>
            <CodeBlock lang="config" code={destination} />
            <p className="mt-2 text-xs text-muted-foreground">{t(`${ROOT}.product.match`)}</p>
          </>
        )}
        <BridgeNote tech={tech} />
        <Note tech={tech} />
        <RecipeSteps id={tech.id} receiver={receiver} />
        {tech.proto === 'udp' && (
          <p className="mt-2 rounded-md bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
            {t(`${ROOT}.shared.udpOnly`, { name: tech.name })}
          </p>
        )}
        {tech.proto === 'tls' && (
          <p className="mt-2 rounded-md bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
            {t(`${ROOT}.shared.tlsOnly`, { name: tech.name })}
          </p>
        )}
        {!isNetflow && tech.proto !== 'udp' && tech.proto !== 'tls' && (
          <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
            {t(`${ROOT}.shared.${isJson ? 'json' : 'syslog'}`)}
          </p>
        )}
        <DocsLink tech={tech} />
      </Section>
      <WhatYouGet integration={integration} tech={tech} />
    </ForwarderGuide>
  )
}

// ── Agent channels: Windows event log, Linux journal ────────────────────────

function AgentChannelGuide({ integration, tech }: { integration: Integration; tech: TechnologyEntry }) {
  const { t } = useTranslation()
  const [showInstall, setShowInstall] = useState(false)
  const isWindows = tech.channel === 'windows-agent'
  const agent: Integration = {
    id: `${integration.id}-agent`,
    name: isWindows ? 'Windows Agent' : 'Linux Agent',
    moduleName: isWindows ? 'WINDOWS_AGENT' : 'LINUX_AGENT',
    dataType: isWindows ? 'wineventlog' : 'linux',
    ingestType: 'agent',
    kind: 'agents & syslog',
    status: 'available',
    description: '',
    category: 'operating-system',
    logo: integration.logo,
  }

  return (
    <div className="space-y-4">
      <Section title={t(`${ROOT}.agent.title`, { name: tech.name })} step={1}>
        <p className="text-sm text-foreground/90">
          {t(`${ROOT}.agent.${isWindows ? 'windows' : 'linux'}`, { name: tech.name })}
        </p>
        <button
          type="button"
          onClick={() => setShowInstall((open) => !open)}
          className="mt-3 flex w-full items-center justify-between rounded-md border border-border px-3 py-2 text-left text-sm font-medium hover:bg-muted/40"
        >
          <span>{t(`${ROOT}.agent.install.${isWindows ? 'windows' : 'linux'}`)}</span>
          <ChevronDown size={14} className={cn('transition-transform', showInstall && 'rotate-180')} />
        </button>
        {showInstall && (
          <div className="mt-3">
            <AgentSetup integration={agent} />
          </div>
        )}
      </Section>
      {isWindows && tech.extraChannels && tech.extraChannels.length > 0 && <ExtraChannelsStep tech={tech} />}
      <Section title={t(`${ROOT}.product.title`, { name: tech.name })} step={tech.extraChannels?.length ? 3 : 2}>
        {isWindows && tech.windowsChannel && (
          <p className="mb-2 text-sm text-foreground/90">
            {t(`${ROOT}.agent.channel`)} <code>{tech.windowsChannel}</code>
          </p>
        )}
        <Note tech={tech} />
        <DocsLink tech={tech} />
      </Section>
      <WhatYouGet integration={integration} tech={tech} />
    </div>
  )
}

// Channels outside the Windows agent's built-in list are added in
// windows-event-channels.yml, next to the agent program; the agent reloads it
// within seconds. Some channels are off in Windows until wevtutil turns them on.
function ExtraChannelsStep({ tech }: { tech: TechnologyEntry }) {
  const { t } = useTranslation()
  const channels = tech.extraChannels ?? []
  const yml = ['channels:', ...channels.map((channel) => `  - ${channel}`)].join('\n')
  const channelList = channels.map((channel) => `'${channel.replaceAll("'", "''")}'`).join(', ')
  const enable = `foreach ($channel in @(${channelList})) {
  $log = Get-WinEvent -ListLog $channel -ErrorAction SilentlyContinue
  if ($null -eq $log) {
    Write-Warning $channel
  } elseif (!$log.IsEnabled) {
    wevtutil sl "$channel" /e:true
  }
}`
  return (
    <Section title={t(`${ROOT}.extraChannels.title`)} step={2}>
      <p className="mb-2 text-sm text-foreground/90">{t('integrations.windowsChannels.availability')}</p>
      <p className="text-sm text-foreground/90">{t(`${ROOT}.extraChannels.body`)}</p>
      <CodeBlock lang="yaml" code={yml} />
      <p className="mt-2 text-[11px] text-muted-foreground">{t(`${ROOT}.extraChannels.reload`)}</p>
      <p className="mt-2 text-sm text-foreground/90">{t('integrations.windowsChannels.verify')}</p>
      {tech.channelDisabled && (
        <>
          <p className="mt-3 text-sm text-foreground/90">{t(`${ROOT}.extraChannels.enable`)}</p>
          <CodeBlock lang="powershell" code={enable} />
        </>
      )}
      {tech.noisy && (
        <p className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
          {t(`${ROOT}.extraChannels.noisy`)}
        </p>
      )}
    </Section>
  )
}

// ── Cloud channels: AWS CloudWatch Logs, Azure Event Hub, Google Pub/Sub ────

function CloudChannelGuide({
  tech,
  onOpenIntegration,
}: {
  tech: TechnologyEntry
  onOpenIntegration?: (moduleName: string) => void
}) {
  const { t } = useTranslation()
  const meta = CHANNEL_META[tech.channel]
  const cloud = tech.channel as 'aws' | 'azure' | 'gcp'

  return (
    <div className="space-y-4">
      <Section title={t(`${ROOT}.cloud.${cloud}.sendTitle`, { name: tech.name })} step={1}>
        <BridgeNote tech={tech} />
        <Note tech={tech} />
        <DocsLink tech={tech} />
      </Section>
      <Section title={t(`${ROOT}.cloud.${cloud}.connectTitle`)} step={2}>
        <p className="text-sm text-foreground/90">{t(`${ROOT}.cloud.${cloud}.connectBody`, { name: tech.name })}</p>
        {meta.cloudModule && onOpenIntegration && (
          <Button size="sm" variant="outline" className="mt-3" onClick={() => onOpenIntegration(meta.cloudModule!)}>
            {t(`${ROOT}.cloud.${cloud}.open`)}
          </Button>
        )}
      </Section>
      <Section title={t(`${ROOT}.result.title`)}>
        <p className="text-sm text-foreground/90">
          {t(`${ROOT}.cloud.result`, { name: tech.name, dataType: meta.dataType })}
        </p>
        <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          {t(`${ROOT}.result.basic`)}
        </p>
      </Section>
    </div>
  )
}
