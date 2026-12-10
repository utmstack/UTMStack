import { useAuth } from '@/features/auth/services/auth.context'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSocAi, useSocAiFocus } from '@/features/soc-ai'
import { alertFocus } from '@/features/alerts/lib/alert-focus'
import { useAlertCount } from '@/features/alerts/hooks/use-alert-count'
import { buildScene, type Party, tsMs } from '../model'
import { openingScenes } from '../opening-scenes'
import { Stage } from '../components/Stage'
import { AlertActions } from '../components/AlertActions'
import { Timeline } from '../components/Timeline'
import { Header } from '../components/Header'
import { LeftSidebar } from '../components/LeftSidebar'
import { RightSidebar } from '../components/RightSidebar'
import { LiveOpsDataContext } from '../liveops-data'
import { useLiveOpsAlerts } from '../hooks/useLiveOpsAlerts'
import {NEW_ALERT_NOTIFICATION_INDEX, alertNotificationHandler} from '@/shared/lib/regular_alerts_count_handler'
import '../liveops.css'

// Where the floating pieces sit (px).
const EDGE = 12
const TOP = 62
const LEFT_W = 250
const RIGHT_W = 300
/** The scene never gets narrower than this, so its labels stay readable; a side panel folds instead. */
const MIN_SCENE = 620

/** Width and height of an element, kept up to date. */
function useSize<T extends HTMLElement>() {
  const [element, ref] = useState<T | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!element) return
    const update = () => {
      const {width,height} = element.getBoundingClientRect()
      setSize(previous => previous.width === width && previous.height === height ? previous : {width,height})
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [ref, size] as const
}

export function LiveOpsPage() {
  const {tenantId} = useAuth()
  const instance = useCurrentInstanceId()
  return <LiveOpsWall key={JSON.stringify([tenantId,instance])}/>
}

function LiveOpsWall() {
  const { t } = useTranslation()
  const soc = useSocAi()
  const [following, setFollowing] = useState(true)
  const [openingStep, setOpeningStep] = useState<number | null>(0)
  const data = useLiveOpsAlerts(following && openingStep === null)
  const { alerts, total, page, loading, error } = data
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [party, setParty] = useState<Party | null>(null)
  const rightScrollRef = useRef<HTMLDivElement | null>(null)
  const [run, setRun] = useState(0)
  const [replaying, setReplaying] = useState(false)
  const [leftPref, setLeftPref] = useState<boolean | null>(null)
  const [rightPref, setRightPref] = useState<boolean | null>(null)
  const [lastOpened, setLastOpened] = useState<'left' | 'right'>('right')
  const prefWidth = useRef(0)
  const [wallRef, wall] = useSize<HTMLDivElement>()
  const [timelineRef, timelineSize] = useSize<HTMLDivElement>()


  const alert_ctx = useAlertCount()

  useEffect(() => {
    alert_ctx.removeHandler(NEW_ALERT_NOTIFICATION_INDEX)
    return () => {
      alert_ctx.registerHandler(alertNotificationHandler, NEW_ALERT_NOTIFICATION_INDEX)
    }
  }, [])


  const list = useMemo(() => [...(alerts ?? [])].sort((a, b) => tsMs(b['@timestamp']) - tsMs(a['@timestamp'])), [alerts])
  const highlights = useMemo(() => openingScenes(list), [list])
  const openingAlert = openingStep !== null ? highlights[openingStep] : undefined
  const hasHighlights = highlights.length > 1 || highlights[0]?.id !== list[0]?.id
  useEffect(() => {
    if (error || (alerts && !hasHighlights)) setOpeningStep(null)
  }, [alerts, error, hasHighlights])
  const sidebarAlerts = useMemo(() => {
    if (!openingAlert) return list
    const highlighted = new Set(highlights.map(a => a.id))
    return [...highlights, ...list.filter(a => !highlighted.has(a.id))]
  }, [list, highlights, openingAlert])
  const windowAlerts = list
  const alert = list.find(a => a.id === selectedId) ?? openingAlert ?? (replaying ? list[list.length - 1] : list[0])
  const scene = useMemo(() => (alert ? buildScene(alert, t) : null), [alert, t])

  useSocAiFocus(useMemo(() => (alert ? alertFocus(alert) : null), [alert]))

  useEffect(() => {
    setParty(null)
  }, [alert?.id])

  function setLeft(open: boolean) {
    setLeftPref(open)
    prefWidth.current = wall.width
    if (open) setLastOpened('left')
  }

  function setRight(open: boolean) {
    setRightPref(open)
    prefWidth.current = wall.width
    if (open) setLastOpened('right')
  }

  const openRight = () => setRight(true)

  function show(id: string) {
    setOpeningStep(null)
    setFollowing(false)
    setReplaying(false)
    setSelectedId(id)
    if (id === alert?.id) setRun((r) => r + 1)
  }

  function inspect() {
    setOpeningStep(null)
    if (alert) setSelectedId(alert.id)
    setFollowing(false)
    setReplaying(false)
  }

  function selectParty(p: Party) {
    inspect()
    setParty(p)
    openRight()
  }

  function live() {
    setOpeningStep(null)
    setReplaying(false)
    setFollowing(true)
    setSelectedId(null)
    data.goPage(0,true)
  }

  function ask(q: string) {
    inspect()
    soc.submit(q, { openPanel: true })
  }

  function onSceneEnded() {
    if (openingAlert && openingStep !== null) {
      if (openingStep + 1 < highlights.length) setOpeningStep(openingStep + 1)
      else live()
      return
    }
    if (!replaying || !alert) return
    const i = windowAlerts.findIndex((a:any) => a.id === alert.id)
    const next = windowAlerts[i - 1]
    if (next) setSelectedId(next.id)
    else if (page > 0) data.goPage(page - 1)
    else setReplaying(false)
  }

  function goPage(p: number) {
    setOpeningStep(null)
    setSelectedId(null)
    setFollowing(false)
    data.goPage(p)
    setReplaying(false)
  }

  useEffect(() => {
    if (Math.abs(wall.width - prefWidth.current) > 200) {
      setLeftPref(null)
      setRightPref(null)
    }
  }, [wall.width])
  const rightW = RIGHT_W
  const sceneWidth = (l: boolean, r: boolean) => wall.width - (l ? 2 * EDGE + LEFT_W : 64) - (r ? 2 * EDGE + rightW : 64)

  const fits = (l: boolean, r: boolean) => wall.width === 0 || sceneWidth(l, r) >= MIN_SCENE
  let rightOpen = rightPref ?? fits(false, true)
  let leftOpen = leftPref ?? fits(true, rightOpen)
  // Both panels do not fit next to a usable scene: the one opened last stays.
  if (wall.width > 0 && leftOpen && rightOpen && sceneWidth(true, true) < MIN_SCENE) {
    if (lastOpened === 'left') rightOpen = false
    else leftOpen = false
  }
  // A lone panel that would still leave too little room floats over the scene instead of pushing it.
  const roomFor = wall.width === 0 || sceneWidth(leftOpen, rightOpen) >= MIN_SCENE
  const bottom = EDGE + (timelineSize.height || 104) + 10
  const narrow = wall.width > 0 && wall.width < MIN_SCENE
  const area = {
    top: narrow ? TOP + 44 : TOP,
    bottom,
    left: leftOpen && roomFor ? EDGE + LEFT_W + EDGE : narrow ? EDGE : 54,
    right: rightOpen && roomFor ? EDGE + rightW + EDGE : narrow ? EDGE : 54,
  }
  const panelBox = { top: TOP, bottom }

  const ctx = {
    ...data,
    alerts: windowAlerts,
    setWin: (win: typeof data.win) => {
      setOpeningStep(null)
      data.setWin(win)
    },
  }

  if (!alerts) {
    return (
      <div ref={wallRef} className="lo-wall @container relative h-full min-h-[560px] overflow-hidden text-foreground">
        <div className="absolute inset-0 flex items-center justify-center">
          {error ? <span className="flex items-center gap-2 text-red-600 dark:text-red-400"><AlertTriangle size={14} /> {t('liveOps.error', { msg: error })}</span> : (
            <span className="flex flex-col items-center gap-2.5">
              <Loader2 size={36} className="animate-spin text-primary" />
              <span className="text-[12px] font-medium text-muted-foreground">{t('liveOps.loading')}</span>
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <LiveOpsDataContext.Provider value={ctx}>
      <div ref={wallRef} className="lo-wall @container relative h-full min-h-[560px] overflow-hidden text-foreground">
        {alert && scene ? (
          <Stage key={`${alert.id}:${run}`} alert={alert} scene={scene} area={area} selectedParty={party?.id} onSelectParty={selectParty} onEnded={onSceneEnded} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{t('liveOps.empty')}</div>
        )}

        {/* Refetch in flight (window change): show it on the canvas even when it is empty. */}
        {loading && (
          <div className="absolute z-10 flex flex-col items-center justify-center gap-2.5" style={area}>
            <Loader2 size={36} className="animate-spin text-primary" />
          </div>
        )}

        {error && <div role="status" className="lo-panel absolute left-1/2 top-12 z-30 -translate-x-1/2 rounded px-3 py-1 text-sm">{t('liveOps.error',{msg:error})}</div>}
        {/* Header */}
        <Header
          highlights={!!openingAlert && hasHighlights}
          replaying={replaying}
          following={following && page === 0}
          newCount={alert_ctx.newCount}
          list={list}
          total={total}
          onNewAlerts={() => {
            live()
            rightScrollRef.current?.scrollTo({ top: 0 })
          }}
        />

        {/* Incoming alerts (floating, folds away) */}
        <LeftSidebar
          list={sidebarAlerts}
          open={leftOpen}
          panelBox={panelBox}
          collapsedStyle={{ top: TOP, left: EDGE }}
          width={LEFT_W}
          selectedId={alert?.id ?? null}
          onShow={show}
          onOpen={() => setLeft(true)}
          onClose={() => setLeft(false)}
        />

        {/* Details (floating, folds away) */}
        <RightSidebar
          open={rightOpen}
          panelBox={panelBox}
          collapsedStyle={{ top: TOP, right: EDGE }}
          width={rightW}
          alert={alert}
          scene={scene}
          selectedParty={party?.id ?? null}
          onAsk={ask}
          onSelect={selectParty}
          onInspect={inspect}
          onOpen={openRight}
          onClose={() => setRight(false)}
          scrollRef={rightScrollRef}
        />

        {/* Timeline (floating) */}
        <div ref={timelineRef} className="absolute z-20" style={{ left: EDGE, right: EDGE, bottom: EDGE }}>
          {scene && alert && <AlertActions key={alert.id} alert={alert} scene={scene} onInspect={inspect} />}
          <Timeline
            t={t}
            selectedId={alert?.id ?? null}
            live={following && page === 0 && !(openingAlert && hasHighlights)}
            onPage={goPage}
            onSelect={show}
            onLive={live}
            replaying={replaying}
            onReplay={() => {
              setOpeningStep(null)
              if (replaying) {
                setReplaying(false)
                return
              }
              const first = [...windowAlerts].sort((a:any,b:any) => String(a['@timestamp'] ?? '').localeCompare(String(b['@timestamp'] ?? '')))[0]
              if (first) {
                setFollowing(false)
                setRun(r=>r+1)
                setReplaying(true)
                setSelectedId(first.id)
              }
            }}
          />
        </div>
      </div>
    </LiveOpsDataContext.Provider>
  )
}
