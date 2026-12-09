import { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Ban, UserRoundX, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/features/auth/services/auth.context'
import { useResponseCatalog } from '@/features/soar/hooks/use-common-response'
import { eligibleAgents, missingInputs, responseRank, type ResponseField } from '@/features/soar/lib/common-response'
import { soarFlowsService } from '@/features/soar/services/soar-flows.service'
import type { Alert } from '../types/alert.types'

const selectStyle = 'block w-full min-w-0 rounded-md border border-input bg-background p-2 text-sm'

function ResponsePicker({ alert, field }: { alert: Alert; field?: ResponseField }) {
  const { t } = useTranslation()
  const [path, setPath] = useState('')
  const [agent, setAgent] = useState('')
  const navigate = useNavigate()
  const [result, setResult] = useState('')
  const [runError, setRunError] = useState('')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const action = field ? fieldAction(alert, field, t) : undefined
  const { flows, agents } = useResponseCatalog(!!path)
  const options = (flows.data ?? [])
    .filter((f) => !field || (f.systemOwner && f.responseField === field))
    .sort((a, b) => responseRank(alert, a) - responseRank(alert, b) || a.name.localeCompare(b.name))
  const flow = options.find((f) => f.relPath === path)
  const shells = Object.values(flow?.nodes ?? {}).filter((n) => n.executor === 'shell')
  const declaredPlatforms = [...new Set(shells.map((n) => n.platform).filter(Boolean))]
  const needsAgent = shells.some((n) => !n.agent)
  const candidates = flow && needsAgent ? eligibleAgents(flow, agents.data ?? []) : []
  const missing = flow ? missingInputs(flow, alert) : []
  const canRun = flow && !missing.length && (!needsAgent || candidates.some((a) => a.name === agent))
  async function run() {
    if (!flow || !canRun || lock.current) return
    lock.current = true
    setPending(true)
    setRunError('')
    try {
      const r = await soarFlowsService.trigger(flow.relPath, alert, needsAgent ? agent : '', field)
      setResult(r.flowRunId)
    } catch {
      setRunError(t('liveOps.responseError'))
      lock.current = false
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[75] bg-black/50" />
      <Dialog.Content
        className="fixed left-1/2 top-1/2 z-[76] w-[min(92vw,480px)] -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl border bg-card p-5 text-foreground shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Dialog.Title className="text-lg font-semibold">{action || t('liveOps.runResponse')}</Dialog.Title>
        <Dialog.Description className="text-sm text-muted-foreground">
          {alert.name}
          {field ? ' · ' + field : ' · ' + (alert.dataSource || alert.id)}
        </Dialog.Description>
        {result ? (
          <div role="status" className="break-all text-sm">
            {t('liveOps.queuedRun', { id: result })}
            <button
              type="button"
              className="mt-2 block text-primary hover:underline"
              onClick={() => navigate('/soar/execution-history', { state: { alertId: alert.id } })}
            >
              {t('liveOps.executionHistory')}
            </button>
          </div>
        ) : (
          <>
            <select
              aria-label={t('liveOps.workflow')}
              className={selectStyle}
              disabled={pending}
              value={flow?.relPath ?? ''}
              onChange={(e) => {
                setPath(e.target.value)
                setAgent('')
                setRunError('')
              }}
            >
              <option value="">{t(flows.isLoading ? 'liveOps.responseFinding' : 'liveOps.chooseWorkflow')}</option>
              {options.map((f) => (
                <option key={f.relPath} value={f.relPath}>
                  {f.name} · {f.relPath}
                </option>
              ))}
            </select>
            {flows.isSuccess && !options.length && <p>{t('liveOps.responseNone')}</p>}
            {flow?.description && <p className="text-sm">{flow.description}</p>}
            {!!declaredPlatforms.length && (
              <p className="text-sm">
                {t('soar.editor.canvas.platform')} · {declaredPlatforms.join(', ')}
              </p>
            )}
            {needsAgent && (
              <label className="block text-sm">
                {t('soar.trigger.agent')}
                <select
                  className={selectStyle}
                  disabled={pending}
                  value={agent}
                  onChange={(e) => setAgent(e.target.value)}
                >
                  <option value="">{t('soar.editor.canvas.pickHost')}</option>
                  {candidates.map((a) => (
                    <option key={a.id} value={a.name}>
                      {a.name} · {String(a.metadata?.osPlatform || a.metadata?.os || '')}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {needsAgent && agents.isSuccess && !candidates.length && <p className="text-sm">{t('liveOps.noAgent')}</p>}
            {shells.some((n) => n.agent) && (
              <p className="text-sm">
                {t('liveOps.configuredAgents', {
                  names: [...new Set(shells.map((n) => n.agent).filter(Boolean))].join(', '),
                })}
              </p>
            )}
            {missing.length > 0 && (
              <p className="text-sm">{t('liveOps.missingInputs', { fields: missing.join(', ') })}</p>
            )}
            {(flows.error || (needsAgent && agents.error) || runError) && (
              <p role="alert" className="text-sm text-destructive">
                {runError || t('liveOps.responseCatalogError')}
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-3 text-sm">
          <Dialog.Close className="rounded border px-3 py-2">
            {t(result ? 'common.close' : 'common.cancel')}
          </Dialog.Close>
          {!result && (
            <button
              type="button"
              disabled={!canRun || pending}
              onClick={run}
              className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-40"
            >
              {t('soar.trigger.run')}
            </button>
          )}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  )
}

function fieldAction(alert: Alert, field: ResponseField, t: (key: string, values: Record<string, unknown>) => string) {
  if (field === 'adversary.ip') return t('liveOps.blockAdversaryIp', { value: alert.adversary?.ip })
  if (field === 'adversary.user') return t('liveOps.disableAdversary', { value: alert.adversary?.user })
  return t('liveOps.disableTarget', { value: alert.target?.user })
}

interface ResponseButtonProps {
  alert: Alert
  extended?: boolean
  onOpen?: () => void
  field?: ResponseField
}

export function AlertResponseButton({ alert, extended, onOpen, field }: ResponseButtonProps) {
  const { tenantId } = useAuth()
  const instance = useCurrentInstanceId()
  return (
    <ScopedResponseButton
      key={JSON.stringify([tenantId, instance])}
      field={field}
      alert={alert}
      extended={extended}
      onOpen={onOpen}
    />
  )
}
function ScopedResponseButton({ alert, extended, onOpen, field }: ResponseButtonProps) {
  const { t } = useTranslation()
  const { hasPermission } = useAuth()
  const [record, setRecord] = useState<Alert | null>(null)
  if (!hasPermission('soar.read') || !hasPermission('soar.execute')) return null
  const label = field ? fieldAction(alert, field, t) : t('liveOps.runResponse')
  const Icon = field === 'adversary.ip' ? Ban : field ? UserRoundX : Zap
  return (
    <Dialog.Root
      open={!!record}
      onOpenChange={(open) => {
        if (!open) setRecord(null)
      }}
    >
      <Dialog.Trigger asChild>
        <button
          type="button"
          title={label}
          aria-label={label}
          className={
            extended ? 'lo-action' : 'mx-auto flex h-7 w-7 items-center justify-center rounded hover:text-primary'
          }
          onClick={(e) => {
            e.stopPropagation()
            onOpen?.()
            setRecord(alert)
          }}
        >
          <Icon size={14} />
          {extended && <span>{label}</span>}
        </button>
      </Dialog.Trigger>
      {record && <ResponsePicker alert={record} field={field} />}
    </Dialog.Root>
  )
}
