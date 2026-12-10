import { SetupWithAI } from './setup/SetupWithAI'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { FileClassificationGuide } from '@/features/integrations/components/setup/FileClassificationGuide'
import { useNavigate } from 'react-router-dom'
import { ExternalLink, Filter, LayoutDashboard, ListChecks, X } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { useThemeContext } from '@/app/providers/ThemeProvider'
import { Button } from '@/shared/components/ui/button'
import { presetRange } from '@/shared/components/ui/time-range-picker'
import { LogoTile } from '@/features/integrations/components/ui/LogoTile'
import { KIND_META, ingestMeta, categoryLabel } from '@/features/integrations/constants'
import { AgentSetup } from '@/features/integrations/components/setup/AgentSetup'
import { CollectorSetup } from '@/features/integrations/components/setup/collector/CollectorSetup'
import { CloudSetup } from '@/features/integrations/components/setup/cloud/CloudSetup'
import { AWSGuide } from '@/features/integrations/components/setup/cloud/AWSGuide'
import { AzureGuide } from '@/features/integrations/components/setup/cloud/AzureGuide'
import { GcpGuide } from '@/features/integrations/components/setup/cloud/GcpGuide'
import { CrowdStrikeGuide } from '@/features/integrations/components/setup/cloud/CrowdStrikeGuide'
import { M365Guide, O365_GRAPH_FIELDS } from '@/features/integrations/components/setup/collector/collectors/M365Guide'
import { SophosGuide } from '@/features/integrations/components/setup/collector/collectors/SophosGuide'
import { CustomSetup } from '@/features/integrations/components/setup/CustomSetup'
import { IntegrationLevelBadge } from '@/features/integrations/components/IntegrationLevelBadge'
import { TechnologyGuide } from '@/features/integrations/components/setup/TechnologyGuide'
import { Section } from '@/features/integrations/components/ui/Section'
import { getIntegrationDashboardSearch } from '@/features/dashboard/utils/integration-dashboard-routing'
import type { Integration, TechnologyChannel } from '@/features/integrations/types'

const TECHNOLOGY_DASHBOARD: Partial<Record<TechnologyChannel, string>> = {
  aws: 'Amazon Web Services',
  azure: 'microsoft-azure',
  gcp: 'gcp-activity',
  netflow: 'Network Traffic',
  'windows-agent': 'windows',
  'linux-agent': 'linux',
}

const isAWS = (name: string) =>
  (name ?? '').toLowerCase().replace(/\s/g, '').includes('aws')

const isAzure = (name: string) =>
  (name ?? '').toLowerCase().replace(/\s/g, '').includes('azure')

const isM365 = (i: Integration) => (i.moduleName ?? '').toUpperCase() === 'O365'
const isO365Graph = (i: Integration) => (i.moduleName ?? '').toUpperCase() === 'O365_GRAPH'

const isGCP = (i: Integration) => {
  const n = (i.name ?? '').toLowerCase()
  return (
    (i.moduleName ?? '').toUpperCase() === 'GCP' ||
    n.includes('google') ||
    n.includes('gcp') ||
    n.includes('pubsub')
  )
}

// CrowdStrike is an API puller (xdr/plugin) with tenant config, not a collector —
// it gets its own guide even though its technology category lands in the
// collectors group.
const isCrowdStrike = (i: Integration) =>
  (i.moduleName ?? '').toUpperCase() === 'CROWDSTRIKE'

const isSophos = (i: Integration) =>
  (i.moduleName ?? '').toUpperCase() === 'SOPHOS'

// Agents (Linux/Windows/macOS) install a daemon on the host. They're keyed by
// ingest type, not technology category, so they get the install guide regardless
// of which category group they land in.
const isAgent = (i: Integration) => (i.ingestType ?? '').toLowerCase() === 'agent'

// Custom integrations are identified by is_system = false (NOT by a category — they
// carry a real technology category). They always use the Forwarder-based custom
// guide regardless of which category/group they land in.
const isCustom = (i: Integration) => i.systemOwner === false

interface IntegrationDrawerProps {
  integration: Integration
  dataTypes:string[]
  onClose: () => void
  /** Switches the drawer to another catalog integration, by module name. */
  onOpenIntegration?: (moduleName: string) => void
}

export function IntegrationDrawer({ integration: i, onClose, dataTypes, onOpenIntegration }: IntegrationDrawerProps) {
  const { t } = useTranslation()
  const { theme } = useThemeContext()
  const navigate = useNavigate()
  const [logFilterValue, setLogFilterValue] = useState('')
  const km = KIND_META[i.kind]
  const logo = theme === 'dark' && i.logoDark ? i.logoDark : i.logo
  const isCollectorGroup = km?.group === 'collectors'
  // Deep-link to the rules/pipelines pages pre-filtered by this integration's dataType.
  const dtQuery = i.dataType ? `?dataType=${encodeURIComponent(i.dataType)}` : ''
  const rulesHref = `/alerting-rules${dtQuery}`
  const filtersHref = `/pipelines${dtQuery}`

  useEffect(() => {
    setLogFilterValue('')
  }, [i.id])

  const viewEvents = () => {
    const sourceFilter = i.logFilterField && logFilterValue.trim()
      ? [{ field: i.logFilterField, operator: 'IS_ONE_OF_TERMS' as const, value: [logFilterValue.trim()] }]
      : []
    navigate('/log-explorer', {
      state: {
        dashboardSearch: {
          dataset: 'logs',
          dataType: i.dataType,
          filters: [...(i.logFilters ?? []), ...sourceFilter],
          range: presetRange('24h'),
        },
      },
    })
  }

  // A technology card shares its channel's data type, so it opens that
  // channel's shipped dashboard; syslog and JSON input ship none.
  const dashboardSearch = i.technology ? TECHNOLOGY_DASHBOARD[i.technology.channel] : getIntegrationDashboardSearch(i)

  const openDashboard = () => {
    navigate('/dashboards/list', {
      state: { integrationDashboardSearch: dashboardSearch },
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex w-full max-w-[820px] flex-col overflow-hidden border-l border-border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="border-b border-border px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <LogoTile src={logo} alt={i.name} darkInvert={i.darkInvert} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  {i.category && <span>{categoryLabel(i.category)}</span>}
                  {i.category && i.ingestType && <span>·</span>}
                  {i.ingestType && (
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ring-1',
                        ingestMeta(i.ingestType).pill,
                      )}
                    >
                      {ingestMeta(i.ingestType).label}
                    </span>
                  )}
                  <IntegrationLevelBadge integration={i} />
                </div>
                <h2 className="mt-0.5 truncate text-xl font-semibold">{i.name}</h2>
                {i.rate ? (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      <span className="font-mono">{i.rate}</span> {t('integrations.drawer.eventsRate', { rate: i.rate, count: i.events24h ?? 0 })}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
            <button
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>

          { dataTypes.includes(i.dataType ?? '') && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {dashboardSearch && (
              <Button size="sm" variant="outline" onClick={openDashboard}>
                <LayoutDashboard size={13} className="mr-1.5" />
                {t('integrations.drawer.openDashboard')}
              </Button>
            )}
            {i.logFilterField && (
              <input
                value={logFilterValue}
                onChange={(event) => setLogFilterValue(event.target.value)}
                aria-label={t(`integrations.drawer.logFilter.${i.logFilterField === 'dataSource' ? 'senderLabel' : 'exporterLabel'}`)}
                placeholder={t(`integrations.drawer.logFilter.${i.logFilterField === 'dataSource' ? 'sender' : 'exporter'}`)}
                className="h-9 min-w-40 rounded-md border border-border bg-background px-3 text-xs text-foreground"
              />
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={viewEvents}
              disabled={!!i.logFilterField && !logFilterValue.trim()}
            >
              <ExternalLink size={13} className="mr-1.5" />
              {t('datasources.drawer.viewLogs')}
            </Button>
            {/* A technology card shares its channel's data type, whose rules
                are not about this product, so it offers no rules shortcut. */}
            {!i.technology && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => navigate(rulesHref)}
              >
                <ListChecks size={13} className="mr-1.5" />
                {t('integrations.drawer.manageRules')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className={i.technology ? 'ml-auto' : undefined}
              onClick={() => navigate(filtersHref)}
            >
              <Filter size={13} className="mr-1.5" />
              {t('integrations.drawer.manageFilters')}
            </Button>
          </div>
          )
          }
        </header>

        {/* The setup guide is how an integration gets configured, so it cannot be
            gated on being configured already — that had no way out once the
            enable switch was removed. */}
        <div className="flex-1 overflow-y-auto bg-muted/20 p-6">
          {i.technology ? (
            <TechnologyGuide key={i.id} integration={i} onOpenIntegration={onOpenIntegration} />
          ) : (
          <>
              {!isCustom(i) && <div className="mb-4"><SetupWithAI key={i.id} integration={i} /></div>}
              {isCustom(i) && <CustomSetup integration={i} />}
              {!isCustom(i) && isAgent(i) && i.guideChannel && <CollectorSetup integration={i} />}
              {!isCustom(i) && isAgent(i) && !i.guideChannel && i.moduleName=='FILE_CLASSIFICATION' && (
                <FileClassificationGuide />
              )}
              {!isCustom(i) && isAgent(i) && !i.guideChannel &&
                 i.moduleName!='FILE_CLASSIFICATION' &&
                (
                <>
                  <AgentSetup integration={i} />
                  {i.guideSetting && (
                    <Section title={i.name}>
                      <p className="text-sm text-foreground/90">{i.guideSetting}</p>
                    </Section>
                  )}
                </>
              )}
              {!isCustom(i) && i.kind === 'cloud' && isAWS(i.name) && <AWSGuide integration={i} />}
              {!isCustom(i) && i.kind === 'cloud' && isAzure(i.name) && <AzureGuide integration={i} />}
              {!isCustom(i) && i.kind === 'cloud' && isGCP(i) && <GcpGuide integration={i} />}
              {!isCustom(i) && i.kind === 'cloud' && isO365Graph(i) && (
                <M365Guide module={i} fields={O365_GRAPH_FIELDS} variant="graph" />
              )}
              {!isCustom(i) && i.kind === 'cloud' && isM365(i) && <M365Guide module={i} />}
              {!isCustom(i) && i.kind === 'cloud' && !isAWS(i.name) && !isAzure(i.name) && !isGCP(i) && !isM365(i) && !isO365Graph(i) && <CloudSetup integration={i} />}
              {!isCustom(i) && isCrowdStrike(i) && <CrowdStrikeGuide integration={i} />}
              {!isCustom(i) && isSophos(i) && <SophosGuide module={i} />}
              {!isCustom(i) && isCollectorGroup && !isCrowdStrike(i) && !isSophos(i) && !isAgent(i) && <CollectorSetup integration={i} />}
          </>
          )}
        </div>
      </div>
    </div>
  )
}
