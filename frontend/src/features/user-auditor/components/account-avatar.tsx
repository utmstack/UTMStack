import { cn } from '@/shared/lib/utils'
import { useTranslation } from 'react-i18next'
import { CircleAlert, UserCog, UserX } from 'lucide-react'
import type { ADUser } from '../types/ad-user.types'
import { isService, STATUS_DOT, statusOf } from '../helpers/user-auditor-display'

export function AccountAvatar({ user, large, activeAnomaly }: { user: ADUser; large?: boolean; activeAnomaly: boolean }) {
  const { t } = useTranslation()
  const status = statusOf(user)
  const Icon = status === 'deleted' ? UserX : UserCog
  return (
    <div className="relative w-fit shrink-0">
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-lg bg-muted text-foreground/70 ring-2 ring-border',
          large ? 'h-11 w-11' : 'h-7 w-7',
        )}
      >
        <Icon size={large ? 18 : 13} className={isService(user) ? 'text-violet-500' : 'text-sky-500'} />
      </div>
      {activeAnomaly && (
        <span role="img" aria-label={t('userAuditor.anomalies.active')} title={t('userAuditor.anomalies.active')}
          className="absolute -bottom-1 -right-1 rounded-full bg-red-600 text-white ring-2 ring-card">
          <CircleAlert size={large ? 18 : 14} aria-hidden="true" />
        </span>
      )}
      <span className={cn('absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card', STATUS_DOT[status])} />
    </div>
  )
}
