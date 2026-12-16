import { useEffect, useRef, useState } from 'react'
import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import { WINDOW_MS, type LiveOpsData, type WindowKey } from '../liveops-data'

const PAGE_SIZE = 300
const LIVE_POLL_MS = 10_000

export function useLiveOpsAlerts(follow: boolean): LiveOpsData {
  const [win, setWinState] = useState<WindowKey>('24h')
  const [page, setPage] = useState(0)
  const [rangeEnd, setRangeEnd] = useState(Date.now)
  const [version, setVersion] = useState(0)
  const [alerts, setAlerts] = useState<LiveOpsData['alerts']>(null)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const followRef = useRef(follow)
  followRef.current = follow

  useEffect(() => {
    let active = true
    let inFlight = false
    async function read(first: boolean) {
      if (inFlight) return
      inFlight = true
      if (first) setLoading(true)
      const to = new Date()
      try {
        const result = await alertsHttpService.list({
          page,
          size: PAGE_SIZE,
          filters: [
            { field: 'parentId', operator: 'IS', value: '' }
          ],
          to,
          from: new Date(+to - WINDOW_MS[win]),
        })
        if (active && (first || followRef.current)) {
          setRangeEnd(+to)
          setAlerts(result.data)
          setTotal(result.total)
          setError('')
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e))
      } finally {
        inFlight = false
        if (active) setLoading(false)
      }
    }
    void read(true)
    const timer = window.setInterval(() => {
      if (page === 0 && followRef.current) void read(false)
    }, LIVE_POLL_MS)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [page, win, version])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  return {
    win,
    rangeEnd,
    page,
    pages,
    limit: PAGE_SIZE,
    alerts,
    total,
    loading,
    error,
    setWin: (w) => {
      setWinState(w)
      setPage(0)
    },
    goPage: (p, refresh) => {
      setPage(p)
      if (refresh) setVersion((v) => v + 1)
    },
    loadMore: () => {
      if (!loading && page + 1 < pages) setPage(page + 1)
    },
  }
}
