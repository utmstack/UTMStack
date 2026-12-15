import { useState, useEffect, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Check, Loader2, Mail, ShieldAlert, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { PasswordInput } from '@/shared/components/ui/password-input'
import { IS_FEDERATION } from '@/shared/config/mode'
import { useAuth, type User } from '@/features/auth'
import { AuthHttpError } from '@/features/auth/services/auth-http.service'
import { isPasswordValid } from '@/features/team/lib/team-utils'
import { tfaService } from '@/features/profile/services/tfa.service'
import type { TfaInitResponse, TfaFactorType } from '@/features/auth/types/auth.types'

const DEFAULT_ADMIN_EMAIL = 'admin'

function needsAdminEmail(email: string | undefined): boolean {
  const e = (email ?? '').trim().toLowerCase()
  return e === '' || e === DEFAULT_ADMIN_EMAIL
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function AdminSetupGate({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth()
  if (!IS_FEDERATION && isAdmin && user && needsAdminEmail(user.email)) {
    return <AdminSetupForm key={user.id} user={user} />
  }
  if (!IS_FEDERATION && isAdmin && user && !user.tfa_enabled) {
    return <TfaSetupForm key={user.id} user={user} />
  }
  return children
}

function TfaSetupForm({ user }: { user: User }) {
  const { t } = useTranslation()
  const { refreshUser } = useAuth()
  const navigate = useNavigate()
  const [method, setMethod] = useState<TfaFactorType>('totp')
  const [step, setStep] = useState<'choose' | 'verify'>('choose')
  const [init, setInit] = useState<TfaInitResponse | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const otpSecret = (url: string | undefined): string | null => {
    if (!url) return null
    try { return new URL(url).searchParams.get('secret') } catch { return null }
  }

  const handleStartInit = async () => {
    setBusy(true)
    setError(null)
    try {
      const resp = await tfaService.enroll({ stage: 'INIT', type: method })
      setInit(resp.init ?? null)
      setStep('verify')
      if (method === 'email') toast.success(t('profile.toast.tfaEmailCodeSent'))
    } catch (err) {
      setError(err instanceof AuthHttpError && err.status === 503 ? err.message : t('profile.toast.genericError'))
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyComplete = async (e: React.FormEvent) => {
    e.preventDefault()
    if (code.length !== 6 || busy) return
    setBusy(true)
    setError(null)
    try {
      await tfaService.enroll({ stage: 'VERIFY', type: method, code })
      await tfaService.enroll({ stage: 'COMPLETE', type: method })
      await refreshUser()
      toast.success(t('profile.toast.tfaEnabled'))
      navigate('/settings/email', { replace: true })
    } catch (err) {
      setError(err instanceof AuthHttpError && err.status === 401 ? t('profile.toast.tfaInvalidCode') : t('profile.toast.tfaVerifyFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleSkip = () => {
    navigate('/settings/email', { replace: true })
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Smartphone size={20} strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{t('onboarding.tfa.title')}</h2>
            <p className="text-xs text-muted-foreground">{t('onboarding.tfa.subtitle')}</p>
          </div>
        </div>

        <p className="mb-4 text-sm text-muted-foreground">{t('onboarding.tfa.description')}</p>

        {step === 'choose' ? (
          <>
            <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <MethodCard
                active={method === 'totp'}
                icon={<Smartphone size={16} />}
                title={t('profile.tfa.methodTotp')}
                desc={t('profile.tfa.totpDesc')}
                onClick={() => setMethod('totp')}
              />
              <MethodCard
                active={method === 'email'}
                icon={<Mail size={16} />}
                title={t('profile.tfa.methodEmail')}
                desc={t('profile.tfa.emailDesc')}
                disabled={!user.email}
                onClick={() => setMethod('email')}
              />
            </div>
            {error && <p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button onClick={handleStartInit} disabled={busy || !user.email && method === 'email'} className="flex-1">
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {busy ? t('profile.tfa.starting') : t('profile.tfa.continue')}
              </Button>
              <Button type="button" variant="outline" onClick={handleSkip} disabled={busy}>
                {t('onboarding.tfa.skip')}
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={handleVerifyComplete} className="space-y-4">
            {method === 'totp' ? (
              <div className="flex flex-col items-start gap-4 sm:flex-row">
                {init?.qr_data_url && (
                  <img src={init.qr_data_url} alt="2FA QR code" className="h-40 w-40 shrink-0 rounded-md border border-border bg-white p-1" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium">{t('profile.tfa.scanTitle')}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{t('profile.tfa.scanDescription')}</p>
                  {otpSecret(init?.otp_auth_url) && (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {t('profile.tfa.manualKey')} <code className="break-all font-mono text-foreground">{otpSecret(init?.otp_auth_url)}</code>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium">{t('profile.tfa.checkEmailTitle')}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('profile.tfa.checkEmailDescription', { email: user.email })}</p>
              </div>
            )}
            <div className="max-w-[200px]">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="text-center font-mono text-lg tracking-[0.3em]"
              />
            </div>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || code.length !== 6} className="flex-1">
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {busy ? t('profile.tfa.verifying') : t('profile.tfa.verifyEnable')}
              </Button>
              <Button type="button" variant="outline" onClick={handleSkip} disabled={busy}>
                {t('onboarding.tfa.skip')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

function MethodCard({
  active,
  icon,
  title,
  desc,
  disabled,
  onClick,
}: {
  active: boolean
  icon: React.ReactNode
  title: string
  desc: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors',
        active ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/40',
        disabled ? 'cursor-not-allowed opacity-50' : '',
      ].join(' ')}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        {icon}
        {title}
      </span>
      <span className="text-[11px] text-muted-foreground">{desc}</span>
    </button>
  )
}

function AdminSetupForm({ user }: { user: User }) {
  const { updateMe, changePassword } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [repeatPassword, setRepeatPassword] = useState('')
  const [passwordSaved, setPasswordSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [idle, setIdle] = useState(true)
  useEffect(() => {
    setIdle(false)
    const handle = setTimeout(() => setIdle(true), 200)
    return () => clearTimeout(handle)
  }, [newPassword])

  const emailValid = EMAIL_RE.test(email.trim())
  const passwordValid = currentPassword.length > 0 && isPasswordValid(newPassword)
  const repeatValid = repeatPassword.length > 0 && repeatPassword === newPassword
  const passwordChange = !user.federated && !passwordSaved
  const valid = emailValid && (!passwordChange || (passwordValid && repeatValid))
  const newPwdInvalid = idle && newPassword.length > 0 && !isPasswordValid(newPassword)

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
      if (passwordChange) {
        await changePassword({ current_password: currentPassword, new_password: newPassword })
        setPasswordSaved(true)
        setCurrentPassword('')
        setNewPassword('')
        setRepeatPassword('')
      }
      await updateMe({
        email: email.trim(),
        name: user.name,
        lang_key: user.lang_key,
      })
      setSaving(false)
      toast.success(t('onboarding.adminEmail.success'))
      navigate('/settings/email', { replace: true })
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
    <div className="flex min-h-dvh items-center justify-center bg-background p-4">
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

          {passwordChange && (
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

          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <Button type="submit" className="mt-2 h-10 w-full" disabled={!valid || saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {saving ? t('onboarding.adminEmail.saving') : t('onboarding.adminEmail.save')}
          </Button>
        </form>
      </div>
    </div>
  )
}
