import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowLeft, ChevronDown, Download, FileSpreadsheet, FileText, Loader2, Play } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { StatusTabs } from '@/shared/components/ui/status-tabs'
import { useDateFormat } from '@/shared/lib/datetime'
import { complianceService } from '../services/compliance-http.service'
import { workState, type Control, type ControlRow, type Framework, type Report } from '../types/compliance.types'
import { ReportOverview, workCounts } from '../components/ReportView'
import { RequirementsView } from '../components/RequirementsView'
import { ControlQueue, type QueueFilter } from '../components/ControlQueue'
import { ControlWorkspace, type RequirementRef } from '../components/ControlWorkspace'
import { ReportPreview } from '../components/ReportPreview'
import { ScoreHistory } from '../components/ScoreHistory'
import { buildAssessmentCsv, saveText } from '../lib/report-export'

type Tab = 'overview' | 'requirements' | 'controls' | 'history'
const TABS: Tab[] = ['overview', 'requirements', 'controls', 'history']

/**
 * A framework as a piece of work: the overview says where it stands, the
 * requirements and controls views are where it is assessed, and the panel on
 * the right is where one control is read, judged and given its evidence.
 */
export function FrameworkReportPage() {
  const { key = '' } = useParams<{ key: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const df = useDateFormat()
  const [params, setParams] = useSearchParams()
  const [report, setReport] = useState<Report | null>(null)
  const [framework, setFramework] = useState<Framework | null>(null)
  const [library, setLibrary] = useState<Map<string, Control>>(new Map())
  const [libraryLoading, setLibraryLoading] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [running, setRunning] = useState(false)
  const [preview, setPreview] = useState(false)
  const [queue, setQueue] = useState<string[]>([])
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all')
  const [focusSection, setFocusSection] = useState<string | undefined>()

  // Tab and open control live in the address, so a link or a reload lands on
  // the same control.
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'overview'
  const selectedId = params.get('control') ?? undefined
  const setTab = (next: Tab, control?: string) => {
    const p = new URLSearchParams(params)
    p.set('tab', next)
    if (control) p.set('control', control)
    else if (next === 'overview' || next === 'history') p.delete('control')
    setParams(p, { replace: true })
  }
  const select = (id?: string) => {
    const p = new URLSearchParams(params)
    if (id) p.set('control', id)
    else p.delete('control')
    setParams(p, { replace: true })
  }

  const load = useCallback(() => {
    if (!key) return
    setLoading(true)
    setError(false)
    // Reads the standing report; it does not re-run the framework. Running is
    // an explicit action, because a run rewrites what a person may have edited.
    complianceService
      .getReport(key)
      .then(setReport)
      .catch(() => setError(true))
      .finally(() => setLoading(false))
    complianceService
      .getFramework(key)
      .then(setFramework)
      .catch(() => setFramework(null))
  }, [key])
  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    // The whole library at once: statements for the panel, families for the
    // filters, and search over the text, without a request per click.
    complianceService
      .listControls()
      .then((cs) => setLibrary(new Map((cs ?? []).map((c) => [c.id, c]))))
      .catch(() => setLibrary(new Map()))
      .finally(() => setLibraryLoading(false))
  }, [])

  const run = async () => {
    setRunning(true)
    try {
      setReport(await complianceService.evaluate(key))
      toast.success(t('compliance.work.evaluated'))
    } catch {
      toast.error(t('compliance.runError'))
    } finally {
      setRunning(false)
    }
  }

  /** Requirements each control answers, for the panel and the queue's count column. */
  const reqIndex = useMemo(() => {
    const m = new Map<string, RequirementRef[]>()
    for (const sec of report?.sections ?? [])
      for (const req of sec.requirements ?? [])
        for (const cid of req.controlIds ?? []) {
          const list = m.get(cid) ?? []
          list.push({ ...req, sectionName: sec.name })
          m.set(cid, list)
        }
    return m
  }, [report])
  const reqCount = useMemo(() => new Map([...reqIndex.entries()].map(([k, v]) => [k, v.length])), [reqIndex])

  const row = useMemo(() => report?.controls?.find((c) => c.controlId === selectedId), [report, selectedId])
  const pos = row ? queue.indexOf(row.controlId) : -1

  // Opened from a link, the queue is the whole framework in id order.
  const fallbackQueue = useRef<string[]>([])
  useEffect(() => {
    fallbackQueue.current = (report?.controls ?? []).map((c) => c.controlId).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    if (selectedId && queue.length === 0) setQueue(fallbackQueue.current)
  }, [report, selectedId, queue.length])

  const openControl = (r: ControlRow, list: ControlRow[], inTab?: Tab) => {
    setQueue(list.map((c) => c.controlId))
    if (inTab && inTab !== tab) setTab(inTab, r.controlId)
    else select(r.controlId)
  }

  const exportCsv = () => {
    if (!report) return
    const csv = buildAssessmentCsv(report, library, {
      status: (s) => (s ? t(`compliance.status.${s}` as 'compliance.status.COMPLIANT') : ''),
      manual: t('compliance.work.manual'),
      automatic: t('compliance.work.automatic'),
      headers: [
        t('compliance.export.col.section'),
        t('compliance.export.col.requirementId'),
        t('compliance.export.col.requirement'),
        t('compliance.export.col.requirementStatus'),
        t('compliance.export.col.controlId'),
        t('compliance.export.col.control'),
        t('compliance.export.col.family'),
        t('compliance.export.col.type'),
        t('compliance.export.col.status'),
        t('compliance.export.col.engineStatus'),
        t('compliance.export.col.measured'),
        t('compliance.export.col.note'),
        t('compliance.export.col.files'),
        t('compliance.export.col.by'),
        t('compliance.export.col.at'),
      ],
    })
    const day = new Date().toISOString().slice(0, 10)
    saveText(csv, `${(report.frameworkName || key).replace(/[^A-Za-z0-9]+/g, '_')}_assessment_${day}.csv`)
  }

  const counts = report ? workCounts(report) : null
  const reqTotal = report?.summary?.total ?? 0
  const description = framework?.description

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-6 pb-5 pt-3">
      <header className="shrink-0">
        <button
          onClick={() => navigate('/compliance')}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft size={13} /> {t('compliance.backToFrameworks')}
        </button>
        <div className="mt-1.5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-3xl">
            <h1 className="text-lg font-semibold leading-tight">{report?.frameworkName || framework?.name || key}</h1>
            {description && <p className="mt-0.5 line-clamp-1 text-[13px] text-muted-foreground" title={description}>{description}</p>}
            {report && (
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                <span>{t('compliance.generatedAt', { date: df.formatDateTime(report.generatedAt) })}</span>
                <span>{t('compliance.window', { from: df.formatDate(report.windowFrom), to: df.formatDate(report.windowTo) })}</span>
                {(report.frameworkSource || framework?.source) && (
                  <span className="max-w-[360px] truncate" title={report.frameworkSource || framework?.source}>
                    {report.frameworkSource || framework?.source}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void run()} disabled={running}>
              {running ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Play size={14} className="mr-1.5" />}
              {t('compliance.run')}
            </Button>
            <ExportMenu disabled={!report} onPdf={() => setPreview(true)} onCsv={exportCsv} />
          </div>
        </div>
      </header>

      {loading && !report ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('compliance.loading')}
        </div>
      ) : !report ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
          {error && <AlertTriangle size={18} className="text-amber-500" />}
          <div className="text-base font-medium text-foreground">{t('compliance.noReportYet')}</div>
          <p className="max-w-md text-[13px]">{t('compliance.work.firstRunHint')}</p>
          <Button size="sm" onClick={() => void run()} disabled={running}>
            {running ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Play size={14} className="mr-1.5" />}
            {t('compliance.run')}
          </Button>
        </div>
      ) : (
        <>
          <div className="mt-3 shrink-0">
            <StatusTabs<Tab>
              current={tab}
              onChange={(id) => setTab(id)}
              tabs={[
                { id: 'overview', label: t('compliance.tabs.overview') },
                { id: 'requirements', label: t('compliance.tabs.requirements'), count: reqTotal },
                { id: 'controls', label: t('compliance.tabs.controls'), count: counts?.total },
                { id: 'history', label: t('compliance.tabs.history') },
              ]}
            />
          </div>

          <div className="mt-3 min-h-0 flex-1">
            {tab === 'overview' ? (
              <div className="h-full overflow-y-auto pb-2 pr-1">
                <ReportOverview
                  report={report}
                  onOpenControl={(r, list) => openControl(r, list, 'controls')}
                  onShowQueue={(state) => {
                    setQueueFilter(state)
                    // "Start review" opens the first undecided control, so the
                    // work begins with one click and continues with "Save and next".
                    if (state === 'review') {
                      const list = sortRows((report.controls ?? []).filter((c) => workState(c) === 'review'))
                      if (list[0]) return openControl(list[0], list, 'controls')
                    }
                    setTab('controls')
                  }}
                  onShowSection={(k) => {
                    setFocusSection(k)
                    setTab('requirements')
                  }}
                />
              </div>
            ) : tab === 'history' ? (
              <div className="h-full overflow-y-auto">
                <ScoreHistory frameworkKey={key} />
              </div>
            ) : (
              <div className={cn('grid h-full min-h-0 grid-cols-[minmax(0,1fr)] gap-4', row && 'lg:grid-cols-[minmax(0,1fr)_minmax(440px,46%)]')}>
                <div className="min-h-0">
                  {tab === 'requirements' ? (
                    <RequirementsView
                      report={report}
                      selectedId={selectedId}
                      focusSection={focusSection}
                      onOpenControl={(r, list) => openControl(r, list)}
                    />
                  ) : (
                    <ControlQueue
                      report={report}
                      library={library}
                      requirementCount={reqCount}
                      selectedId={selectedId}
                      compact={Boolean(row)}
                      filter={queueFilter}
                      onFilter={setQueueFilter}
                      onOpenControl={(r, list) => openControl(r, list)}
                    />
                  )}
                </div>
                {row && (
                  <div className="fixed inset-0 z-50 bg-background p-2 lg:static lg:z-auto lg:min-h-0 lg:bg-transparent lg:p-0">
                    <ControlWorkspace
                      frameworkKey={key}
                      row={row}
                      control={library.get(row.controlId)}
                      controlLoading={libraryLoading}
                      requirements={reqIndex.get(row.controlId) ?? []}
                      position={pos >= 0 ? { index: pos, total: queue.length } : undefined}
                      onPrev={pos > 0 ? () => select(queue[pos - 1]) : undefined}
                      onNext={pos >= 0 && pos < queue.length - 1 ? () => select(queue[pos + 1]) : undefined}
                      onClose={() => select(undefined)}
                      onChanged={setReport}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {preview && report && <ReportPreview frameworkKey={key} frameworkName={report.frameworkName} onClose={() => setPreview(false)} />}
    </div>
  )
}

const sortRows = (rows: ControlRow[]) => [...rows].sort((a, b) => a.controlId.localeCompare(b.controlId, undefined, { numeric: true }))

function ExportMenu({ disabled, onPdf, onCsv }: { disabled: boolean; onPdf: () => void; onCsv: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const item = (icon: React.ReactNode, title: string, sub: string, action: () => void) => (
    <button
      onClick={() => {
        setOpen(false)
        action()
      }}
      className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-muted"
    >
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <span>
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-[11px] text-muted-foreground">{sub}</span>
      </span>
    </button>
  )
  return (
    <div ref={ref} className="relative">
      <Button size="sm" onClick={() => setOpen((v) => !v)} disabled={disabled}>
        <Download size={14} className="mr-1.5" />
        {t('compliance.export.button')}
        <ChevronDown size={13} className="ml-1 opacity-80" />
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-lg border border-border bg-popover p-1 shadow-lg">
          {item(<FileText size={15} />, t('compliance.export.pdf'), t('compliance.export.pdfSub'), onPdf)}
          {item(<FileSpreadsheet size={15} />, t('compliance.export.csv'), t('compliance.export.csvSub'), onCsv)}
        </div>
      )}
    </div>
  )
}
