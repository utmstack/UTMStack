export type IngestType = 'agent' | 'collector' | 'forwarder' | 'plugin'
export type IntegrationType = 'basic' | 'advanced'

export interface CreateIntegrationRequest {
  name: string;
  dataType: string;
  ingestType: IngestType;
  description?: string;
  icon?: string;
}

export interface UpdateIntegrationRequest {
  description?: string;
  icon?: string;
}

export interface IntegrationResponse {
  id: string;
  name: string;
  dataType?: string;
  ingestType?: IngestType;
  type?: IntegrationType;
  description?: string;
  icon?: string;
  systemOwner: boolean;
  technology?: TechnologyEntry | null;
  configured: boolean;
}

export interface DataTypeOption {
  dataType: string;
  name: string;
  systemOwner: boolean;
}

export type DeployKind = 'agents & syslog' | 'device' | 'antivirus' | 'other' | 'custom' | 'cloud' | 'utmstack modules'
export type Status = 'configured' | 'available'
export type Tab = 'all' | 'agents' | 'collectors' | 'cloud' |'custom'

export type IntegrationGuideChannel = 'syslog' | 'netflow' | 'windows-agent' | 'linux-agent' | 'file-classification'

/**
 * How a technology card's logs reach UTMStack, always through a channel the
 * release already has:
 *  - syslog:        the Collector's syslog listener (data type syslog, port 7014),
 *                   parsed as RFC 3164 / RFC 5424 / CEF / LEEF;
 *  - json-tcp:      a Collector TCP/UDP listener for one JSON object per line
 *                   (data type json-input);
 *  - netflow:       the Collector's NetFlow/IPFIX listener;
 *  - windows-agent / linux-agent: the UTMStack agent on the host;
 *  - aws / azure / gcp: the built-in cloud integrations (CloudWatch Logs,
 *                   Event Hub, Pub/Sub).
 */
export type TechnologyChannel =
  | 'syslog'
  | 'json-tcp'
  | 'application-json'
  | 'netflow'
  | 'windows-agent'
  | 'linux-agent'
  | 'aws'
  | 'azure'
  | 'gcp'

export type TechnologyFormat =
  | 'cef'
  | 'leef'
  | 'syslog'
  | 'rfc5424'
  | 'rfc3164'
  | 'json'
  | 'windows-event'
  | 'journald'
  | 'cloudwatch'
  | 'event-hub'
  | 'pubsub'
  | 'netflow'

export interface TechnologyBridge {
  name: string
  url: string
  /** vendor: published by the product's vendor; community: an open-source project for this product; generic: a general log shipper. */
  kind: 'vendor' | 'community' | 'generic'
}

export interface TechnologyEntry {
  /** Stable slug, unique across the catalog. */
  id: string
  name: string
  vendor: string
  channel: TechnologyChannel
  format: TechnologyFormat
  category: string
  /** Transport used by this recipe when it differs from the default TCP listener. */
  proto?: 'udp' | 'tcp' | 'tls'
  /** What to set on the product side, in English. */
  note: string
  /** Connector that pulls the product's API or receives its webhooks and sends the logs on, when the product cannot send them itself. */
  bridge?: TechnologyBridge
  /** Windows event channel the product writes to (windows-agent only). */
  windowsChannel?: string
  /** Channels outside the agent's built-in list, to add to windows-event-channels.yml (windows-agent only). */
  extraChannels?: string[]
  /** The extra channels are off by default in Windows and must be turned on with wevtutil. */
  channelDisabled?: boolean
  /** The extra channels can be busy enough to fill the agent's buffer. */
  noisy?: boolean
  /** Vendor documentation that describes the log output. */
  docs?: string
  /** Logo under /integrations/technologies/, when one ships. */
  logo?: string
  /** Dark-theme variant of the logo, for marks too dark to read on it. */
  logoDark?: string
}

export interface IntegrationLogFilter {
  field: string
  operator: 'IS_ONE_OF_TERMS'
  value: unknown[]
}

export interface Integration {
  id: string;
  /** Display label, translated (i18n integrations.modules.<moduleName>). */
  name: string;
  /** The catalog identity the API is addressed by, e.g. AWS_IAM_USER. */
  moduleName?: string;
  dataType?: string;
  ingestType?: string;
  type?: IntegrationType;
  kind: DeployKind;
  status: Status;
  description: string;
  category: string;
  logo: string;
  logoDark?: string;      // per-theme icon for system modules (falls back to logo)
  systemOwner?: boolean;  // false → custom (uses the catalog row's icon/description)
  darkInvert?: boolean;
  defaultPort?: string;
  /** Frontend-only guide route for injected and channel-based integrations. */
  guideChannel?: IntegrationGuideChannel;
  /** Forwarder configuration data type when it differs from the integration's log data type. */
  forwarderDataType?: string;
  /** This card rides a shared standard channel and is Basic by construction. */
  guideOnly?: boolean;
  /** Technology-specific filters passed to Log Explorer. */
  logFilters?: IntegrationLogFilter[];
  /** Value entered by the user for sources identified by sender/exporter address. */
  logFilterField?: 'dataSource' | 'log.exporter';
  guideSetting?: string;
  /** Technology card: a product that reaches UTMStack through a shared channel. */
  technology?: TechnologyEntry;
  /** Other product names a search should find this card by. */
  aliases?: string[];
  cloudFields?: { label: string; placeholder: string; secret?: boolean }[];
  events24h?: number;
  rate?: number;
}

export interface ConfigGroupResponse {
  name: string;
  description?: string;
  config: Record<string, string>;
}

// ── Remote collector (Forwarder) integration control ────────────────────────
// Mirrors backend/modules/integrations/dto/collector.go.

export interface ForwarderCollector {
  id: number;
  hostname: string;
  ip: string;
  version: string;
  lastSeen?: string;
  status: 'online' | 'offline';
  /** Installed refusing configuration from here. It ignores what this panel
   *  sends, so the panel does not offer to send it. */
  noRemoteControl?: boolean;
}

export interface SetDataTypeConfigRequest {
  enabled: boolean;
  proto: string;
  port?: string;
  tls?: boolean;
  auth?: string;
  path?: string;
  signatureHeader?: string;
}

export interface ConfigKnowledgeResponse {
  accepted: boolean;
  requestId?: string;
  errorMessage?: string;
  /** Only set once, the first time a bearer/hmac token is generated. */
  generatedSecret?: string;
}

export interface GetDataTypeConfigResponse {
  configured: boolean;
  enabled?: boolean;
  proto?: string;
  port?: string;
  tls?: boolean;
  auth?: string;
  path?: string;
  signatureHeader?: string;
  configStatus?: string;
  lastError?: string;
}

export interface SetForwarderCertificatesRequest {
  certPem: string;
  keyPem: string;
  caPem?: string;
}

export interface TLSStatusResponse {
  available: boolean;
  certExists: boolean;
  keyExists: boolean;
  caExists: boolean;
  valid: boolean;
  error?: string;
}
