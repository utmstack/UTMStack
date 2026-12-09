import { Radar } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertResponseButton } from '@/features/alerts/components/alert-response-button'
import type { Alert } from '@/features/alerts/types/alert.types'
import type { Scene } from '../model'
import { canBlockAlertIp, isPublicAlertIp, addressKey } from '../ip-address'
import { EntityLookup } from './Investigation'

function localAccount(value?: string) {
  return (
    !!value &&
    value === value.trim() &&
    /^[\p{L}\p{N}_.][\p{L}\p{M}\p{N}_ .'$-]*$/u.test(value) &&
    !/^\.+$|^unknown$/i.test(value)
  )
}

export function AlertActions({ alert, scene, onInspect }: { alert: Alert; scene: Scene; onInspect: () => void }) {
  const { t } = useTranslation()
  const adversary = scene.adversary?.role === 'attacker' ? scene.adversary : undefined
  const ip = adversary?.ip === alert.adversary?.ip ? adversary?.ip : undefined
  const sameAddress = ip && addressKey(ip) === addressKey(scene.target?.ip)
  return (
    <div className="lo-actions lo-panel" role="group" aria-label={t('liveOps.alertActions')}>
      <Link className="lo-action" to="/threat-intelligence">
        <Radar size={15} />
        <span>{t('liveOps.intelligence')}</span>
      </Link>
      {ip && isPublicAlertIp(ip) && <EntityLookup key={ip} type="ip" value={ip} onInspect={onInspect} actionBar />}
      {ip && !sameAddress && canBlockAlertIp(ip) && (
        <AlertResponseButton alert={alert} extended field="adversary.ip" onOpen={onInspect} />
      )}
      {localAccount(adversary?.user) && adversary?.user === alert.adversary?.user && (
        <AlertResponseButton alert={alert} extended field="adversary.user" onOpen={onInspect} />
      )}
      {localAccount(scene.target?.user) && scene.target?.user === alert.target?.user && (
        <AlertResponseButton alert={alert} extended field="target.user" onOpen={onInspect} />
      )}
      <AlertResponseButton alert={alert} extended onOpen={onInspect} />
    </div>
  )
}
