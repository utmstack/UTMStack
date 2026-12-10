import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, ChevronDown, Plus } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { useAuth } from '@/features/auth'
import { useBilling } from '@/features/billing'
import { authHttpService } from '@/features/auth/services/auth-http.service'
import type { TenantMembership } from '@/features/auth/types/auth.types'
import { storeTokens } from '@/shared/lib/api-client'
import { IS_FEDERATION } from '@/shared/config/mode'
import { setSupportTenant, useSupportTenant } from '@/shared/lib/current-tenant'
import { CreateTenantDialog } from './CreateTenantDialog'

/**
 * Topbar switcher for the tenant the session is working in.
 *
 * Every tenant is reached at the same address; what changes is which account the
 * person acts as. The server says where they can work (GET /auth/me/tenants):
 *  - a tenant where they have an account is entered with a token of its own;
 *  - a tenant they only reach as the platform operator is entered by naming it
 *    in X-Tenant-Id (the support-tenant header).
 *
 * Entering a tenant is a hard reload, same reason as the tenant cards: the
 * react-query caches, branding and notification feed all belong to whoever we
 * were before, and a soft navigation would leave them on screen next to the
 * other tenant's data.
 *
 * Shown only on an instance with the multitenancy licence, and then only when
 * there is something to switch to, or for the platform, which can also create
 * tenants from here.
 */
export function TenantSwitcher() {
  const { t } = useTranslation()
  const { isPlatformAdmin } = useAuth()
  const { license } = useBilling()
  const support = useSupportTenant()
  const [tenants, setTenants] = useState<TenantMembership[]>([])
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (IS_FEDERATION) return
    try {
      setTenants(await authHttpService.listTenants())
    } catch {
      setTenants([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  if (IS_FEDERATION || license?.mssp !== true || (tenants.length <= 1 && !isPlatformAdmin)) return null

  // Reload in place so the target tenant's data replaces ours, but bounce off
  // /tenants first: entering a tenant strips access to that page, so staying
  // there would just 403 on the next load.
  const reloadAfterSwitch = () => {
    if (window.location.pathname.startsWith('/tenants')) {
      window.location.assign('/home')
    } else {
      window.location.reload()
    }
  }

  const enter = async (m: TenantMembership) => {
    if (busy) return
    setOpen(false)
    if (m.access === 'platform') {
      setSupportTenant({ id: m.tenant_id, name: m.name })
      reloadAfterSwitch()
      return
    }
    if (m.current) {
      if (!support) return
      setSupportTenant(null)
      reloadAfterSwitch()
      return
    }
    setBusy(true)
    try {
      storeTokens(await authHttpService.switchTenant(m.tenant_id))
      setSupportTenant(null)
      reloadAfterSwitch()
    } catch {
      setBusy(false)
      void load()
    }
  }

  const own = tenants.find((m) => m.current)
  const current = support?.name ?? own?.name ?? t('tenants.switcher.self', { defaultValue: 'Default tenant' })
  const selected = (m: TenantMembership) => (support ? support.id === m.tenant_id : m.current)

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={t('tenants.switcher.aria', { defaultValue: 'Switch tenant' })}
        className={cn(
          'flex h-9 items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 text-[12px] transition-colors',
          open
            ? 'bg-muted text-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
        )}
      >
        <Building2 size={13} strokeWidth={1.75} />
        <span className="max-w-[9rem] truncate">{current}</span>
        <ChevronDown
          size={12}
          className={cn('transition-transform duration-150', open ? 'rotate-180' : 'rotate-0')}
        />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
          <div className="max-h-72 overflow-y-auto py-1">
            {tenants.map((m) => (
              <button
                key={m.tenant_id}
                onClick={() => void enter(m)}
                title={m.name}
                className={cn(
                  'block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-muted',
                  selected(m) && 'font-semibold text-primary'
                )}
              >
                {m.name}
              </button>
            ))}
          </div>
          {isPlatformAdmin && (
            <button
              onClick={() => {
                setOpen(false)
                setCreating(true)
              }}
              className="flex w-full items-center gap-2 border-t border-border px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Plus size={13} strokeWidth={1.75} />
              {t('tenants.switcher.create', { defaultValue: 'Create tenant' })}
            </button>
          )}
        </div>
      )}
      {creating && (
        <CreateTenantDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false)
            void load()
          }}
        />
      )}
    </div>
  )
}
