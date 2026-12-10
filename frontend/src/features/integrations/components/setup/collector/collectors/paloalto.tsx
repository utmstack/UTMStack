import { useState } from 'react'
import type { RemoteEnableSelection } from '../RemoteEnablePanel'
import { useTranslation, Trans } from 'react-i18next'
import { registerCollector } from '../registry'
import { ForwarderGuide } from '../ForwarderGuide'
import { Section } from '@/features/integrations/components/ui/Section'
import type { Integration } from '@/features/integrations/types'

const ROOT = 'integrations.setup.collector.paloalto'
const PORT = '7006'

function PaloAltoGuide({ module: _module }: { module: Integration }) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<RemoteEnableSelection>({ proto: 'udp', port: PORT })
  const host = selection.collector?.ip || 'FORWARDER_HOST'

  return (
    <ForwarderGuide source={t(`${ROOT}.source`)} port={selection.port} defaultPort={PORT} defaultProto="udp" onSetSelection={setSelection} sourceType="firewall-paloalto">
      <Section title={t(`${ROOT}.step2.title`)} step={2}>
        <p className="text-sm text-foreground/90">
          <Trans
            i18nKey={`${ROOT}.step2.body`}
            values={{ host, port: selection.port, transport: selection.proto === 'tls' ? 'SSL' : selection.proto.toUpperCase() }}
            components={{ hl: <strong className="font-semibold text-primary" /> }}
          />
        </p>
        <a className="text-xs text-primary underline" href="https://docs.paloaltonetworks.com/pan-os/11-1/pan-os-admin/monitoring/use-syslog-for-monitoring/configure-syslog-monitoring" target="_blank" rel="noreferrer">PAN-OS syslog</a>
      </Section>

      <Section title={t(`${ROOT}.step3.title`)} step={4}>
        <p className="text-sm text-foreground/90">
          <Trans
            i18nKey={`${ROOT}.step3.body`}
            components={{ hl: <strong className="font-semibold text-primary" /> }}
          />
        </p>
      </Section>
    </ForwarderGuide>
  )
}

registerCollector({
  getName: () => 'PALO_ALTO',
  matches: (n) => n === 'palo_alto' || n === 'palo-alto' || n === 'firewall-paloalto',
  sections: [],
  render: (m) => <PaloAltoGuide module={m} />,
})
