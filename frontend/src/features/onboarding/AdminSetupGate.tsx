import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Check, Loader2, Mail, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { PasswordInput } from '@/shared/components/ui/password-input'
import { IS_FEDERATION } from '@/shared/config/mode'
import { useAuth } from '@/features/auth'
import { enableOnboarding } from './services/onboarding-state'
import { AuthHttpError } from '@/features/auth/services/auth-http.service'
import { isPasswordValid } from '@/features/team/lib/team-utils'

const DEFAULT_ADMIN_EMAIL = 'admin'

function needsAdminEmail(email: string | undefined): boolean {
  const e = (email ?? '').trim().toLowerCase()
  return e === '' || e === DEFAULT_ADMIN_EMAIL
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * First-run blocking gate (ported from v11): an admin still on the default email
 * ("admin") must set a real address and a strong password before using the app
 * — password reset, notifications, alert emails and threat-intel registration
 * all depend on it. The modal can't be dismissed; after saving, the admin is
 * guided to the mail-server settings (non-blocking). Instance mode only — the
 * federation console has its own onboarding.
 */
export function AdminSetupGate() {
  const { user, isAdmin, updateMe, changePassword } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [repeatPassword, setRepeatPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Errors surface only after the user pauses typing (200ms), not mid-keystroke.
  // Must run before the early return so the hook order never changes.
  const [idle, setIdle] = useState(true)
  useEffect(() => {
    setIdle(false)
    const handle = setTimeout(() => setIdle(true), 200)
    return () => clearTimeout(handle)
  }, [newPassword])

  if (IS_FEDERATION || !isAdmin || !user || !needsAdminEmail(user.email)) return null

  const emailValid = EMAIL_RE.test(email.trim())
  const passwordValid = currentPassword.length > 0 && isPasswordValid(newPassword)
  const repeatValid = repeatPassword.length > 0 && repeatPassword === newPassword
  const valid = emailValid && passwordValid && repeatValid
  const newPwdInvalid = idle && newPassword.length > 0 && !isPasswordValid(newPassword)
  // SSO accounts have no local password, so only the email is changed.
  const passwordChange = !user.federated

  const pwdChecks: { ok: boolean; label: string }[] = [
    { ok: newPassword.length >= 8, label: t('onboarding.adminEmail.passwordRules.length') },
    {
      ok: /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword),
      label: t('onboarding.adminEmail.passwordRules.case'),
    },
    {
      ok: /[^A-Za-z0-9]/.test(newPassword),
      label: t('onboarding.adminEmail.passwordRules.special'),
    },
  ]

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setError(null)
    try {
      // Send the existing name/lang too so a partial update never wipes them.
      const emailUpdate = updateMe({
        email: email.trim(),
        name: user.name,
        lang_key: user.lang_key,
      })
      // One loading state until both requests have responded; the password
      // change keeps this session signed in and ends every other one.
      const passwordUpdate = passwordChange
        ? changePassword({ current_password: currentPassword, new_password: newPassword })
        : Promise.resolve()
      await Promise.all([emailUpdate, passwordUpdate])
      toast.success(t('onboarding.adminEmail.success'))
      // The onboarding only starts here: the email request returned without error. It is never
      // enabled anywhere else, and once it is, the admin email being real is guaranteed.
      enableOnboarding(0)
      // Guide the admin to configure the mail server next (like v11). The gate
      // closes on its own once the user's email updates in context.
      navigate('/settings/email')
    } catch (err) {
      setError(
        err instanceof AuthHttpError && err.status === 401
          ? t('onboarding.adminEmail.currentPasswordError')
          : t('onboarding.adminEmail.error'),
      )
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <ShieldAlert size={20} strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{t('onboarding.adminEmail.title')}</h2>
            <p className="text-xs text-muted-foreground">{t('onboarding.adminEmail.subtitle')}</p>
          </div>
        </div>

        <p className="mb-4 text-sm text-muted-foreground">{t('onboarding.adminEmail.description')}</p>

        <form onSubmit={submit} className="space-y-3">
          <label htmlFor="admin-email" className="block text-xs font-medium text-foreground/80">
            {t('onboarding.adminEmail.emailLabel')}
          </label>
          <div className="relative">
            <Mail
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="admin-email"
              type="email"
              autoFocus
              required
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(null)
              }}
              placeholder="you@company.com"
              className="pl-9"
            />
          </div>

          {!user.federated && (
            <>
              <div>
                <label
                  htmlFor="admin-current-password"
                  className="block text-xs font-medium text-foreground/80"
                >
                  {t('onboarding.adminEmail.currentPasswordLabel')}
                </label>
                <PasswordInput
                  id="admin-current-password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value)
                    setError(null)
                  }}
                  placeholder={t('onboarding.adminEmail.currentPasswordPlaceholder')}
                  className="mt-1"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="admin-new-password" className="block text-xs font-medium text-foreground/80">
                  {t('onboarding.adminEmail.newPasswordLabel')}
                </label>
                <PasswordInput
                  id="admin-new-password"
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value)
                    setError(null)
                  }}
                  placeholder={t('onboarding.adminEmail.newPasswordPlaceholder')}
                  className={newPwdInvalid ? 'border-red-500' : undefined}
                />
                <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                  {pwdChecks.map((c) => {
                    const showRed = idle && newPassword.length > 0 && !c.ok
                    return (
                      <span
                        key={c.label}
                        className={
                          'flex items-center gap-1 text-[11px] ' +
                          (c.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : showRed
                              ? 'text-red-500'
                              : 'text-muted-foreground')
                        }
                      >
                        {c.ok ? (
                          <Check size={11} strokeWidth={3} />
                        ) : showRed ? (
                          <AlertCircle size={11} />
                        ) : (
                          <span className="inline-block h-1 w-1 rounded-full bg-current" />
                        )}
                        {c.label}
                      </span>
                    )
                  })}
                </div>
              </div>
              <div>
                <label
                  htmlFor="admin-repeat-password"
                  className="block text-xs font-medium text-foreground/80"
                >
                  {t('onboarding.adminEmail.repeatPasswordLabel')}
                </label>
                <PasswordInput
                  id="admin-repeat-password"
                  required
                  autoComplete="new-password"
                  value={repeatPassword}
                  onChange={(e) => {
                    setRepeatPassword(e.target.value)
                    setError(null)
                  }}
                  placeholder={t('onboarding.adminEmail.repeatPasswordPlaceholder')}
                  className="mt-1"
                />
              </div>
            </>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}
          <Button type="submit" className="mt-2 h-10 w-full" disabled={!valid || saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {saving ? t('onboarding.adminEmail.saving') : t('onboarding.adminEmail.save')}
          </Button>
        </form>
      </div>
    </div>
  )
}
