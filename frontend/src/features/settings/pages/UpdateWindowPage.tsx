import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { useAuth } from '@/features/auth/services/auth.context'
import { updateWindowHttpService } from '../services/update-window-http.service'
import type { MaintenanceWindowInput } from '../types/update-window.types'

const WEEKDAY_KEYS = [
  'settings.updateWindowPage.weekdays.mon',
  'settings.updateWindowPage.weekdays.tue',
  'settings.updateWindowPage.weekdays.wed',
  'settings.updateWindowPage.weekdays.thu',
  'settings.updateWindowPage.weekdays.fri',
  'settings.updateWindowPage.weekdays.sat',
  'settings.updateWindowPage.weekdays.sun',
] as const

type Row = {
  enabled: boolean
  start: string
  end: string
}

const EMPTY_ROW: Row = { enabled: false, start: '02:00', end: '04:00' }

function toHour(hhmm: string): number {
  const h = Number.parseInt(hhmm.slice(0, 2), 10)
  return Number.isFinite(h) ? Math.min(Math.max(h, 0), 23) : 0
}

export function UpdateWindowPage() {
  const { t } = useTranslation()
  const { tenantId } = useAuth()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [rows, setRows] = useState<Row[]>(WEEKDAY_KEYS.map(() => ({ ...EMPTY_ROW })))
  const [savedRows, setSavedRows] = useState<Row[]>(WEEKDAY_KEYS.map(() => ({ ...EMPTY_ROW })))
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      const windows = await updateWindowHttpService.list()
      const nextRows: Row[] = WEEKDAY_KEYS.map(() => ({ ...EMPTY_ROW }))
      for (const w of windows) {
        if (w.weekday < 0 || w.weekday > 6) continue
        nextRows[w.weekday] = {
          enabled: true,
          start: `${String(w.startTime).padStart(2, '0')}:00`,
          end: `${String(w.endTime).padStart(2, '0')}:00`,
        }
      }
      setRows(nextRows)
      setSavedRows(nextRows.map((r) => ({ ...r })))
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const patchRow = (weekday: number, patch: Partial<Row>) => {
    setRows((prev) => prev.map((r, i) => (i === weekday ? { ...r, ...patch } : r)))
  }

  const applyToAll = (weekday: number) => {
    const src = rows[weekday]
    setRows(WEEKDAY_KEYS.map(() => ({ ...src })))
  }

  const save = async () => {
    setBusy(true)
    try {
      const wanted: MaintenanceWindowInput[] = []
      rows.forEach((row, weekday) => {
        if (!row.enabled) return
        const start = toHour(row.start)
        const end = toHour(row.end)
        if (start === end) {
          throw new Error(t('settings.updateWindowPage.sameHour', { day: t(WEEKDAY_KEYS[weekday]) }))
        }
        wanted.push({ weekday, startTime: start, endTime: end })
      })
      await updateWindowHttpService.upsert(wanted, tenantId)
      toast.success(t('settings.updateWindowPage.toast.saved'))
      void load()
    } catch (e) {
      toast.error(
        e instanceof Error && e.message ? e.message : t('settings.updateWindowPage.toast.saveFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  const dirty = rows.some((row, weekday) => {
    const saved = savedRows[weekday]
    if (row.enabled !== saved.enabled) return true
    if (!row.enabled) return false
    return toHour(row.start) !== toHour(saved.start) || toHour(row.end) !== toHour(saved.end)
  })

  const statusPanel = () => {
    if (loading) {
      return (
        <div className="mt-6 flex items-center gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground">
          <Loader2 size={16} className="animate-spin" />
          {t('settings.updateWindowPage.loading')}
        </div>
      )
    }
    if (failed) {
      return (
        <div className="mt-6 flex items-center justify-between gap-4 rounded-lg border border-border p-4">
          <p className="text-sm text-muted-foreground">{t('settings.updateWindowPage.failed')}</p>
          <button type="button" onClick={() => void load()} className="text-sm underline">
            {t('settings.updateWindowPage.retry')}
          </button>
        </div>
      )
    }
    return null
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-10 pt-4">
      <header className="flex items-center gap-2 text-xs text-muted-foreground">
        <CalendarClock size={14} strokeWidth={1.75} />
        <span className="font-medium text-foreground">{t('settings.updateWindowPage.title')}</span>
      </header>
      <p className="mt-2 text-sm text-muted-foreground">{t('settings.updateWindowPage.subtitle')}</p>

      {statusPanel()}
      {!loading && !failed && (
        <div className="mt-6 space-y-2">
          {WEEKDAY_KEYS.map((key, weekday) => {
            const row = rows[weekday]
            return (
              <div
                key={key}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
              >
                <label className="flex w-40 shrink-0 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => patchRow(weekday, { enabled: e.target.checked })}
                    className="h-4 w-4"
                  />
                  {t(key)}
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    type="time"
                    value={row.start}
                    disabled={!row.enabled}
                    onChange={(e) => patchRow(weekday, { start: e.target.value })}
                    className="w-28"
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    type="time"
                    value={row.end}
                    disabled={!row.enabled}
                    onChange={(e) => patchRow(weekday, { end: e.target.value })}
                    className="w-28"
                  />
                  <span className="text-xs text-muted-foreground">UTC</span>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!row.enabled}
                    onClick={() => applyToAll(weekday)}
                  >
                    {t('settings.updateWindowPage.applyToAll')}
                  </Button>
                </div>
              </div>
            )
          })}

          <div className="flex items-center justify-between gap-4 pt-2">
            <p className="text-xs text-muted-foreground">{t('settings.updateWindowPage.hint')}</p>
            <Button size="sm" disabled={busy || !dirty} onClick={() => void save()}>
              {busy ? t('settings.updateWindowPage.saving') : t('settings.updateWindowPage.save')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
