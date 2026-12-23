import { Flag } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/shared/components/ui/button'
import { cn } from '@/shared/lib/utils'
import { useTiConfigStatus } from '../hooks/use-ti-config-status'
import {
  buildReportPrefill,
  extractReportableIocs,
  type ReportPrefillCandidate,
  type ReportPrefillContext,
  type ReportRouteState,
  type ReportableSide,
} from '../lib/report-prefill'

export interface ReportToThreatWindsButtonProps {
  /** Party/side from which public reportable IOCs are extracted. */
  side?: ReportableSide | null
  /** Explicit single IOC candidate (used for inline per-field actions). */
  candidate?: ReportPrefillCandidate | null
  /** Contextual metadata pre-filled into Notes (alert, incident, technique). */
  context?: ReportPrefillContext
  /** Allow opening the report form with context even when no IOC was extracted. */
  allowContextOnly?: boolean
  variant?: 'button' | 'icon' | 'link'
  className?: string
  onBeforeNavigate?: () => void
}

/**
 * Navigates to /threat-intelligence/report with a vetted, unsubmitted pre-fill
 * payload so an analyst can review, assign a reputation verdict, and submit
 * manually. Never auto-submits.
 */
export function ReportToThreatWindsButton({
  side,
  candidate,
  context,
  allowContextOnly = false,
  variant = 'button',
  className,
  onBeforeNavigate,
}: ReportToThreatWindsButtonProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isConfigured } = useTiConfigStatus()

  if (isConfigured === false) return null

  const extracted = candidate ? [candidate] : extractReportableIocs(side)
  const primary = extracted[0] ?? null
  const related = candidate ? [] : extracted.slice(1)

  if (!primary && !allowContextOnly) return null

  const label = t('threatIntel.report.submit')

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    onBeforeNavigate?.()
    const state: ReportRouteState = {
      reportPrefill: buildReportPrefill(primary, context, related),
    }
    navigate('/threat-intelligence/report', { state })
  }

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={handleClick}
        title={label}
        aria-label={primary ? `${label}: ${primary.value}` : label}
        className={cn(
          'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
          className,
        )}
      >
        <Flag size={11} />
      </button>
    )
  }

  if (variant === 'link') {
    return (
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          'inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground',
          className,
        )}
      >
        <Flag size={11} /> {label}
      </button>
    )
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={handleClick}
      className={className}
    >
      <Flag size={13} className="mr-1.5 text-amber-500" /> {label}
    </Button>
  )
}
