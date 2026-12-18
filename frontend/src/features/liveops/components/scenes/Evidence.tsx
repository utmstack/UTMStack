import type { AlertEventItem } from '@/features/alerts/types/alert.types'
import { tsMs } from '../../model'
import {
  Activity,
  Ban,
  Server,
  UserRound,
  Archive,
  ArrowDownToLine,
  ArrowUpRight,
  Blocks,
  Braces,
  Bug,
  Cable,
  Cloud,
  Database,
  EyeOff,
  FileKey2,
  FileX2,
  Fingerprint,
  Globe2,
  KeyRound,
  Layers,
  LockKeyhole,
  Mail,
  Network,
  Radar,
  ScanLine,
  ShieldAlert,
  SquareTerminal,
  Unplug,
  UserCog,
  Workflow,
} from 'lucide-react'
import { usePalette } from '../../hooks/usePalette'
import type { Fact, Party, TemplateId } from '../../model'
import { MachineNode } from '../MachineNode'
import { Packet } from '../Packet'
import { easeOut, prog, type Pt } from '../geometry'
import { mapBounds, observationPath, proj } from './world'
import land from './world-land.json'
import type { SceneProps } from './SceneProps'

const glyph = {
  system: Activity,
  discovery: Radar,
  collection: Archive,
  execution: SquareTerminal,
  network: Network,
  identity: Fingerprint,
  bruteForce: KeyRound,
  lateral: Network,
  processInjection: Blocks,
  webAttack: Braces,
  phishing: Mail,
  credDump: Database,
  dataDestruction: FileX2,
  toolDownload: ArrowDownToLine,
  c2tunnel: Cable,
  outbound: ArrowUpRight,
  ransomware: FileKey2,
  persistence: Layers,
  exfil: Archive,
  defenseEvasion: EyeOff,
  privEsc: LockKeyhole,
  userExec: SquareTerminal,
  kerberosTicket: KeyRound,
  vmEscape: Unplug,
  accountChange: UserCog,
  powershellAbuse: SquareTerminal,
  softwareDeploy: Workflow,
  scan: Radar,
  malware: Bug,
  travel: Globe2,
  cloud: Cloud,
  iocMatch: Fingerprint,
  perimeterDetect: ScanLine,
  reverseShell: SquareTerminal,
  anomaly: Activity,
  generic: ShieldAlert,
} satisfies Record<TemplateId, typeof Activity>

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…')

function Field({
  f,
  x,
  y,
  width,
  color,
  t,
  delay = 0,
}: {
  f: Fact
  x: number
  y: number
  width: number
  color: string
  t: number
  delay?: number
}) {
  const p = usePalette()
  const u = easeOut(prog(t, delay, delay + 450))
  const limit = Math.floor((width - 28) / 9.2)
  const filename = /process|image|file|path/i.test(f.path) && /[\\/]/.test(f.value)
  const value = filename && f.value.length > limit ? '…' + f.value.slice(1 - limit) : clip(f.value, limit)
  return (
    <g opacity={u} transform={`translate(${x + 10 * (1 - u)} ${y})`}>
      <title>{[f.eventId, f.path, f.value].filter(Boolean).join(' · ')}</title>
      <rect width={width} height={52} rx={8} fill={p.surface} stroke={p.line} />
      <path d="M2 12v28" stroke={color} strokeWidth={3} strokeLinecap="round" />
      <text x={15} y={18} fill={p.textMuted} fontSize={12}>
        {clip(f.path, Math.floor(width / 7))}
      </text>
      <text x={15} y={39} fill={p.text} fontFamily="monospace" fontSize={15}>
        {value}
      </text>
    </g>
  )
}

function Node({ entity, point, props }: { entity?: Party; point: Pt; props: SceneProps }) {
  return entity ? (
    <MachineNode
      party={entity}
      at={point}
      t={props.t}
      r={34}
      state="active"
      selected={props.selectedId === entity.id}
      onSelect={props.onSelect}
    />
  ) : null
}

// A field on one side of an event belongs to that side. Raw vendor fields alone establish no owning host.
function EvidenceNode({ facts, props, point }: { facts: Fact[]; props: SceneProps; point: Pt }) {
  const parties = new Set(facts.map((f) => f.subject).filter((q): q is Party => !!q))
  if (parties.size > 1) return null
  const subject = [...parties][0]
  return <Node entity={subject} point={point} props={props} />
}

export function EvidenceFooter({ facts, t }: { facts: Fact[]; t: number }) {
  const p = usePalette()
  const footer = facts.slice(0, 3)
  return (
    <>
      {footer.map((f, i) => (
        <Field
          key={f.path + i}
          x={54 + i * (900 / footer.length)}
          y={397}
          width={900 / footer.length - 10}
          f={f}
          color={p.internal}
          t={t}
          delay={180 + i * 180}
        />
      ))}
    </>
  )
}

function Frame({ props, children, facts }: { props: SceneProps; children: React.ReactNode; facts?: Fact[] }) {
  const { scene, t, tr } = props
  const p = usePalette()
  const Icon = glyph[scene.template]
  const first = scene.observations[0]
  const identities: [string, Party | undefined][] = [
    ['target', scene.target],
    ['adversary', scene.adversary],
    ['event.target', first?.target],
    ['event.origin', first?.origin],
  ]
  const visible = identities
    .filter((row, i) => row[1] && identities.slice(0, i).every((other) => other[1] !== row[1]))
    .slice(0, 2)
  return (
    <g>
      <rect x={36} y={66} width={928} height={400} rx={15} fill={p.surface} stroke={p.line} />
      <svg x={37} y={122} width={926} height={262}>
        <defs>
          <pattern id="lo-dots" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M0 4V0h4" stroke={p.textFaint} strokeOpacity={0.26} fill="none" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={p.surfaceAlt} />
        <rect width="100%" height="100%" fill="url(#lo-dots)" />
      </svg>
      <rect x={53} y={78} width={40} height={36} rx={8} fill={p.internal} fillOpacity={0.12} />
      <Icon x={62} y={85} width={23} height={23} color={p.internal} />
      <text x={105} y={102} fontSize={18} fontWeight={600} fill={p.text}>
        {tr('liveOps.kb.' + scene.template)}
      </text>
      {visible.map(([role, party], i) => {
        if (!party) return null
        const kind = party.host ? 'host' : party.ip ? 'ip' : party.domain ? 'domain' : 'user'
        const field = party.hostSource ?? role + '.' + kind
        const label =
          scene.template === 'anomaly' && role === 'adversary' && party.role !== 'attacker'
            ? tr('liveOps.anomalySubject')
            : field
        return (
          <text
            key={role}
            x={934}
            y={91 + i * 18}
            textAnchor="end"
            fontFamily="monospace"
            fontSize={13}
            fill={p.textSoft}
            data-identity-role={role}
          >
            <title>
              {field} · {party.name}
            </title>
            {label} · {clip(party.name, 45)}
          </text>
        )
      })}
      {children}
      <path d="M36 384h928" stroke={p.line} />
      <EvidenceFooter facts={facts ?? scene.evidence} t={t} />
    </g>
  )
}

function Hub({ props, x, y, size = 36 }: { props: SceneProps; x: number; y: number; size?: number }) {
  const p = usePalette()
  const Icon = glyph[props.scene.template]
  const u = prog(props.t, 150, 1650)
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        x={-size - 5}
        y={-size - 5}
        width={2 * size + 10}
        height={2 * size + 10}
        rx={size / 2}
        fill={p.internal}
        fillOpacity={0.07}
      />
      <rect
        x={-size}
        y={-size}
        width={2 * size}
        height={2 * size}
        rx={size / 2}
        fill={p.surface}
        stroke={p.internal}
        strokeOpacity={0.5}
      />
      <path
        d={`M${-size / 2} ${size}h${size}`}
        stroke={p.internal}
        strokeWidth={2}
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={1 - u}
      />
      <Icon x={-size / 2} y={-size / 2} width={size} height={size} color={p.internal} strokeWidth={1.6} />
    </g>
  )
}

function Endpoint({ party, path, x, sceneProps }: { party: Party; path: string; x: number; sceneProps: SceneProps }) {
  const p = usePalette()
  const { scene, tr, onSelect, selectedId } = sceneProps
  const actor = party.role === 'attacker'
  const victim = party === scene.target || party.alertSide === 'target'
  const tone = actor ? p.attacker : victim ? p.internal : p.textSoft
  const label = actor
    ? 'actorRole'
    : victim
      ? 'targetRole'
      : path === 'event.origin'
        ? 'eventOrigin'
        : 'eventDestination'
  const Icon = party.host ? Server : party.ip || party.domain ? Globe2 : UserRound
  const detail = [
    ...new Set([party.ip, party.domain, party.user].filter((v): v is string => !!v && v !== party.name)),
  ].join(' · ')
  return (
    <g
      transform={`translate(${x} 176)`}
      role="button"
      aria-label={party.name}
      aria-pressed={selectedId === party.id}
      tabIndex={0}
      data-party={party.id}
      className="lo-endpoint"
      onClick={() => onSelect(party)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(party)
        }
      }}
    >
      <title>{[tr('liveOps.' + label), path, party.name, detail].filter(Boolean).join(' · ')}</title>
      <rect
        width={258}
        height={127}
        rx={12}
        fill={p.surface}
        stroke={selectedId === party.id ? tone : p.line}
        strokeWidth={1.5}
      />
      <rect x={15} y={15} width={34} height={34} rx={8} fill={tone} fillOpacity={0.12} />
      <Icon x={22} y={22} width={20} height={20} color={tone} />
      <text x={59} y={37} fontSize={15} fontWeight={650} fill={tone}>
        {tr('liveOps.' + label)}
      </text>
      <text x={17} y={78} fill={p.text} fontSize={19} fontWeight={600} fontFamily="monospace">
        {clip(party.name, 19)}
      </text>
      <text x={17} y={106} fill={p.textSoft} fontSize={14} fontFamily="monospace">
        {clip(detail || path, 26)}
      </text>
      {detail && (
        <text x={17} y={150} fontSize={13} fill={p.textMuted}>
          {path}
        </text>
      )}
    </g>
  )
}

// Place each event's origin on the left, preserving the role assigned by the rule or feed.
export function NetworkScene(props: SceneProps) {
  const { scene, t, tr } = props
  const p = usePalette()
  const obs = [...scene.observations].sort((a, b) => ts(a.time) - ts(b.time))
  const interval = 7000 / Math.max(1, obs.length)
  const i = Math.min(obs.length - 1, Math.floor(t / interval))
  const o = obs[i]
  const left = o ? o.origin : scene.adversary
  const right = o ? o.target : scene.target
  const observedPair =
    o?.origin &&
    o?.target &&
    (o.event.protocol ||
      o.event.target?.port != null ||
      o.event.origin?.port != null ||
      (o.origin.ip && o.target.ip) ||
      /connection|network|transfer/i.test(o.event.action ?? ''))
  const stopped =
    /^(denied|failed|blocked)$/i.test(o?.event.actionResult ?? '') ||
    /^(block(ed)?|deny|denied|drop(ped)?)$/i.test(o?.event.action ?? '')
  const color = stopped ? p.warn : p.internal
  const start = { x: 323, y: 238 },
    end = { x: stopped ? 638 : 677, y: 238 }
  const protocol = [o?.event.protocol, o?.event.target?.port].filter((v) => v != null && v !== '').join(' · ')
  const signature = scene.evidence.find((f) => f.path === 'log.alert.signature' && f.eventId === o?.event.id)
  const detail = scene.indicator?.value || signature?.value || o?.event.action
  const bytes = scene.template === 'exfil' ? o?.event.origin?.bytesSent : undefined
  return (
    <Frame
      props={props}
      facts={
        scene.indicator
          ? [scene.indicator, ...scene.evidence.filter((f) => f.path !== scene.indicator?.path)]
          : undefined
      }
    >
      {observedPair && (
        <>
          <path d={`M${start.x} 238H${end.x}`} stroke={color} strokeWidth={2} strokeOpacity={0.55} />
          <Packet a={start} b={end} u={prog(t, i * interval, (i + 1) * interval)} tone={color} r={5} />
          {stopped ? (
            <Ban x={end.x - 9} y={229} width={18} height={18} color={color} fill={p.surface} />
          ) : (
            <path d="m666 232 7 6-7 6" fill="none" stroke={color} strokeWidth={2} />
          )}
        </>
      )}
      {left && (
        <Endpoint party={left} path={o ? 'event.origin' : 'adversary'} x={right ? 65 : 371} sceneProps={props} />
      )}
      {right && <Endpoint party={right} path={o ? 'event.target' : 'target'} x={left ? 677 : 371} sceneProps={props} />}
      {left && right && <Hub props={props} x={500} y={191} size={23} />}
      {!left && !right && (
        <>
          <Hub props={props} x={500} y={209} />
          <text x={500} y={285} textAnchor="middle" fill={p.textSoft} fontSize={16}>
            {tr('liveOps.noEndpoint')}
          </text>
        </>
      )}
      {detail && (
        <text x={500} y={left && right ? 280 : 347} textAnchor="middle" fill={p.text} fontSize={16} fontWeight={600}>
          <title>{detail}</title>
          {clip(detail, left && right ? 30 : 72)}
        </text>
      )}
      {o && (protocol || o.event.actionResult || bytes != null) && (
        <text x={500} y={left && right ? 306 : 370} textAnchor="middle" fill={color} fontSize={14}>
          {[protocol, o.event.actionResult, bytes != null ? 'origin.bytesSent · ' + bytes : undefined]
            .filter(Boolean)
            .join(' · ')}
        </text>
      )}
    </Frame>
  )
}

function selectFacts(facts: Fact[], pattern: RegExp) {
  const selected = facts.filter((f) => pattern.test(f.path))
  return (selected.length ? selected : facts).slice(0, 3)
}

// Connect each exhibit to the detection. Sibling processes are observations, never an inferred ancestry.
export function ArtifactScene(props: SceneProps) {
  const { scene, t } = props
  const p = usePalette()
  const files = /file|path|hash|malware|registry|task|service|process|command|script/i
  const rows = selectFacts(scene.evidence, files)
  const A = { x: 345, y: 235 }
  return (
    <Frame props={props} facts={scene.evidence.filter((f) => !rows.includes(f))}>
      <EvidenceNode facts={rows} point={{ x: 165, y: 226 }} props={props} />
      <Hub props={props} {...A} />
      {rows.map((f, i) => {
        const y = 133 + i * 76
        const u = prog(t, 380 + i * 750, 1250 + i * 750)
        return (
          <g key={f.path + i}>
            <path
              d={`M390 235H440V${y + 25}H515`}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1 - u}
              stroke={p.internal}
              opacity={0.65}
              fill="none"
            />
            <Field f={f} x={515} y={y} width={412} color={i === 0 ? p.cloud : p.internal} t={t} delay={550 + i * 750} />
          </g>
        )
      })}
    </Frame>
  )
}

// The ledger reveals attached records in timestamp order. It does not extrapolate totals from the sample.
export function LedgerScene(props: SceneProps) {
  const { scene, t, tr } = props
  const p = usePalette()
  const rows = [...scene.observations].sort((a, b) => ts(a.time) - ts(b.time)).slice(-3)
  return (
    <Frame props={props}>
      <Hub props={props} x={179} y={226} size={47} />
      <text x={179} y={312} textAnchor="middle" fill={p.text} fontSize={16}>
        {clip(scene.target?.user || scene.adversary?.user || scene.title, 26)}
      </text>
      {rows.length ? (
        rows.map((r, i) => {
          const at = 151 + i * 68
          const tone = r.event.actionResult === 'success' ? p.ok : p.internal
          return (
            <g key={i} opacity={prog(t, 320 + i * 820, 800 + i * 820)}>
              <path d={`M322 ${at + 24}H922`} stroke={p.line} />
              <circle cx={338} cy={at + 24} r={5} fill={tone} />
              <text x={360} y={at + 13} fill={p.textMuted} fontFamily="monospace" fontSize={12}>
                {clip(r.time || r.event.id || tr('liveOps.observedEvent'), 46)}
              </text>
              <text x={360} y={at + 46} fontSize={16} fill={p.text}>
                {clip(
                  [r.event.action, r.origin?.user || r.origin?.name, r.target?.name, r.event.actionResult]
                    .filter(Boolean)
                    .join(' · ') ||
                    r.event.dataType ||
                    scene.title,
                  62,
                )}
              </text>
            </g>
          )
        })
      ) : (
        <text x={369} y={239} fill={p.textMuted} fontSize={17}>
          {tr('liveOps.noEventDetail')}
        </text>
      )}
    </Frame>
  )
}
const ts = (s?: string) => (s ? tsMs(s) || 0 : 0)

export function DetectionScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  const rows = selectFacts(scene.evidence, /^log\.|^action|\.user$/)
  return (
    <Frame props={props} facts={scene.evidence.filter((f) => !rows.includes(f))}>
      <g transform="translate(228 235)">
        {[56, 76, 96].map((r) => (
          <circle key={r} r={r} stroke={p.internal} fill="none" opacity={0.19} />
        ))}
        <path d="M0 0L0 -96A96 96 0 0 1 48 -83Z" fill={p.internal} opacity={0.16} transform={`rotate(${t / 26})`} />
      </g>
      <Hub props={props} x={228} y={235} size={36} />
      {rows.map((f, i) => (
        <Field key={i} f={f} x={440} y={140 + i * 73} width={466} color={p.cloud} t={t} delay={300 + i * 680} />
      ))}
    </Frame>
  )
}

export function signInLocation(event: AlertEventItem) {
  const geo = event.origin?.geolocation
  function valid(lat: unknown, lon: unknown) {
    return (
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      Math.abs(lat) <= 90 &&
      typeof lon === 'number' &&
      Number.isFinite(lon) &&
      Math.abs(lon) <= 180
    )
  }
  if (geo && valid(geo.latitude, geo.longitude))
    return {
      latitude: geo.latitude!,
      longitude: geo.longitude!,
      city: geo.city,
      country: geo.country,
      path: 'origin.geolocation',
    }
  // Azure Event Hub moves properties.location to log.propertiesLocation. The rename
  // plugin can serialize the object as JSON text. Both coordinates must come from it.
  const log = event.log
  if (event.dataType !== 'azure' || (log?.azureKind !== 'signin' && log?.azureKind !== 'risk')) return
  let location = log.propertiesLocation
  if (typeof location === 'string') {
    try {
      location = JSON.parse(location)
    } catch {
      return
    }
  }
  if (!location || typeof location !== 'object') return
  const { geoCoordinates, city, countryOrRegion } = location as Record<string, unknown>
  if (!geoCoordinates || typeof geoCoordinates !== 'object') return
  const { latitude, longitude } = geoCoordinates as Record<string, unknown>
  if (valid(latitude, longitude))
    return {
      latitude: latitude as number,
      longitude: longitude as number,
      city: typeof city === 'string' ? city : undefined,
      country: typeof countryOrRegion === 'string' ? countryOrRegion : undefined,
      path: 'log.propertiesLocation.geoCoordinates',
    }
}

export function TravelScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  const points = scene.observations
    .flatMap((o) => {
      const geo = signInLocation(o.event)
      if (!geo) return []
      return [
        {
          ...proj(geo.longitude, geo.latitude),
          geo,
          label: geo.city || geo.country || o.event.origin?.ip || '',
          time: tsMs(o.time),
          observed: o.time,
          user: o.event.origin?.user,
          party: o.origin,
          id: o.event.id,
        },
      ]
    })
    .sort(
      (a, b) => (Number.isFinite(a.time) ? a.time : -Infinity) - (Number.isFinite(b.time) ? b.time : -Infinity),
    )
  const previous = new Map<string, (typeof points)[number]>()
  const shown = points[points.length - 1]
  const map = (
    <>
      <svg x={mapBounds.x} y={mapBounds.y} width={mapBounds.width} height={mapBounds.height} viewBox="0 0 360 180">
        {!props.expandedMap && (
          <>
            <rect width={360} height={180} rx={4} fill={p.surface} stroke={p.line} />
            <path
              d="M0 45h360M0 90h360M0 135h360M90 0v180M180 0v180M270 0v180"
              stroke={p.line}
              fill="none"
              strokeWidth={0.6}
            />
          </>
        )}
        <path
          d={land}
          fill={p.textFaint}
          fillOpacity={0.75}
          stroke={p.textDim}
          strokeWidth={0.25}
          fillRule="evenodd"
        />
      </svg>
      {points.map((q, i) => {
        const prev = q.user ? previous.get(q.user) : undefined
        if (q.user && Number.isFinite(q.time)) previous.set(q.user, q)
        const delay = 200 + (1800 * i) / points.length
        const link = prev && q.time > prev.time ? observationPath(prev, q) : ''
        const arc =
          link && props.expandedMap && prev && !link.includes('M', 1)
            ? `M${prev.x} ${prev.y} Q${(prev.x + q.x) / 2} ${Math.max(mapBounds.y, Math.min(prev.y, q.y) - 54)} ${q.x} ${q.y}`
            : link
        return (
          <g key={i} opacity={easeOut(prog(t, delay, delay + 500))}>
            {arc && (
              <path
                d={arc}
                data-observation-link=""
                fill="none"
                stroke={p.cloud}
                strokeWidth={2}
                strokeDasharray={props.expandedMap ? undefined : '3 4'}
              />
            )}
            {arc && props.expandedMap && (
              <path
                className="story-trace"
                d={arc}
                fill="none"
                stroke={p.text}
                strokeWidth={2.4}
                strokeDasharray="3 139"
              />
            )}
            <g
              role={q.party ? 'button' : undefined}
              aria-label={q.label || q.party?.name}
              tabIndex={q.party ? 0 : undefined}
              onClick={() => q.party && props.onSelect(q.party)}
              onKeyDown={(e) => {
                if (q.party && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  props.onSelect(q.party)
                }
              }}
            >
              <title>
                {[q.id, q.geo.path, q.geo.latitude + ', ' + q.geo.longitude, q.label, q.user, q.observed]
                  .filter(Boolean)
                  .join(' · ')}
              </title>
              <circle cx={q.x} cy={q.y} r={10} fill={p.cloud} fillOpacity={0.24} />
              <circle cx={q.x} cy={q.y} r={4} fill={p.cloud} stroke={p.surface} strokeWidth={1.5} />
              {props.expandedMap && q.label && (
                <text
                  className="story-pin-label"
                  x={q.x}
                  y={q.y + (q.y > mapBounds.y + mapBounds.height - 20 ? -12 : 17)}
                  textAnchor={
                    q.x < mapBounds.x + 60 ? 'start' : q.x > mapBounds.x + mapBounds.width - 60 ? 'end' : 'middle'
                  }
                >
                  {clip(q.label, 25)}
                </text>
              )}
            </g>
          </g>
        )
      })}
    </>
  )
  if (props.expandedMap) return map
  return (
    <Frame props={props}>
      {map}
      <Globe2 x={594} y={166} width={28} height={28} color={p.cloud} />
      <text x={594} y={225} fill={p.text} fontWeight={600} fontSize={18}>
        {clip(shown?.label || (shown ? shown.geo.path : props.tr('liveOps.noCoordinates')), 34)}
      </text>
      {shown &&
        [shown.geo.latitude + ', ' + shown.geo.longitude, shown.user, shown.observed, shown.geo.path]
          .filter(Boolean)
          .map((v, i) => (
            <text key={i} x={594} y={252 + i * 25} fontSize={14} fontFamily="monospace" fill={p.textSoft}>
              <title>{v}</title>
              {clip(v!, 39)}
            </text>
          ))}
    </Frame>
  )
}

export function AnomalyScene(props: SceneProps) {
  const { scene, t } = props
  const p = usePalette()
  // The detector publishes its measured baseline in the description, not in separate numeric columns.
  const text = scene.description || ''
  const volume = text.match(
    /(\d+) events were recorded today \(UTC\), compared with a usual average of ([\d.]+) per day\./,
  )
  const hour = text.match(/Logged in at ([\d:]+ \w+), outside the usual login time around ([\d:]+ UTC)/)
  const ip = text.match(/Logged in from ([\da-fA-F:.]+), an unfamiliar source IP address/)
  const facts = [
    ...(hour ? [{ path: props.tr('liveOps.loginTime'), value: hour[1] + ' / ' + hour[2] }] : []),
    ...(ip ? [{ path: props.tr('liveOps.unfamiliarIp'), value: ip[1] }] : []),
  ]
  const who =
    scene.observations.find((o) => o.origin?.user)?.origin ?? (scene.adversary?.user ? scene.adversary : undefined)
  return (
    <Frame props={props} facts={facts.length ? facts : scene.evidence}>
      <Node entity={who} point={{ x: 192, y: 218 }} props={props} />
      {volume ? (
        [volume[1], volume[2]].map((v, i) => {
          const w = (380 * Number(v)) / Math.max(1, Number(volume[1]), Number(volume[2]))
          const y = 173 + i * 89
          return (
            <g key={i}>
              <text x={379} y={y} fill={p.textSoft} fontSize={15}>
                {props.tr(i ? 'liveOps.usualVolume' : 'liveOps.observedVolume')}
              </text>
              <rect x={379} y={y + 12} width={380} height={15} rx={7} fill={p.line} />
              <rect
                x={379}
                y={y + 12}
                width={w * easeOut(prog(t, 350, 1800))}
                height={15}
                rx={7}
                fill={i ? p.internal : p.cloud}
              />
              <text x={789} y={y + 25} fill={p.text} fontSize={20} fontFamily="monospace">
                {v}
              </text>
            </g>
          )
        })
      ) : (
        <>
          <Hub props={props} x={622} y={220} />
          <text x={622} y={294} fill={p.text} textAnchor="middle" fontSize={16}>
            {clip(scene.title, 52)}
          </text>
        </>
      )}
    </Frame>
  )
}

export function ScanScene(props: SceneProps) {
  const { scene, t, tr } = props
  const p = usePalette()
  const o = scene.observations[0]
  const ports = [...new Set(scene.observations.map((r) => r.event.target?.port).filter((v) => v != null))]
  const visiblePorts = ports.slice(0, 12)
  const client = o ? o.origin : scene.adversary
  return (
    <Frame props={props}>
      <Node entity={client} point={{ x: 190, y: 212 }} props={props} />
      <g transform="translate(667 244)">
        {[35, 63, 93].map((r) => (
          <circle key={r} r={r} stroke={p.internal} opacity={0.36} fill="none" />
        ))}
        <path d="M0 0L0 -93A93 93 0 0 1 52 -77Z" fill={p.internal} opacity={0.21} transform={`rotate(${t / 21})`} />
        <Radar x={-16} y={-16} width={32} height={32} color={p.internal} />
        {visiblePorts.map((port, i) => {
          const angle = (2 * Math.PI * i) / visiblePorts.length - Math.PI / 2
          const x = 122 * Math.cos(angle),
            y = 92 * Math.sin(angle)
          return (
            <g key={port} opacity={prog(t, i * 200 + 250, i * 200 + 720)}>
              <rect x={x - 27} y={y - 12} width={54} height={24} rx={8} fill={p.surface} stroke={p.cloud} />
              <text x={x} y={y + 4} textAnchor="middle" fill={p.text} fontFamily="monospace" fontSize={13}>
                {port}
              </text>
            </g>
          )
        })}
      </g>
      <text x={667} y={360} textAnchor="middle" fill={p.textMuted} fontSize={14}>
        {tr('liveOps.observedPorts', { count: ports.length })}
      </text>
    </Frame>
  )
}

export function MailScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  const rows = selectFacts(scene.evidence, /email|sender|recipient|subject|delivery/i)
  const u = easeOut(prog(t, 500, 2000))
  return (
    <Frame props={props} facts={scene.evidence.filter((f) => !rows.includes(f))}>
      <g transform="translate(102 173)">
        <rect width={238} height={128} rx={16} fill={p.surface} stroke={p.cloud} strokeWidth={2} />
        <path
          d="M1 4l118 81L237 4M1 126l79 -66m157 66l-79 -66"
          fill="none"
          stroke={p.cloud}
          opacity={0.75}
          strokeWidth={2}
        />
        <g transform={`translate(41 ${28 - u * 53})`}>
          <rect width={156} height={65} rx={8} fill={p.surfaceAlt} stroke={p.internal} />
          <Mail x={15} y={18} width={26} height={26} color={p.internal} />
          <path d="M56 26h73m-73 15h51" stroke={p.textFaint} strokeWidth={3} strokeLinecap="round" />
        </g>
      </g>
      {rows.map((f, i) => (
        <Field key={i} f={f} x={449} y={138 + i * 74} width={460} color={p.cloud} t={t} delay={500 + i * 560} />
      ))}
    </Frame>
  )
}

export function ScriptScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  const script = scene.evidence.find((f) => /command|scriptblock/i.test(f.path))
  const proc = scene.evidence.find((f) => /process|image$/i.test(f.path))
  if (!script && !proc) return <ArtifactScene {...props} />
  const rows = (script?.value || proc!.value).match(/[\s\S]{1,53}/g)?.slice(0, 4) ?? []
  const label = script?.path || proc!.path
  return (
    <Frame props={props}>
      <EvidenceNode facts={[script ?? proc!]} point={{ x: 172, y: 225 }} props={props} />
      <rect x={339} y={133} width={581} height={219} rx={12} fill={p.bg} stroke={p.line} />
      <SquareTerminal x={361} y={149} width={21} height={21} color={p.cloud} />
      <text x={396} y={165} fill={p.textSoft} fontSize={14}>
        {clip(label, 57)}
      </text>
      <path d="M339 181h581" stroke={p.line} />
      {rows.map((row, i) => (
        <text key={i} x={362} y={214 + i * 33} fill={p.text} fontSize={15} fontFamily="monospace">
          {row.slice(0, Math.ceil(row.length * prog(t, i * 360 + 400, i * 360 + 1260)))}
        </text>
      ))}
    </Frame>
  )
}

export function FileScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  const files = scene.evidence
    .filter((f) => /filename|\.file$|\.path$|targetfilename|objectname/i.test(f.path))
    .slice(0, 3)
  if (!files.length) return <ArtifactScene {...props} />
  const Icon = glyph[scene.template]
  return (
    <Frame props={props} facts={scene.evidence.filter((f) => !files.includes(f))}>
      <EvidenceNode facts={files} point={{ x: 156, y: 215 }} props={props} />
      {files.map((f, i) => {
        const x = 324 + i * 197
        const u = easeOut(prog(t, 250 + i * 550, 960 + i * 550))
        return (
          <g key={i} opacity={u} transform={`translate(${x} ${146 + 24 * (1 - u)})`}>
            <title>{f.path + ' · ' + f.value}</title>
            <path
              d="M0 12Q0 0 12 0H138L171 33V163Q171 175 159 175H12Q0 175 0 163Z"
              fill={p.surface}
              stroke={p.internal}
              strokeWidth={1.5}
            />
            <path d="M137 0v34h34" stroke={p.internal} fill="none" />
            <Icon x={17} y={28} width={36} height={36} color={p.cloud} />
            <text x={15} y={97} fill={p.textMuted} fontSize={12}>
              {clip(f.path, 20)}
            </text>
            <text x={15} y={130} fill={p.text} fontFamily="monospace" fontSize={14}>
              {clip(f.value.split(/[\\/]/).pop() || f.value, 17)}
            </text>
          </g>
        )
      })}
    </Frame>
  )
}

export function TicketScene(props: SceneProps) {
  const { scene, t } = props
  const p = usePalette()
  const fields = selectFacts(scene.evidence, /ticket|encryption|preauth|serviceName|requester|\.user$/i)
  const u = easeOut(prog(t, 200, 1150))
  return (
    <Frame props={props} facts={scene.evidence.filter((f) => !fields.includes(f))}>
      <g opacity={u} transform={`translate(${170 + 25 * (1 - u)} 145)`}>
        <path
          d="M15 0h632q15 0 15 15v60a15 15 0 0 0 0 30v62q0 15 -15 15H15q-15 0 -15 -15v-62a15 15 0 0 0 0 -30V15Q0 0 15 0Z"
          fill={p.surface}
          stroke={p.internal}
          strokeWidth={2}
        />
        <path d="M152 7v168" stroke={p.textFaint} strokeDasharray="4 6" />
        <KeyRound x={47} y={52} width={60} height={60} color={p.cloud} strokeWidth={1.5} />
        {fields.map((f, i) => (
          <g key={i} opacity={prog(t, 450 + i * 320, 900 + i * 320)}>
            <title>{f.path + ' · ' + f.value}</title>
            <text x={180} y={30 + i * 54} fill={p.textMuted} fontSize={12}>
              {clip(f.path, 55)}
            </text>
            <text x={180} y={52 + i * 54} fill={p.text} fontFamily="monospace" fontSize={16}>
              {clip(f.value, 46)}
            </text>
          </g>
        ))}
      </g>
    </Frame>
  )
}

export function InjectionScene(props: SceneProps) {
  const { scene, t } = props
  const p = usePalette()
  for (const { event } of scene.observations) {
    const data = event.log?.data as Record<string, unknown> | undefined
    const source = event.log?.eventDataSourceImage ?? data?.SourceImage
    const destination = event.log?.eventDataTargetImage ?? data?.TargetImage
    if (typeof source !== 'string' || !source || typeof destination !== 'string' || !destination) continue
    return (
      <Frame props={props}>
        <Hub props={props} x={500} y={223} size={33} />
        <path
          d="M342 222h105m106 0h105"
          fill="none"
          stroke={p.cloud}
          strokeWidth={2}
          pathLength={1}
          strokeDasharray="1"
          strokeDashoffset={1 - easeOut(prog(t, 450, 1450))}
        />
        <Field
          f={{ path: 'SourceImage', value: source, eventId: event.id }}
          x={64}
          y={196}
          width={282}
          color={p.internal}
          t={t}
        />
        <Field
          f={{ path: 'TargetImage', value: destination, eventId: event.id }}
          x={654}
          y={196}
          width={282}
          color={p.cloud}
          t={t}
          delay={700}
        />
      </Frame>
    )
  }
  return <ArtifactScene {...props} />
}

export function ProcessScene(props: SceneProps) {
  const p = usePalette()
  const { scene, t } = props
  // A parent/child edge requires both fields from the same recorded event.
  const pairs = scene.observations.flatMap((o) => {
    const log = o.event.log
    const data = log?.data as Record<string, unknown> | undefined
    const parent = log?.eventDataParentProcessName ?? data?.ParentProcessName ?? data?.ParentImage
    const child = log?.eventDataNewProcessName ?? data?.NewProcessName ?? data?.Image
    return typeof parent === 'string' && parent && typeof child === 'string' && child ? [{ parent, child }] : []
  })
  if (!pairs.length) return <ArtifactScene {...props} />
  const pair = pairs[0]
  const u = easeOut(prog(t, 700, 2100))
  return (
    <Frame props={props}>
      <Hub props={props} x={175} y={222} />
      <Field
        f={{ path: props.tr('liveOps.parentProcess'), value: pair.parent }}
        x={337}
        y={146}
        width={420}
        color={p.internal}
        t={t}
      />
      <path
        d="M390 198v78h104"
        stroke={p.cloud}
        strokeWidth={2}
        fill="none"
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={1 - u}
      />
      <Field
        f={{ path: props.tr('liveOps.childProcess'), value: pair.child }}
        x={494}
        y={251}
        width={421}
        color={p.cloud}
        t={t}
        delay={1100}
      />
    </Frame>
  )
}
