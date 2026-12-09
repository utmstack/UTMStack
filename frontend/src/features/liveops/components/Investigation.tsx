import { Search } from 'lucide-react'
import { isPublicAlertIp, parseAlertIp } from '../ip-address'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useTiEntityLookup } from '@/features/threat-intel/hooks/use-ti-entity-lookup'
import { IocDrawer } from '@/features/threat-intel/components/IocDrawer'
import { isNotFound } from '@/features/threat-intel/services/ti-errors'
import type { Alert } from '@/features/alerts/types/alert.types'
import type { Party } from '../model'

export function EntityLookup({
  type,
  value,
  onInspect,
  actionBar = false,
}: {
  type: string
  value: string
  onInspect: () => void
  actionBar?: boolean
}) {
  const { t } = useTranslation()
  const lookup = useTiEntityLookup()
  const [id, setId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  return (
    <>
      <button
        type="button"
        className={actionBar ? 'lo-action' : 'max-w-full truncate text-primary hover:underline'}
        disabled={lookup.isPending}
        title={value}
        onClick={() => {
          onInspect()
          setMessage('')
          lookup.mutate(
            { type, value },
            {
              onSuccess: (r) =>
                r.kind === 'ok' ? setId(r.value.id) : setMessage(t('threatIntel.notConfigured.title')),
              onError: (e) => setMessage(t(isNotFound(e) ? 'threatIntel.iocs.empty' : 'liveOps.lookupError')),
            },
          )
        }}
      >
        {actionBar && <Search size={14} />}
        <span>{t(actionBar ? 'liveOps.investigateIp' : 'liveOps.lookupEntity', { value })}</span>
      </button>
      {message && (
        <span role="status" className="text-xs text-muted-foreground">
          {message}
        </span>
      )}
      {id && createPortal(<IocDrawer id={id} onClose={() => setId(null)} />, document.body)}
    </>
  )
}

export function Investigation({ party, alert, onInspect }: { party: Party; alert: Alert; onInspect: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const links = [
    ['ip', isPublicAlertIp(party.ip) ? party.ip : undefined],
    ['domain', parseAlertIp(party.domain) ? undefined : party.domain],
    ['hostname', parseAlertIp(party.host) ? undefined : party.host],
  ].filter((v): v is [string, string] => !!v[1])
  const mappedSide = party.id === 'adversary' || party.id === 'target' ? party.id : party.alertSide
  const side = mappedSide && party.ip === alert[mappedSide]?.ip ? mappedSide : undefined
  return (
    <div className="flex flex-col items-start gap-1.5 border-t px-2 py-2 text-xs">
      {links.map(([type, value]) => (
        <EntityLookup key={alert.id + type + value} type={type} value={value} onInspect={onInspect} />
      ))}
      {side && party.ip && (
        <button
          type="button"
          className="text-primary hover:underline"
          onClick={() =>
            navigate('/threat-management/alerts', {
              state: {
                socaiFilters: [{ field: side + '.ip', operator: 'IS', value: party.ip }],
                socaiTime: '30d',
              },
            })
          }
        >
          {t('liveOps.alertsForIp', { ip: party.ip })}
        </button>
      )}
    </div>
  )
}
