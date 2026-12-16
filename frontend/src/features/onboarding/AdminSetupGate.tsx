import { useState, type ReactNode } from 'react'
import { IS_FEDERATION } from '@/shared/config/mode'
import { useAuth } from '@/features/auth'
import { AdminSetupForm } from './components/AdminSetupForm'
import { TfaSetupForm } from './components/TfaSetupForm'

const DEFAULT_ADMIN_EMAIL = 'admin'

function needsAdminEmail(email: string | undefined): boolean {
  const e = (email ?? '').trim().toLowerCase()
  return e === '' || e === DEFAULT_ADMIN_EMAIL
}

export function AdminSetupGate({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth()
  const [skippedUserId, setSkippedUserId] = useState<string | null>(null)
  let skippedInStorage = false
  if (user && typeof window !== 'undefined') {
    try {
      skippedInStorage = localStorage.getItem(`utmstack:tfa-setup-skipped:${user.id}`) === 'true'
    } catch {
    }
  }

  if (!IS_FEDERATION && isAdmin && user && needsAdminEmail(user.email)) {
    return <AdminSetupForm key={user.id} user={user} />
  }
  if (
    !IS_FEDERATION && isAdmin && user && !user.onboarding_dismissed &&
    !user.tfa_enabled && skippedUserId !== user.id && !skippedInStorage
  ) {
    return <TfaSetupForm key={user.id} user={user} onSkip={() => setSkippedUserId(user.id)} />
  }
  return children
}
