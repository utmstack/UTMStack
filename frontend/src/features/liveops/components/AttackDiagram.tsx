import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Braces,
  Cloud,
  File,
  FileSearch,
  Fingerprint,
  Globe2,
  KeyRound,
  Mail,
  Monitor,
  Network,
  RadioTower,
  Radar,
  Server,
  ShieldCheck,
  Terminal,
  Ticket,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import type { Alert, AlertEventItem } from '@/features/alerts/types/alert.types'
import { useDateFormat } from '@/shared/lib/datetime'
import { tsMs, type Observation, type Party, type Scene } from '../model'
import { signInLocation } from './scenes/Evidence'

type Labels = (key: string, options?: Record<string, unknown>) => string
type Selection = { select: (party: Party) => void; selected?: string }
type Node = { role: string; name: string; detail?: string; icon: LucideIcon; party?: Party }
type Story = {
  family: 'auth' | 'scan' | 'process' | 'beacon' | 'tickets' | 'cloud' | 'dns' | 'lateral' | 'mail' | 'perimeter'
  nodes: Node[]
  title: string
  details: (string | number)[]
  summary: string
  leaves?: string[]
  strip?: Observation[]
}

const distinct = <T,>(values: T[]) => [...new Set(values)]
const time = (o: Observation) => (typeof o.time === 'string' ? tsMs(o.time) : NaN)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const filename = (s: string) => s.split(/[\\/]/).at(-1) || s

function processPair(event: AlertEventItem) {
  const log = event.log
  const data = log?.data as Record<string, unknown> | undefined
  const parent = text(log?.eventDataParentProcessName ?? data?.ParentProcessName ?? data?.ParentImage)
  const child = text(log?.eventDataNewProcessName ?? data?.NewProcessName ?? data?.Image)
  if (parent && child) return { parent, child }
}

function service(event: AlertEventItem) {
  const data = event.log?.data as Record<string, unknown> | undefined
  return text(event.log?.eventDataServiceName ?? data?.ServiceName)
}

// The existing scene supplies the rule, roles and deduplicated observations. Use
// the original evidence drawing when a relationship is absent or ambiguous.
function storyFor(alert: Alert, scene: Scene, t: Labels): Story | undefined {
  const { template, observations } = scene
  const first = observations[0]
  if (!first) return
  const label = (key: string, options?: Record<string, unknown>) => t('liveOps.diagram.' + key, options)
  const sensor = alert.dataSource
  // Mail systems may normalize the mailbox owner into both sides. Prefer the
  // message envelope and never bind a sender label to the recipient's controls.
  if (template === 'phishing' && sensor) {
    const sender =
      text(first.event.log?.P1Sender) || text(first.event.log?.SenderFromAddress) || first.origin?.user
    const recipients = first.event.log?.Recipients
    const recipient =
      Array.isArray(recipients) && recipients.length === 1 ? text(recipients[0]) : first.target?.user
    if (!sender || !recipient || sender === recipient) return
    const partyFor = (value: string) => scene.parties.find((p) => p.user === value)
    const outcome =
      text(first.event.log?.DeliveryAction) || text(first.event.actionResult) || text(first.event.action)
    if (!outcome) return
    return {
      family: 'mail',
      nodes: [
        { role: label('sender'), name: sender, icon: Mail, party: partyFor(sender) },
        { role: label('mail'), name: sensor, icon: FileSearch },
        { role: label('recipient'), name: recipient, icon: UserRound, party: partyFor(recipient) },
      ],
      title: label('outcome'),
      details: [outcome],
      summary: label('mailSummary', { source: sender, target: recipient }),
    }
  }
  if (['userExec', 'execution', 'malware', 'powershellAbuse'].includes(template)) {
    const pair = processPair(first.event)
    if (!pair) return
    const leaves = distinct(
      observations.flatMap((o) => {
        const current = processPair(o.event)
        if (
          current?.parent !== pair.parent ||
          (o !== first && !first.event.origin?.host && !first.event.target?.host && !first.event.dataSource) ||
          o.event.dataSource !== first.event.dataSource ||
          o.event.origin?.host !== first.event.origin?.host ||
          o.event.target?.host !== first.event.target?.host
        )
          return []
        return [current.child]
      }),
    )
    const code = first.event.log?.eventCode
    const details = [
      first.origin?.name || sensor,
      typeof code === 'number' || typeof code === 'string' ? label('event', { code }) : undefined,
    ]
    return {
      family: 'process',
      nodes: [{ role: t('liveOps.parentProcess'), name: filename(pair.parent), icon: File }],
      leaves,
      title: label('process'),
      details: details.filter((v): v is string => !!v),
      summary: label('processSummary', {
        parent: filename(pair.parent),
        children: leaves.map(filename).join(', '),
      }),
    }
  }

  const a = first.origin
  const b = first.target
  if (!a || !b) return
  const source: Node = { role: t('liveOps.eventOrigin'), name: a.name, detail: a.ip, icon: Monitor, party: a }
  const destination: Node = {
    role: t('liveOps.eventDestination'),
    name: b.name,
    detail: b.ip,
    icon: Server,
    party: b,
  }
  const sameEndpoint = (p: Party | undefined, q: Party) =>
    !!p &&
    p.ip === q.ip &&
    p.host === q.host &&
    p.domain === q.domain &&
    (!!p.ip || !!p.host || !!p.domain || p.user === q.user)
  const related = observations.filter((o) => sameEndpoint(o.origin, a) && sameEndpoint(o.target, b))
  const ordered = related.slice().sort((x, y) => (time(x) || 0) - (time(y) || 0))
  const ports = distinct(
    related.flatMap(({ event }) => {
      const port = event.target?.port
      return port != null && Number.isInteger(port) && port > 0 && port <= 65535 ? [port] : []
    }),
  )
  const results = distinct(related.map((o) => text(o.event.actionResult)).filter(Boolean))
  const protocol = text(first.event.protocol)
  const action = text(first.event.action)
  if (template === 'kerberosTicket') {
    const leaves = distinct(related.map((o) => service(o.event)).filter(Boolean))
    if (!leaves.length) return
    return {
      family: 'tickets',
      nodes: [{ ...source, role: label('requester') }],
      leaves,
      title: t('liveOps.kb.kerberosTicket'),
      details: [b.name, label('services', { n: leaves.length })],
      summary: label('ticketSummary', { source: a.name, target: b.name }),
    }
  }
  if (template === 'scan' && ports.length) {
    return {
      family: 'scan',
      nodes: [{ ...source, name: a.ip || a.name, icon: Radar }, destination],
      title: t('liveOps.observedPorts', { count: ports.length }),
      details: results,
      leaves: ports.map(String),
      summary: label('scanSummary', { source: a.ip || a.name, target: b.name }),
    }
  }
  if (template === 'bruteForce' || (template === 'lateral' && /brute force/i.test(scene.title))) {
    const strip = ordered.filter((o) => !!text(o.event.actionResult))
    if (!strip.length) return
    const users = distinct(strip.map((o) => o.target?.user || o.origin?.user).filter(Boolean))
    const failures = strip.filter((o) => /^(failure|failed|denied)$/i.test(text(o.event.actionResult))).length
    const successes = strip.filter((o) => /^success$/i.test(text(o.event.actionResult))).length
    return {
      family: 'auth',
      strip,
      nodes: [
        { ...source, icon: Globe2, name: a.ip || a.name, detail: first.event.origin?.geolocation?.city },
        {
          role: label('authentication'),
          name: users.length === 1 ? users[0]! : protocol.toUpperCase() || t('liveOps.kb.identity'),
          icon: KeyRound,
        },
        { ...destination, role: label('signInService') },
      ],
      title: label('outcomes'),
      details: [
        label('failed', { n: failures }),
        label('success', { n: successes }),
        ...results.filter((r) => !/^(failure|failed|denied|success)$/i.test(r)),
      ],
      summary: label('authSummary', { source: a.ip || a.name, target: b.name }),
    }
  }
  if ((template === 'outbound' || template === 'c2tunnel') && sensor && !/^dns$/i.test(protocol)) {
    const strip = ordered.filter((o) => Number.isFinite(time(o)))
    if (strip.length < 2 || time(strip[0]) === time(strip[strip.length - 1])) return
    return {
      family: 'beacon',
      strip,
      nodes: [
        source,
        { role: t('alerts.fields.dataSource'), name: sensor, icon: RadioTower },
        { ...destination, icon: Globe2, name: b.domain || b.name },
      ],
      title: t('liveOps.kb.outbound'),
      details: [
        label('records', { n: strip.length }),
        ...distinct(
          strip.flatMap((o) => (o.event.target?.port ? [label('port', { port: o.event.target.port })] : [])),
        ),
      ],
      summary: label('beaconSummary', { source: a.name, target: b.domain || b.name }),
    }
  }
  if (
    /^dns$/i.test(protocol) &&
    b.domain &&
    b.ip &&
    ['webAttack', 'network', 'outbound', 'perimeterDetect'].includes(template)
  ) {
    return {
      family: 'dns',
      nodes: [
        source,
        { role: label('resolver'), name: b.ip, icon: Network },
        { role: label('domain'), name: b.domain, icon: Globe2, party: b },
      ],
      title: label('dns'),
      details: [
        label('records', { n: related.filter((o) => /^dns$/i.test(text(o.event.protocol))).length }),
        sensor || protocol,
      ],
      summary: label('dnsSummary', { source: a.name, resolver: b.ip, domain: b.domain }),
    }
  }
  if (template === 'lateral' && protocol) {
    return {
      family: 'lateral',
      nodes: [
        source,
        {
          role: label('protocol'),
          name: protocol.toUpperCase(),
          detail: first.event.target?.user || first.event.origin?.user,
          icon: Fingerprint,
        },
        destination,
      ],
      title: t('liveOps.kb.lateral'),
      details: results.length ? results : [protocol],
      summary: label('lateralSummary', { source: a.name, target: b.name, protocol: protocol.toUpperCase() }),
    }
  }
  if (template === 'perimeterDetect' && sensor && (action || results.length)) {
    return {
      family: 'perimeter',
      nodes: [
        { ...source, icon: Globe2, name: a.ip || a.name },
        { role: label('inspection'), name: sensor, icon: ShieldCheck },
        destination,
      ],
      title: t('liveOps.kb.perimeterDetect'),
      details: distinct([action, ...results].filter(Boolean)),
      summary: label('perimeterSummary', { sensor, source: a.ip || a.name, target: b.name }),
    }
  }
  if ((template === 'cloud' || /cloudtrail/i.test(scene.title)) && action) {
    return {
      family: 'cloud',
      nodes: [
        { ...source, icon: UserRound, name: a.user || a.name },
        { role: label('audit'), name: action, icon: Cloud },
        { ...destination, icon: Cloud },
      ],
      title: label('outcome'),
      details: results.length ? results : [sensor || action],
      summary: label('cloudSummary', { user: a.user || a.name, action, target: b.name }),
    }
  }
}

function Endpoint({ node, select, selected }: Selection & { node: Node }) {
  const Icon = node.icon
  const contents = (
    <>
      <span className="story-node-icon">
        <Icon size={30} strokeWidth={1.6} />
      </span>
      <span className="story-role">{node.role}</span>
      <strong>{node.name}</strong>
      {node.detail && node.detail !== node.name && <small>{node.detail}</small>}
    </>
  )
  const party = node.party
  return party ? (
    <button
      type="button"
      className="story-node"
      aria-pressed={party.id === selected}
      onClick={() => select(party)}
    >
      {contents}
    </button>
  ) : (
    <div className="story-node">{contents}</div>
  )
}

// A pair can add a comparison below the native map. The map itself still plays every observation.
export function travelStops(scene: Scene) {
  const points = scene.observations
    .flatMap((o) => {
      const g = signInLocation(o.event)
      const user = text(o.event.origin?.user)
      const at = time(o)
      if (!g || !o.origin || !user || user !== o.origin.user || !Number.isFinite(at)) return []
      return [
        {
          city: text(g.city) || text(g.country) || [g.latitude, g.longitude].join(', '),
          ip: o.event.origin?.ip,
          party: o.origin,
          user,
          at,
          x: g.longitude,
          y: g.latitude,
          success: /^success$/i.test(text(o.event.actionResult)),
        },
      ]
    })
    .sort((a, b) => a.at - b.at)
  const b = points.at(-1)
  const a = b && points.find((p) => p.user === b.user && p.at < b.at && (p.x !== b.x || p.y !== b.y))

  if (a && b) return [a, b] as const
}

type Stops = ReturnType<typeof travelStops>

function TravelDetails({ stops, select, selected }: Selection & { stops: NonNullable<Stops> }) {
  const { t } = useTranslation()
  const { prefs } = useDateFormat()
  const [a, b] = stops
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: prefs.timezone === 'system' ? undefined : prefs.timezone,
  })
  const minutes = Math.round((b.at - a.at) / 60_000)
  return (
    <div className="attack-story" data-family="travel">
      <div className="story-stops">
        {stops.map((p, i) => (
          <button key={i} type="button" aria-pressed={selected === p.party.id} onClick={() => select(p.party)}>
            <span className="story-role">
              {clock.format(p.at)} · {t('liveOps.diagram.signIn', { n: i + 1 })}
            </span>
            <strong>{p.city}</strong>
            {p.ip && <small>{p.ip}</small>}
          </button>
        ))}
      </div>
      <p className="story-summary">
        <KeyRound size={16} />
        <span>
          {t(a.success && b.success && minutes > 1 ? 'liveOps.diagram.travel' : 'liveOps.diagram.travelEvents', {
            user: a.user,
            minutes,
          })}
        </span>
      </p>
      <button type="button" className="story-map-inspect" onClick={() => select(b.party)}>
        {t('liveOps.diagram.inspect')} <ArrowRight size={13} />
      </button>
    </div>
  )
}

function Branches({ story, ...selection }: Selection & { story: Story }) {
  const { t } = useTranslation()
  const process = story.family === 'process'
  const leaves = story.leaves ?? []
  const count = Math.max(1, leaves.length)
  return (
    <div className="story-branches">
      <Endpoint node={story.nodes[0]} {...selection} />
      <svg viewBox={`0 0 100 ${count * 40}`} preserveAspectRatio="none" aria-hidden="true">
        {leaves.map((name, i) => (
          <path
            key={name}
            d={`M0 ${count * 20} C52 ${count * 20},48 ${i * 40 + 20},100 ${i * 40 + 20}`}
            fill="none"
            stroke="var(--story-accent)"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="story-leaves">
        {leaves.map((name) => (
          <div key={name}>
            {process ? <Terminal size={19} /> : <Ticket size={19} />}
            <span>
              <small>{t(process ? 'liveOps.childProcess' : 'liveOps.diagram.ticket')}</small>
              <strong title={name}>{process ? filename(name) : name}</strong>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function PortFan({ story, ...selection }: Selection & { story: Story }) {
  const { t } = useTranslation()
  const target = story.nodes[1]
  return (
    <div className="story-port-fan">
      <Endpoint node={story.nodes[0]} {...selection} />
      <div className="story-scan-field">
        <button
          className="story-scan-target"
          type="button"
          aria-pressed={selection.selected === target.party?.id}
          onClick={() => target.party && selection.select(target.party)}
        >
          <Radar size={23} />
          <div>
            <span className="story-role">{t('liveOps.diagram.scanned')}</span>
            <strong>{target.name}</strong>
          </div>
        </button>
        <div className="story-ports">
          {story.leaves?.map((port) => (
            <span key={port}>{port}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

export function AttackDetails({
  alert,
  scene,
  stops,
  ...selection
}: Selection & { alert: Alert; scene: Scene; stops?: Stops }) {
  const { t } = useTranslation()
  const { formatTime } = useDateFormat()
  if (stops) return <TravelDetails stops={stops} {...selection} />
  const story = storyFor(alert, scene, t)
  if (!story) return null
  const { family, strip } = story
  return (
    <div className="attack-story" data-family={family}>
      {family === 'scan' ? (
        <PortFan story={story} {...selection} />
      ) : family === 'process' || family === 'tickets' ? (
        <Branches story={story} {...selection} />
      ) : (
        <div className="story-route">
          {story.nodes.map((node, i) => (
            <div className="story-hop" key={i}>
              {i > 0 && (
                <span className="story-wire">
                  <ArrowRight size={15} />
                </span>
              )}
              <Endpoint node={node} {...selection} />
            </div>
          ))}
        </div>
      )}
      <div className="story-signal">
        <span className="story-role">{story.title}</span>
        {strip && (
          <div className="story-strip" aria-hidden="true">
            {strip.map((o, i) => (
              <i
                key={i}
                data-result={text(o.event.actionResult).toLowerCase()}
                title={Number.isFinite(time(o)) ? formatTime(time(o)) : undefined}
                style={
                  family === 'beacon'
                    ? {
                        left:
                          (100 * (time(o) - time(strip[0]))) / (time(strip[strip.length - 1]) - time(strip[0])) +
                          '%',
                      }
                    : undefined
                }
              />
            ))}
          </div>
        )}
        <div className="story-values">
          {story.details.map((detail, i) => (
            <span key={i}>{detail}</span>
          ))}
        </div>
      </div>
      <p className="story-summary">
        <Braces size={16} />
        <span>{story.summary}</span>
      </p>
    </div>
  )
}
