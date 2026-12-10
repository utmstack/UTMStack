import { useState } from 'react'
import type { RemoteEnableSelection } from '../RemoteEnablePanel'
import { useTranslation, Trans } from 'react-i18next'
import { registerCollector } from '../registry'
import { ForwarderGuide } from '../ForwarderGuide'
import { Section } from '@/features/integrations/components/ui/Section'
import { CodeBlock } from '@/features/integrations/components/ui/CodeBlock'
import type { Integration } from '@/features/integrations/types'

const ROOT = 'integrations.setup.collector.cisco'
const PORT = '514'

function CiscoAsaGuide({ module: _module }: { module: Integration }) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<RemoteEnableSelection>({ proto: 'udp', port: PORT })
  const host = selection.collector?.ip || 'FORWARDER_HOST'

  return (
    <ForwarderGuide source={t(`${ROOT}.source`)} port={selection.port} defaultPort={PORT} defaultProto="udp" onSetSelection={setSelection} availableProtos={['udp', 'tcp']} sourceType="firewall-cisco-asa">
      <Section title={t(`${ROOT}.step2.title`)} step={2}>
        <p className="mb-2 text-sm text-foreground/90">
          <Trans
            i18nKey={`${ROOT}.step2.body`}
            values={{ port: selection.port }}
            components={{ hl: <strong className="font-semibold text-primary" /> }}
          />
        </p>
        <CodeBlock lang="config" code={`configure terminal
logging enable
logging host <interface> ${host} ${selection.proto}/${selection.port}
logging trap informational`} />
        {selection.proto === 'tcp' && <p className="mt-2 text-sm">{t('integrations.ai.asaTcp')}</p>}
        <a className="text-xs text-primary underline" href="https://www.cisco.com/c/en/us/support/docs/security/pix-500-series-security-appliances/63884-config-asa-00.html" target="_blank" rel="noreferrer">Cisco ASA syslog</a>
      </Section>
    </ForwarderGuide>
  )
}

registerCollector({
  getName: () => 'CISCO',
  matches: (n) => n === 'cisco' || n === 'cisco_asa' || n === 'firewall_cisco_asa' || n === 'firewall-cisco-asa',
  sections: [],
  render: (m) => <CiscoAsaGuide module={m} />,
})
