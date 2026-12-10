import { useState } from 'react'
import type { RemoteEnableSelection } from '../RemoteEnablePanel'
import { useTranslation, Trans } from 'react-i18next'
import { registerCollector } from '../registry'
import { ForwarderGuide } from '../ForwarderGuide'
import { Section } from '@/features/integrations/components/ui/Section'
import { CodeBlock } from '@/features/integrations/components/ui/CodeBlock'
import type { Integration } from '@/features/integrations/types'

const ROOT = 'integrations.setup.collector.ciscoSwitch'
const PORT = '514'

function CiscoSwitchGuide({ module: _module }: { module: Integration }) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<RemoteEnableSelection>({ proto: 'udp', port: PORT })
  const host = selection.collector?.ip || 'FORWARDER_HOST'

  return (
    <ForwarderGuide source={t(`${ROOT}.source`)} port={selection.port} defaultPort={PORT} defaultProto="udp" onSetSelection={setSelection} availableProtos={['udp', 'tcp']} sourceType="cisco-switch">
      <Section title={t(`${ROOT}.step2.title`)} step={2}>
        <p className="mb-2 text-sm text-foreground/90">
          <Trans
            i18nKey={`${ROOT}.step2.body`}
            values={{ port: selection.port }}
            components={{ hl: <strong className="font-semibold text-primary" /> }}
          />
        </p>
        <CodeBlock lang="config" code={`configure terminal
logging on
logging host ${host} transport ${selection.proto} port ${selection.port}
logging trap informational`} />
      </Section>
    </ForwarderGuide>
  )
}

registerCollector({
  getName: () => 'CISCO_SWITCH',
  matches: (n) => n === 'cisco_switch' || n === 'cisco-switch',
  sections: [],
  render: (m) => <CiscoSwitchGuide module={m} />,
})
