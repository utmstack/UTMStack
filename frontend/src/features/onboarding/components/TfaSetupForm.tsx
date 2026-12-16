import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, Mail, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { useAuth, type User } from '@/features/auth'
import { AuthHttpError } from '@/features/auth/services/auth-http.service'
import { tfaService } from '@/features/profile/services/tfa.service'
import type { TfaInitResponse, TfaFactorType } from '@/features/auth/types/auth.types'
import { MethodCard } from './MethodCard'

export function TfaSetupForm({ user, onSkip }: { user: User; onSkip: () => void }) {
  const { t } = useTranslation()
  const { refreshUser, updateMe } = useAuth()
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
      navigate('/home', { replace: true })
    } catch (err) {
      setError(err instanceof AuthHttpError && err.status === 401 ? t('profile.toast.tfaInvalidCode') : t('profile.toast.tfaVerifyFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleSkip = () => {
    try {
      localStorage.setItem(`utmstack:tfa-setup-skipped:${user.id}`, 'true')
    } catch {
      // The gate state still opens for this session if storage is unavailable.
    }
    onSkip()
    void updateMe({ onboarding_dismissed: true }).catch(() => {
      // Persist dismissal best-effort; local state already lets user continue.
    })
    navigate('/home', { replace: true })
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