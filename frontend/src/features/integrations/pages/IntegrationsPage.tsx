import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Loader2, Pencil, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/input'
import { useIntegrations } from '@/features/integrations/hooks/useIntegrations'
import { IntegrationsHeader } from '@/features/integrations/components/IntegrationsHeader'
import { IntegrationCard } from '@/features/integrations/components/IntegrationCard'
import { IntegrationDrawer } from '@/features/integrations/components/IntegrationDrawer'
import { AddCustomIntegrationCard } from '@/features/integrations/components/AddCustomIntegrationCard'
import { InfiniteScrollSentinel } from '@/shared/components/ui/infinite-scroll'
import { CreateIntegrationDrawer } from '@/features/integrations/components/CreateIntegrationDrawer'
import { KIND_META, categoryLabel } from '@/features/integrations/constants'
import { SYSTEM_MODULES } from '@/features/integrations/constants/systemModules'
import { BUILTIN_ALIASES } from '@/features/integrations/constants/systemModules'
import { technologyToIntegration } from '@/features/integrations/utils/technologyIntegration'
import { useAvailableDataTypes } from '@/features/log-explorer/services/useAvailableDataTypes'
import type {
  Integration,
  DeployKind,
  CreateIntegrationRequest,
  IntegrationResponse,
  IntegrationType,
} from '@/features/integrations/types'

const LOGO = (slug: string) => {
  if(!slug || slug ==''){
    return ''
  }
  if(slug.startsWith('http')){
    return slug
  }
  return `/integrations/${slug}`
}


function displayModuleName(moduleName: string): string {
  return moduleName
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function mapModuleToIntegration(module: IntegrationResponse, t: TFunction): Integration {
  if (module.technology) {
    const card = technologyToIntegration(
      module.technology,
      t,
      module.id,
      module.configured ? 'configured' : 'available',
    )
    const aliases = BUILTIN_ALIASES[module.name]
    return { ...card, guideOnly: true, aliases: aliases ?? card.aliases, type: module.type }
  }
  const isSystem = module.systemOwner
  // System integrations: icon, description and category are owned by the frontend
  // (per-theme icons + i18n). Custom ones keep using the catalog row's own icon
  // and description, and group under 'custom'.
  const meta = isSystem ? SYSTEM_MODULES[module.name] : undefined
  const category = meta?.category ?? 'custom'

  // Map the category to a known DeployKind; anything unknown falls back to
  // 'other' (Collector group) so a new integration never breaks the grid.
  const kind: DeployKind = (category in KIND_META ? category : 'other') as DeployKind

  const description = isSystem
    ? t(`integrations.modules.${module.name}`, { defaultValue: module.description || '' })
    : module.description || ''
  // Resolve the logo + optional dark variant:
  //  - system module        → frontend-owned per-theme asset,
  //  - custom with an icon   → the user-provided icon (no dark variant),
  //  - custom without an icon → the generic custom.svg fallback (+ dark variant).
  let logo: string
  let logoDark: string | undefined
  if (meta) {
    logo = LOGO(meta.icon)
    logoDark = meta.iconDark ? LOGO(meta.iconDark) : undefined
  } else if (module.icon) {
    logo = LOGO(module.icon)
  } else {
    logo = LOGO('custom.svg')
    logoDark = LOGO('custom-dark.svg')
  }

  return {
    id: module.id,
    name: isSystem
      ? t(`integrations.modules.${module.name}.name`, { defaultValue: meta?.displayName ?? displayModuleName(module.name) })
      : displayModuleName(module.name),
    moduleName: module.name,
    dataType: module.dataType,
    ingestType: module.ingestType,
    type: module.type,
    kind,
    systemOwner: isSystem,
    status: module.configured ? 'configured' : 'available',
    description,
    category,
    logo,
    logoDark,
    darkInvert: false,
    aliases: isSystem ? BUILTIN_ALIASES[module.name] : undefined,
    events24h: undefined,
    rate: undefined,
  }
}


// Pinned order for the three OS agents so they always lead the grid.
const AGENT_ORDER = ['WINDOWS_AGENT', 'LINUX_AGENT', 'MACOS']

// Grid sort key (lower comes first): OS agents in their pinned order, then the
// Advanced system integrations, the Basic ones, the technology cards, and the
// custom integrations last (just before the "+ Create" card).
function sortRank(i: Integration): number {
  const agentIdx = AGENT_ORDER.indexOf((i.moduleName ?? '').toUpperCase())
  if (agentIdx !== -1) return agentIdx
  const base = AGENT_ORDER.length
  if (i.technology) return base + 2
  if (!i.systemOwner) return base + 3
  return i.type === 'advanced' ? base : base + 1
}

// Delete affordance overlaid on custom integration cards. Sibling of the card
// button (not nested) to keep valid markup; stops propagation so it never opens
// the drawer.
function CustomDeleteButton({ onConfirm, pending }: { onConfirm: () => void; pending: boolean }) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState(false)

  if (confirm) {
    return (
      <div
        className="absolute inset-x-2 top-2 z-10 flex items-center gap-1.5 rounded-md border border-red-500/30 bg-card/95 p-1.5 shadow-md backdrop-blur"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="flex-1 px-1 text-left text-[11px] text-muted-foreground">{t('integrations.delete.confirm')}</span>
        <button
          onClick={(e) => { e.stopPropagation(); onConfirm() }}
          disabled={pending}
          className="rounded bg-red-500 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-600 disabled:opacity-60"
        >
          {t('integrations.delete.yes')}
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); setConfirm(false) }}
          className="rounded border border-border px-2 py-1 text-[11px] hover:bg-muted"
        >
          {t('integrations.delete.no')}
        </button>
      </div>
    )
  }
  return (
    <button
      onClick={(e) => { e.stopPropagation(); setConfirm(true) }}
      title={t('integrations.delete.title')}
      className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-card/80 text-muted-foreground opacity-0 ring-1 ring-border backdrop-blur transition-opacity hover:bg-red-500/10 hover:text-red-500 group-hover/card:opacity-100"
    >
      <Trash2 size={13} />
    </button>
  )
}

// Edit affordance overlaid on custom integration cards (sibling of the card
// button, left of the delete button). Opens the drawer in edit mode.
function CustomEditButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick() }}
      title={t('integrations.edit.title')}
      className="absolute right-11 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-card/80 text-muted-foreground opacity-0 ring-1 ring-border backdrop-blur transition-opacity hover:bg-primary/10 hover:text-primary group-hover/card:opacity-100"
    >
      <Pencil size={13} />
    </button>
  )
}

export function IntegrationsPage() {
  const { t } = useTranslation()
  const integrations = useIntegrations()
  const { typeCounts } = integrations
  const [categoryFilter, setCategoryFilter] = useState('')
  const [customOnly, setCustomOnly] = useState(false)
  const [levelFilter, setLevelFilter] = useState<'' | IntegrationType>('')
  const [search, setSearch] = useState('')
  // Debounced, server-side: the name input filters by nameContains on the
  // backend, so the list query is keyed per search term.
  const [term, setTerm] = useState('')
  useEffect(() => {
    const h = setTimeout(() => setTerm(search.trim()), 300)
    return () => clearTimeout(h)
  }, [search])
  const [open, setOpen] = useState<Integration | null>(null)
  // Scroll parent for the infinite-scroll sentinel — the observer only fires
  // for elements inside this container, so the sentinel must live within it.
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [params, setParams] = useSearchParams()
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<Integration | null>(null)

  const { dataTypes, isReady } = useAvailableDataTypes()

  // The level selector is a server-side filter (type=basic|advanced): the list
  // query is keyed per term + type, so switching it restarts from page 0.
  const listQuery = integrations.integrations(term || undefined, levelFilter || undefined)
  const modules = useMemo(
    () => (listQuery.data ? listQuery.data.pages.flatMap((p) => p.items) : []),
    [listQuery.data],
  )
  // The catalog is large (seeded technology rows), so pages load on scroll.
  const loadMore = () => { void listQuery.fetchNextPage() }
  // Onboarding deep-links ?agent=windows|linux straight to an agent card; make
  // sure the page holding it is loaded before deciding it's missing. Only when
  // unfiltered — a search term may legitimately exclude the agent row.
  const agent = params.get('agent')
  const agentName = agent === 'windows' || agent === 'linux' ? `${agent.toUpperCase()}_AGENT` : null
  useEffect(() => {
    if (
      agentName &&
      !term &&
      !modules.some((m) => m.name === agentName) &&
      listQuery.hasNextPage &&
      !listQuery.isFetchingNextPage
    ) {
      void listQuery.fetchNextPage()
    }
  }, [agentName, term, modules, listQuery.hasNextPage, listQuery.isFetchingNextPage])
  // Catalog integrations from the backend: system modules, the technology cards
  // (their guide payload rides on the row's `technology` field) and the custom
  // ones. All identity, ordering and status is backend-owned.
  const displayList = useMemo(() => {
    return modules.map((module) => mapModuleToIntegration(module, t))
  }, [modules, t])

  // The raw catalog row for the module being edited (for its actual stored icon).
  const editingModule = editing ? modules.find((m) => String(m.id) === editing.id) : undefined
  // Identifiers already taken (excluding the edited module), to reject name collisions.
  const takenModuleNames = modules
    .filter((m) => String(m.id) !== editing?.id)
    .map((m) => m.name.toLowerCase())
  const takenDataTypes = modules
    .filter((m) => String(m.id) !== editing?.id)
    .map((m) => (m.dataType ?? '').toLowerCase())
    .filter(Boolean)

  // Categories present in the grid; they come from the frontend-owned meta,
  // not from the catalog row.
  const categories = useMemo(
    () => Array.from(new Set(displayList.map((i) => i.category))).sort(),
    [displayList]
  )

  const filtered = useMemo(() => {
    return displayList
      .filter((i) => (categoryFilter ? i.category === categoryFilter : true))
      .filter((i) => (customOnly ? !i.systemOwner : true))
      .sort((a, b) => sortRank(a) - sortRank(b) || (a.technology && b.technology ? a.name.localeCompare(b.name) : 0))
  }, [categoryFilter, customOnly, displayList])

  // The drawer reads the live mapped integration (by id) so its status reflects
  // enable/disable toggles immediately after the modules query refetches.
  const requestedAgent = agentName
    ? displayList.find((i) => i.systemOwner && i.moduleName === agentName)
    : null
  const openLive = open ? displayList.find((d) => d.id === open.id) ?? open : requestedAgent
  const closeDrawer = () => {
    setOpen(null)
    if (agent) setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('agent')
      return next
    }, { replace: true })
  }

  return (
    <div className="flex h-full w-full flex-col px-6 pt-6">
      {/* Loading overlay — also while a new list query is in flight (the search
          term or the type filter change the query key, so the old data is gone). */}
      {(integrations.isLoading || listQuery.isLoading || !isReady) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-card/60 backdrop-blur-sm">
          <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span className="text-sm text-muted-foreground">{t('integrations.loading')}</span>
          </div>
        </div>
      )}

      <div className="shrink-0">
        <IntegrationsHeader />
      </div>

      <div className="mt-5 flex shrink-0 flex-wrap items-center gap-2">
        <div className="relative min-w-[300px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('integrations.searchPlaceholder')}
            className="h-10 pl-9"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-10 rounded-md border border-border bg-background px-3 text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <option value="">{t('integrations.allCategories')}</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </select>
        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value as '' | IntegrationType)}
          aria-label={t('integrations.level.filter')}
          className="h-10 rounded-md border border-border bg-background px-3 text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <option value="">{t('integrations.level.all')}</option>
          <option value="advanced">{t('integrations.level.advancedCount', { count: typeCounts.data?.advanced ?? 0 })}</option>
          <option value="basic">{t('integrations.level.basicCount', { count: typeCounts.data?.basic ?? 0 })}</option>
        </select>
        <button
          onClick={() => setCustomOnly((v) => !v)}
          className={cn(
            'flex h-10 items-center gap-2 rounded-md border px-3 text-sm transition-colors',
            customOnly
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {t('integrations.customOnly')}
        </button>
      </div>

      <div ref={scrollRef} className="-mx-6 mt-5 min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
          {filtered.map((i) => (
            <div key={i.id} className="group/card relative">
              <IntegrationCard integration={i} onOpen={() => setOpen(i)} />
              {!i.systemOwner && (
                <CustomEditButton onClick={() => setEditing(i)} />
              )}
              {!i.systemOwner && (
                <CustomDeleteButton
                  pending={integrations.deleteIntegration.isPending}
                  onConfirm={() =>
                    integrations.deleteIntegration.mutate(i.id, {
                      onSuccess: () => toast.success(t('integrations.delete.deleted')),
                      onError: () => toast.error(t('integrations.delete.error')),
                    })
                  }
                />
              )}
            </div>
          ))}
          <AddCustomIntegrationCard onClick={() => setCreateDrawerOpen(true)} />
          {filtered.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
              {t('integrations.noMatch')}
            </div>
          )}
        </div>

        {listQuery.hasNextPage && (
          <InfiniteScrollSentinel
            onReach={loadMore}
            hasMore={!!listQuery.hasNextPage}
            loading={listQuery.isFetchingNextPage}
            rootMargin="600px"
          />
        )}
      </div>

      {openLive && (
        <IntegrationDrawer
          dataTypes={dataTypes}
          integration={openLive}
          onClose={closeDrawer}
          onOpenIntegration={(moduleName) => {
            const target = displayList.find((d) => d.moduleName === moduleName)
            if (target) setOpen(target)
          }}
        />
      )}

      <CreateIntegrationDrawer
        open={createDrawerOpen || !!editing}
        editing={
          editing
            ? {
                id: editing.id,
                prettyName: editing.name,
                description: editing.description,
                currentIcon: editingModule?.icon || undefined,
              }
            : null
        }
        onClose={() => {
          setCreateDrawerOpen(false)
          setEditing(null)
        }}
        takenModuleNames={takenModuleNames}
        takenDataTypes={takenDataTypes}
        isSubmitting={editing ? integrations.updateIntegration.isPending : integrations.createIntegration.isPending}
        onSubmit={async (data: CreateIntegrationRequest) => {
          if (editing) {
            await integrations.updateIntegration.mutateAsync({
              id: editing.id,
              data: { description: data.description, icon: data.icon },
            })
            setEditing(null)
            toast.success(t('integrations.toast.updated'))
          } else {
            await integrations.createIntegration.mutateAsync(data)
            setCreateDrawerOpen(false)
            toast.success(t('integrations.toast.created'))
          }
        }}
      />
    </div>
  )
}
