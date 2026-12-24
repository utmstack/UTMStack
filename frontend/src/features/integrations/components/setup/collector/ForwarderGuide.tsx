import { useMemo, useRef, useState,useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Forward, Server, ShieldCheck } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Section } from '@/features/integrations/components/ui/Section'
import { CodeBlock } from '@/features/integrations/components/ui/CodeBlock'
import { useConectionKey } from '@/features/integrations/hooks/useConnectionKey'
import { FlowNode, FlowEdge } from '@/shared/components/ui/flow-diagram'
import { RemoteEnablePanel, type RemoteEnableSelection } from './RemoteEnablePanel'
import { availableProtosFor, defaultPortFor, type Proto } from './protoCatalog'

// Reusable scaffolding for any "device → Forwarder → UTMStack" (syslog-style)
// integration. It renders the shared parts — a plain-language intro, an animated
// data-flow diagram, the connection details, the remote enable/disable panel,
// and a reactive "do it via CLI instead" fallback — while each collector
// injects only its vendor-specific device-side config as children.
//
// Usage:
//   <ForwarderGuide source="AIX server" port="7016" sourceType="ibm-aix">
//     <Section title="Send your AIX logs…"> …config… </Section>
//   </ForwarderGuide>

const SHARED = 'integrations.setup.collector.forwarder'

// The Forwarder runs on the UTMStack host; default the address to where the
// user is browsing from (stripped of any port). Every tenant is reached at the
// same address, so entering a child tenant does not change it.
export function forwarderHost(): string {
  if (typeof window === 'undefined') return 'utmstack-host'
  const h = window.location.host
  return h.includes(':') ? h.split(':')[0] : h
}

// ── Animated data-flow diagram ────────────────────────────────────────────────
// TONES/FlowNode/FlowEdge now live in shared/components/ui/flow-diagram.tsx
// (reused by the parsing-filters/alerting-rules pipeline diagram). Re-exported
// here so the many collector guides importing them from this module path
// don't need to change their imports.
export { TONES, FlowNode, FlowEdge } from '@/shared/components/ui/flow-diagram'

export function FlowDiagram({ source, port, targetSub }: { source: string; port: string; targetSub?: string }) {
  const { t } = useTranslation()
  return (
    <div className="mt-3 flex items-stretch justify-center gap-1 sm:gap-2">
      <FlowNode
        icon={<Server size={20} className="text-muted-foreground" />}
        title={source}
        sub={t(`${SHARED}.diagram.sourceSub`)}
        tone="neutral"
      />
      <FlowEdge label={t(`${SHARED}.diagram.flow1`)} />
      <FlowNode
        icon={<Forward size={20} />}
        title={t(`${SHARED}.diagram.forwarder`)}
        sub={t(`${SHARED}.diagram.forwarderSub`, { port })}
        tone="accent"
      />
      <FlowEdge label={t(`${SHARED}.diagram.flow2`)} />
      <FlowNode
        icon={<ShieldCheck size={20} />}
        title={t(`${SHARED}.diagram.utmstack`)}
        sub={targetSub ?? t(`${SHARED}.diagram.utmstackSub`)}
        tone="brand"
      />
    </div>
  )
}

// ── Manual (CLI) command — collapsible, reactive to the RemoteEnablePanel ────
// selection above it. Replaces what used to be a fixed "Optional — Enable TLS
// encryption" block: the command shown here always matches whatever
// proto/port the user currently has selected, TLS/HTTPS included, instead of
// duplicating a separate static TLS section.

function ManualCommandSection({ sourceType, selection, os }: { sourceType: string; selection: RemoteEnableSelection; os: ForwarderOs }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  const needsCerts = selection.proto === 'tls' || selection.proto === 'https'
  const win = os === 'windows'
  const loadCertsCmd = win
    ? `& "${WINDOWS_EXE}" load-tls-certs C:\\path\\to\\cert.crt C:\\path\\to\\key.key`
    : `sudo /opt/utmstack-forwarder/utmstack_forwarder load-tls-certs /path/to/cert.crt /path/to/key.key`
  const enableCmd = win
    ? `& "${WINDOWS_EXE}" enable-integration ${sourceType} ${selection.port} ${selection.proto}`
    : `sudo /opt/utmstack-forwarder/utmstack_forwarder enable-integration ${sourceType} ${selection.port} ${selection.proto}`
  const lang = win ? 'powershell' : 'bash'

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-muted/40 transition-colors"
      >
        <span>{t(`${SHARED}.manualCommand.title`)}</span>
        <ChevronDown size={14} className={cn('shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border px-4 pb-4 pt-3">
          <p className="text-sm text-foreground/90">{t(`${SHARED}.manualCommand.intro`)}</p>
          {needsCerts && (
            <>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t(`${SHARED}.manualCommand.certStep`)}
              </p>
              <CodeBlock code={loadCertsCmd} lang={lang} />
              <p className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                {t(`${SHARED}.tls.step1Note`)}
              </p>
            </>
          )}
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t(`${SHARED}.manualCommand.enableStep`)}
          </p>
          <CodeBlock code={enableCmd} lang={lang} />
        </div>
      )}
    </div>
  )
}

// ── Forwarder install section ─────────────────────────────────────────────────

export type ForwarderOs = 'linux' | 'windows' | 'macos'

const WINDOWS_DIR = 'C:\\Program Files\\UTMStack\\UTMStack Forwarder'
const WINDOWS_EXE = `${WINDOWS_DIR}\\utmstack_forwarder.exe`

// The Windows build is published per architecture; ARM64 hosts get their own.
export function buildForwarderInstallCmdWindows(host: string, token: string): string {
  return `[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; ` +
    `[Net.ServicePointManager]::ServerCertificateValidationCallback = {$true}; ` +
    `$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }; ` +
    `$url = "https://${host}/private/dependencies/collector/forwarder/utmstack_forwarder_windows_$arch.exe"; ` +
    `New-Item -ItemType Directory -Force -Path "${WINDOWS_DIR}" | Out-Null; ` +
    `if (Get-Command curl.exe -ErrorAction SilentlyContinue) { & curl.exe -k -o "${WINDOWS_EXE}" $url } else { (New-Object Net.WebClient).DownloadFile($url, "${WINDOWS_EXE}") }; ` +
    `Start-Process "${WINDOWS_EXE}" -ArgumentList 'install', '${host}', '<secret>${token}</secret>', 'yes' -NoNewWindow -Wait`
}

// Auto-detects amd64 vs arm64 and works on both curl-based and wget-based Linux distros.
export function buildForwarderInstallCmd(host: string, token: string): string {
  return `sudo bash -c '
  arch=$(uname -m)
  if [ "$arch" = "aarch64" ] || [ "$arch" = "arm64" ]; then bin="utmstack_forwarder_linux_arm64"; else bin="utmstack_forwarder_linux_amd64"; fi
  mkdir -p /opt/utmstack-forwarder && \\
  if command -v curl >/dev/null 2>&1; then
    curl -fsSLk -o /opt/utmstack-forwarder/utmstack_forwarder "https://${host}/private/dependencies/collector/forwarder/$bin"
  else
    wget --no-check-certificate -O /opt/utmstack-forwarder/utmstack_forwarder "https://${host}/private/dependencies/collector/forwarder/$bin"
  fi && \\
  chmod 755 /opt/utmstack-forwarder/utmstack_forwarder && \\
  /opt/utmstack-forwarder/utmstack_forwarder install ${host} <secret>${token}</secret> yes
'`
}

// Auto-detects Apple Silicon (arm64) vs Intel (amd64) on macOS.
export function buildForwarderInstallCmdMacos(host: string, token: string): string {
  return `sudo bash -c '
  arch=$(uname -m)
  if [ "$arch" = "arm64" ]; then bin="utmstack_forwarder_darwin_arm64"; else bin="utmstack_forwarder_darwin_amd64"; fi
  mkdir -p /opt/utmstack-forwarder && \\
  curl -fsSLk -o /opt/utmstack-forwarder/utmstack_forwarder \\
    "https://${host}/private/dependencies/collector/forwarder/$bin" && \\
  chmod 755 /opt/utmstack-forwarder/utmstack_forwarder && \\
  /opt/utmstack-forwarder/utmstack_forwarder install ${host} <secret>${token}</secret> yes
'`
}

export function buildForwarderInstallCmdForOs(os: ForwarderOs, host: string, token: string): string {
  if (os === 'windows') return buildForwarderInstallCmdWindows(host, token)
  if (os === 'macos') return buildForwarderInstallCmdMacos(host, token)
  return buildForwarderInstallCmd(host, token)
}

export function buildForwarderUninstallCmd(os: ForwarderOs): string {
  if (os === 'windows') {
    return `Start-Process "${WINDOWS_EXE}" -ArgumentList 'uninstall' -NoNewWindow -Wait; ` +
      `Remove-Item '${WINDOWS_DIR}' -Recurse -Force`
  }
  if (os === 'macos') {
    return `sudo bash -c '
  /opt/utmstack-forwarder/utmstack_forwarder uninstall || true
  launchctl bootout system /Library/LaunchDaemons/UTMStackForwarder.plist 2>/dev/null || true
  rm -f /Library/LaunchDaemons/UTMStackForwarder.plist 2>/dev/null || true
  rm -rf /opt/utmstack-forwarder
'`
  }
  return `sudo bash -c "
  /opt/utmstack-forwarder/utmstack_forwarder uninstall && \\
  rm -rf /opt/utmstack-forwarder
"`
}

export function ForwarderInstall({ source }: { source: string }) {
  const { t } = useTranslation()
  const { key } = useConectionKey()
  const [os, setOs] = useState<ForwarderOs>('linux')
  const token = key.data?.connectionKey ?? '*'.repeat(7)
  const installCmd = buildForwarderInstallCmdForOs(os, forwarderHost(), token)

  return (
    <Section title={t(`${SHARED}.install.title`)} step={1}>
      <p className="mb-2 text-sm text-foreground/90">{t(`${SHARED}.install.body`)}</p>
      <div className="mb-3">
        <OsSwitch os={os} onChange={setOs} />
      </div>
      <CodeBlock code={installCmd} lang={os === 'windows' ? 'powershell' : 'bash'} />
      {os === 'windows' && (
        <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          {t(`${SHARED}.install.windowsNote`)}
        </p>
      )}
      {os === 'macos' && (
        <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          {t(`${SHARED}.install.macosNote`)}
        </p>
      )}
      <p className="mt-2 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
        {t(`${SHARED}.install.reuse`, { source })}
      </p>
    </Section>
  )
}

// ── Template ──────────────────────────────────────────────────────────────────

interface ForwarderGuideProps {
  /** Already-translated device label, e.g. "AIX server" (used in the diagram + intro). */
  source: string
  /** Forwarder port for this data type, e.g. "7016" (illustrative default shown in the diagram). */
  port: string
  /** Stable initial port fallback when the data type has no catalog entry. */
  defaultPort?: string
  /** The dataType shown in the connection details, e.g. "ibm-aix". */
  sourceType: string
  /** Initial protocol, when the device needs something other than the catalog's first entry (e.g. ESXi/SentinelOne are TCP-only in practice). */
  defaultProto?: Proto
  /** Explicit protocol choices when this integration has a narrower catalog than its data type. */
  availableProtos?: Proto[]
  /** Vendor-specific device-side config (how to point the device at the Forwarder). */
  header?: ReactNode
  onSetSelection?: (selection: RemoteEnableSelection) => void
  children: ReactNode
}

export function ForwarderGuide({
  source,
  port,
  defaultPort,
  sourceType,
  defaultProto,
  availableProtos: configuredProtos,
  header,
  onSetSelection,
  children
}: ForwarderGuideProps) {
  const { t } = useTranslation()
  const availableProtos = useMemo(
    () => configuredProtos ?? availableProtosFor(sourceType),
    [sourceType, configuredProtos],
  )
  const initialProto = defaultProto ?? availableProtos[0]
  const fallbackPort = defaultPortFor(sourceType, initialProto) || defaultPort || port
  const [selection, setSelection] = useState<RemoteEnableSelection>(() => ({
    proto: initialProto,
    port: fallbackPort,
    apiKey: null,
  }))

  useEffect(()=>{
    if(onSetSelection && selection.port){
      onSetSelection(selection)
    }
  },[selection,onSetSelection])

  const [installOpen, setInstallOpen] = useState(false)
  const [os, setOs] = useState<ForwarderOs>('linux')
  const installRef = useRef<HTMLDivElement>(null)

  const handleAddCollector = () => {
    setInstallOpen(true)
    setTimeout(() => installRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  return (
    <div className="space-y-4">
    {
      header || (      <Section title={t(`${SHARED}.intro.title`)}>
        <p className="text-sm text-foreground/90">{t(`${SHARED}.intro.body`, { source })}</p>
        <FlowDiagram source={source} port={port} />
        <p className="mt-3 rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          {t(`${SHARED}.noInstall`, { source })}
        </p>
      </Section>)
    }

      <RemoteEnablePanel
        dataType={sourceType}
        availableProtos={availableProtos}
        defaultProto={defaultProto}
        defaultPort={fallbackPort}
        step={1}
        onSelectionChange={setSelection}
        onRequestAddCollector={handleAddCollector}
      />

      {children}

      <div ref={installRef}>
        <ForwarderInstallSection source={source} open={installOpen} onToggle={() => setInstallOpen((o) => !o)} os={os} onOsChange={setOs} />
      </div>
      {(!configuredProtos || configuredProtos.includes(selection.proto)) && (
        <ManualCommandSection sourceType={sourceType} selection={selection} os={os} />
      )}
      <ForwarderUninstallSection os={os} onOsChange={setOs} />
    </div>
  )
}

function OsSwitch({ os, onChange }: { os: ForwarderOs; onChange: (os: ForwarderOs) => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t(`${SHARED}.os.label`)}</span>
      <div className="inline-flex rounded-md border border-border p-0.5">
        {(['linux', 'windows', 'macos'] as const).map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={os === o}
            onClick={() => onChange(o)}
            className={cn(
              'rounded px-3 py-1 text-xs font-medium transition-colors',
              os === o ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted/40',
            )}
          >
            {t(`${SHARED}.os.${o}`)}
          </button>
        ))}
      </div>
    </div>
  )
}

function ForwarderInstallSection({ source, open, onToggle, os, onOsChange }: { source: string; open: boolean; onToggle: () => void; os: ForwarderOs; onOsChange: (os: ForwarderOs) => void }) {
  const { t } = useTranslation()
  const { key } = useConectionKey()

  const token = key.data?.connectionKey ?? '*'.repeat(7)
  const win = os === 'windows'
  const installCmd = buildForwarderInstallCmdForOs(os, forwarderHost(), token)

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <button
        onClick={onToggle}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-muted/40 transition-colors"
      >
        <span>{t(`${SHARED}.install.title`)}</span>
        <ChevronDown size={14} className={cn('shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border px-4 pb-4 pt-3">
          <p className="text-sm text-foreground/90">{t(`${SHARED}.install.body`)}</p>
          <OsSwitch os={os} onChange={onOsChange} />
          <CodeBlock code={installCmd} lang={win ? 'powershell' : 'bash'} />
          {win && (
            <p className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
              {t(`${SHARED}.install.windowsNote`)}
            </p>
          )}
          {os === 'macos' && (
            <p className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
              {t(`${SHARED}.install.macosNote`)}
            </p>
          )}
          <p className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
            {t(`${SHARED}.install.reuse`, { source })}
          </p>
        </div>
      )}
    </div>
  )
}

export function ForwarderUninstallSection({ os = 'linux', onOsChange }: { os?: ForwarderOs; onOsChange?: (os: ForwarderOs) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  const win = os === 'windows'
  const uninstallCmd = buildForwarderUninstallCmd(os)

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-muted/40 transition-colors"
      >
        <span>{t(`${SHARED}.uninstall.title`)}</span>
        <ChevronDown size={14} className={cn('shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border px-4 pb-4 pt-3">
          <p className="text-sm text-foreground/90">{t(`${SHARED}.uninstall.body`)}</p>
          {onOsChange && <OsSwitch os={os} onChange={onOsChange} />}
          <CodeBlock code={uninstallCmd} lang={win ? 'powershell' : 'bash'} />
        </div>
      )}
    </div>
  )
}
