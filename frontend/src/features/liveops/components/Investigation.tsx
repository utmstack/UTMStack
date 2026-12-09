import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useTiEntityLookup } from '@/features/threat-intel/hooks/use-ti-entity-lookup'
import { IocDrawer } from '@/features/threat-intel/components/IocDrawer'
import { isNotFound } from '@/features/threat-intel/services/ti-errors'
import type { Alert } from '@/features/alerts/types/alert.types'
import type { Party } from '../model'

export function Investigation({ party, alert, onInspect }: { party: Party; alert: Alert; onInspect: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const lookup = useTiEntityLookup()
  const [id, setId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const links = [
    ['ip', party.ip],
    ['domain', party.domain],
    ['hostname', party.host],
  ].filter((v): v is [string, string] => !!v[1])
  const side = party.id === 'adversary' || party.id === 'target' ? party.id : null
  return (
    <div className="flex flex-col items-start gap-1.5 border-t px-2 py-2 text-xs">
      {links.map(([type, value]) => (
        <button
          type="button"
          key={type}
          className="max-w-full truncate text-primary hover:underline"
          disabled={lookup.isPending}
          title={value}
          onClick={() => {
            onInspect()
            setMessage('')
            lookup.mutate(
              { type, value },
              {
                onSuccess: (r) => {
                  if (r.kind === 'ok') setId(r.value.id)
                  else setMessage(t('threatIntel.notConfigured.title'))
                },
                onError: (e) => setMessage(isNotFound(e) ? t('threatIntel.iocs.empty') : e.message),
              },
            )
          }}
        >
          {t('liveOps.lookupEntity', { value })}
        </button>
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
      {message && <span role="status">{message}</span>}
      {id && createPortal(<IocDrawer key={alert.id + id} id={id} onClose={() => setId(null)} />, document.body)}
    </div>
  )
}
