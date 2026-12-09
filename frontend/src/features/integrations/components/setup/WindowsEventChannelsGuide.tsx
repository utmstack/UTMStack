import { useTranslation } from 'react-i18next'
import { CodeBlock } from '@/features/integrations/components/ui/CodeBlock'
import { Section } from '@/features/integrations/components/ui/Section'

const ROOT = 'integrations.windowsChannels'
const configPath = String.raw`C:\Program Files\UTMStack\UTMStack Agent\windows-event-channels.yml`
const discover = "wevtutil el | Select-String 'BitLocker|AppLocker|Hyper-V-VMMS|DHCP|IIS-Configuration|LAPS'"
const references = [
  ['DHCP Server', 'Microsoft-Windows-Dhcp-Server/Operational', 'https://docs.cloud.google.com/chronicle/docs/ingestion/default-parsers/windows-dhcp'],
  ['Hyper-V', 'Microsoft-Windows-Hyper-V-VMMS-Admin', 'https://github.com/MicrosoftDocs/Virtualization-Documentation/blob/master/hyperv-tools/HyperVLogs/HyperVLogs.psm1'],
  ['IIS', 'Microsoft-IIS-Configuration/Operational', 'https://techcommunity.microsoft.com/blog/iis-support-blog/iis-7-5-%E2%80%93-how-to-enable-iis-configuration-auditing/347239'],
  ['BitLocker', 'Microsoft-Windows-BitLocker/BitLocker Operational', 'https://learn.microsoft.com/en-us/troubleshoot/windows-client/windows-security/bitlocker-issues-troubleshooting'],
  ['AppLocker', 'Microsoft-Windows-AppLocker/EXE and DLL', 'https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/monitor-application-usage-with-applocker'],
  ['Windows LAPS', 'Microsoft-Windows-LAPS/Operational', 'https://learn.microsoft.com/en-us/windows-server/identity/laps/laps-management-event-log'],
] as const
const example = `channels:
  - 'Microsoft-Windows-BitLocker/BitLocker Operational'
  - 'Microsoft-Windows-AppLocker/EXE and DLL'`

export function WindowsEventChannelsGuide() {
  const { t } = useTranslation()

  return (
    <Section title={t(`${ROOT}.title`)}>
      <div className="space-y-3 text-sm text-foreground/90">
        <p>{t(`${ROOT}.availability`)}</p>
        <p>{t(`${ROOT}.discover`)}</p>
        <CodeBlock lang="powershell" code={discover} />
        <ul className="list-disc space-y-1 pl-5">
          {references.map(([product, channel, url]) => (
            <li key={product}>
              <a className="text-primary hover:underline" href={url} target="_blank" rel="noreferrer">{product}</a>
              {' · '}<code className="break-all">{channel}</code>
            </li>
          ))}
        </ul>
        <p>{t(`${ROOT}.enable`)}</p>
        <CodeBlock
          lang="powershell"
          code={`$channel = 'Microsoft-Windows-BitLocker/BitLocker Operational'
wevtutil gl "$channel"
$log = Get-WinEvent -ListLog $channel -ErrorAction Stop
if (!$log.IsEnabled) {
  wevtutil sl "$channel" /e:true
}`}
        />
        <p>{t(`${ROOT}.edit`)} <code className="break-all">{configPath}</code></p>
        <CodeBlock lang="yaml" code={example} />
        <p>{t(`${ROOT}.save`)}</p>
        <p>{t(`${ROOT}.verify`)}</p>
        <CodeBlock lang="powershell" code={'Get-WinEvent -LogName $channel -MaxEvents 5 | Select-Object TimeCreated, Id, ProviderName, RecordId'} />
        <p>{t(`${ROOT}.scope`)}</p>
      </div>
    </Section>
  )
}
