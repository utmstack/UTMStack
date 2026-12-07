// The guided tour: one stop per feature, in the order a security team works.
// Each stop opens its page, does what a person would do there (with the demo pointer), then
// highlights the result and explains it.
//
// Everything is pointed at the real console on the tenant's own data: rows and dashboards are
// addressed by position ('the first one'), not by name, and when a page has no data yet the
// engine degrades to a centered card (target absent = no ring), which is fine for data-dependent
// spots. Text-based targets match the visible strings in src/shared/i18n/locales/en.
import type { Action, Step } from './types'

// The alert and incident drawers both mount a full-screen backdrop with the panel as its only child.
const DRAWER = 'div.fixed.inset-0.z-50'
// The drawer close button carries the X icon (lucide renders class 'lucide lucide-x'); the
// 'Ask' button beside it has a Sparkles icon, so the icon selector is unambiguous.
const DRAWER_CLOSE = `${DRAWER} button:has(svg.lucide-x)`
const SOC_PANEL = 'aside[aria-label="SOC Assistant"]'

/** Close anything a previous stop left open (a drawer or the SOC-AI panel). */
const tidy: Action[] = [
  { do: 'click', target: `${SOC_PANEL} button[aria-label="Close"]`, onlyIfVisible: true },
  { do: 'click', target: DRAWER_CLOSE, onlyIfVisible: true },
]

/** On the Overview, an earlier SOC-AI chat replaces the cards; clearing it brings them back. */
const homeCards: Action[] = [...tidy, { do: 'click', target: { selector: 'main button', text: 'Clear conversation' }, onlyIfVisible: true }]

export const STEPS: Step[] = [
  /* ── Overview ───────────────────────────────────────────── */
  {
    id: 'welcome',
    chapter: 'Overview',
    route: '/home',
    before: homeCards,
    placement: 'center',
    title: 'Welcome to your UTMStack console',
    body: 'This is the security team’s daily workspace: every source, alert, incident and machine you connect shows up here, on your own data.\n\nUse Next to move on. Leave the tour at any moment to explore on your own, and come back with Guided tour at the top.',
  },
  {
    id: 'overview-kpis',
    chapter: 'Overview',
    route: '/home',
    before: homeCards,
    target: { selector: 'a[href="/threat-management/alerts"]', text: 'Alerts (24h)', up: 1 },
    title: 'The day at a glance',
    body: 'Alerts in the last 24 hours, open incidents, high-severity detections and the automation playbooks that are switched on. Every card opens the page behind it.',
  },
  {
    id: 'overview-sources',
    chapter: 'Overview',
    route: '/home',
    before: homeCards,
    target: { selector: 'h3', text: 'Datasources', up: 3 },
    title: 'Every source in one place',
    body: 'Servers, workstations, firewalls, Microsoft 365 and cloud accounts send their events to UTMStack. This card shows what is sending data right now and how much.',
  },
  {
    id: 'overview-ai',
    chapter: 'Overview',
    route: '/home',
    before: homeCards,
    target: { selector: 'textarea[placeholder^="Research"]', up: 2 },
    title: 'Ask your security data',
    body: 'SOC-AI, the built-in AI agent, works on your own logs, alerts and incidents. Ask it to hunt for a threat, check an IP address or hash, write a detection rule, or summarize how the system is doing.',
  },
  {
    id: 'overview-ai-answer',
    chapter: 'Overview',
    route: '/home',
    before: [
      { do: 'click', target: { selector: 'main button', text: /^Current system status$/ } },
      { do: 'waitFor', target: 'main .socai-md', timeout: 30000, optional: true },
      { do: 'wait', ms: 800 },
    ],
    target: { selector: 'main .socai-md', up: 2 },
    hold: 14000,
    title: 'Answers built from your own data',
    body: 'SOC-AI checked the alerts, incidents, data sources and automation with its own tools and wrote this status report. Every number comes from the console, and the buttons take you straight to the right page.',
  },

  /* ── Alerts ─────────────────────────────────────────────── */
  {
    id: 'alerts-list',
    chapter: 'Threat management',
    route: '/threat-management/alerts',
    before: tidy,
    target: { selector: 'table', up: 'div.rounded-xl' },
    title: 'Alerts from 750 correlation rules',
    body: 'Correlation rules watch every event as it arrives. When one matches, an alert lands here with its MITRE ATT&CK technique, the affected host, the attacker and the severity. Repeats of the same attack roll up as echoes instead of flooding the list.',
  },
  {
    id: 'alerts-triage',
    chapter: 'Threat management',
    route: '/threat-management/alerts',
    target: { selector: 'button', text: /^Open \d/, up: 2 },
    title: 'Triage by status',
    body: 'Work the queue by status: Open, In review, Completed. Above it you can search, filter by severity or any field, change the time range, export to CSV, or switch to the Overview charts.',
  },
  {
    id: 'alert-open',
    chapter: 'Investigate an alert',
    route: '/threat-management/alerts',
    before: [...tidy, { do: 'click', target: 'tbody tr' }, { do: 'waitFor', target: DRAWER_CLOSE, timeout: 10000 }],
    target: DRAWER,
    title: 'Everything about one attack',
    body: 'Opening an alert shows what happened and why it matters: the rule, a plain description, how to fix it, MITRE references, and whether it already belongs to an incident.',
  },
  {
    id: 'alert-actions',
    chapter: 'Investigate an alert',
    route: '/threat-management/alerts',
    before: [{ do: 'click', target: 'tbody tr', skipIf: DRAWER_CLOSE }],
    target: { selector: `${DRAWER} button`, text: 'Set status', up: 1 },
    title: 'Act without leaving the alert',
    body: 'Set the status, add tags, assign an analyst, write notes or turn the alert into an incident. Tags can also be applied automatically by tagging rules, for example to mark known false positives.',
  },
  {
    id: 'alert-events',
    chapter: 'Investigate an alert',
    route: '/threat-management/alerts',
    before: [
      { do: 'click', target: 'tbody tr', skipIf: DRAWER_CLOSE },
      { do: 'click', target: { selector: `${DRAWER} nav button`, text: /^Events/ } },
    ],
    target: DRAWER,
    title: 'The evidence behind it',
    body: 'Parties shows who attacked whom, with country and network owner. Events lists the raw logs that triggered the rule, and History records every change the team made. One click opens the same logs in the Log Explorer.',
  },
  {
    id: 'alert-socai',
    chapter: 'Investigate an alert',
    route: '/threat-management/alerts',
    before: [
      { do: 'click', target: 'tbody tr' },
      { do: 'click', target: { selector: `${DRAWER} button`, text: 'Ask' } },
      { do: 'type', target: `${SOC_PANEL} textarea`, text: 'Explain this alert and tell me what to do next', enter: true },
      { do: 'waitFor', target: `${SOC_PANEL} .socai-md`, timeout: 30000, optional: true },
      { do: 'wait', ms: 1500 },
    ],
    target: SOC_PANEL,
    placement: 'left',
    hold: 16000,
    title: 'SOC-AI investigates for you',
    body: 'With the alert open, SOC-AI already knows what you are looking at. It checks the attacker, the host and the related logs with its own tools, explains the attack and suggests the next steps. Try your own questions in this panel.',
  },

  /* ── Incidents and adversaries ──────────────────────────── */
  {
    id: 'incidents',
    chapter: 'Threat management',
    route: '/threat-management/incidents',
    before: tidy,
    target: 'main',
    title: 'Incidents group the story',
    body: 'Related alerts become one incident with an owner, a status and a timeline. Switch to Board for a kanban view.',
  },
  {
    id: 'incident-open',
    chapter: 'Threat management',
    route: '/threat-management/incidents',
    before: [{ do: 'click', target: 'tbody tr' }, { do: 'waitFor', target: DRAWER_CLOSE, timeout: 10000 }],
    target: DRAWER,
    title: 'One place to work the case',
    body: 'The incident keeps its linked alerts, the notes of everyone who worked on it and the full history of changes, so anyone can pick it up. SOC-AI can summarize it and propose next steps.',
  },
  {
    id: 'adversaries',
    chapter: 'Threat management',
    route: '/threat-management/adversaries',
    before: tidy,
    target: 'main',
    title: 'Who is attacking, and what',
    body: 'The adversary view connects outside attackers to the machines and accounts they target. Hover a band to follow one attacker, or change the time range to see how a campaign grew.',
  },

  /* ── Log Explorer ───────────────────────────────────────── */
  {
    id: 'logs-search',
    chapter: 'Log Explorer',
    route: '/log-explorer',
    before: [
      ...tidy,
      { do: 'type', target: 'input[placeholder="Search across all fields…"]', text: 'whoami' },
      { do: 'click', target: { selector: 'button', text: /^Search$/ } },
      { do: 'wait', ms: 1200 },
    ],
    target: 'main',
    title: 'Search every log, old or new',
    body: 'Search any value across all fields and all sources. The field list on the left shows the top values for any field; click one to filter. Older logs are searchable right away, with no restore step.',
  },
  {
    id: 'logs-sql',
    chapter: 'Log Explorer',
    route: '/log-explorer',
    before: [
      { do: 'click', target: 'button[title="Toggle SQL mode"]', skipIf: 'textarea[placeholder^="SELECT"]' },
      {
        do: 'type',
        target: 'textarea[placeholder^="SELECT"]',
        text: 'SELECT * FROM logs ORDER BY `@timestamp` DESC',
        enter: true,
      },
      { do: 'wait', ms: 1500 },
    ],
    target: 'main',
    title: 'Or ask in SQL',
    body: 'Switch to SQL mode to filter, count and group with plain SQL. Save useful searches and share them with the team.',
  },

  /* ── Dashboards ─────────────────────────────────────────── */
  {
    id: 'dashboards',
    chapter: 'Dashboards',
    route: '/dashboards/list',
    before: [...tidy, { do: 'click', target: 'main div.grid div.cursor-pointer' }, { do: 'wait', ms: 2000 }],
    target: 'main',
    title: 'Dashboards you can build in seconds',
    body: 'Charts, counters, maps and tables from any field of any log. Build widgets by hand, or click "Edit with AI" and describe what you want to see.',
  },
  {
    id: 'dashboards-ai',
    chapter: 'Dashboards',
    route: '/dashboards/list',
    before: [
      { do: 'click', target: 'main div.grid div.cursor-pointer', skipIf: { selector: 'main button', text: 'Edit with AI' } },
      { do: 'click', target: { selector: 'main button', text: 'Edit with AI' } },
      { do: 'type', target: `${SOC_PANEL} textarea`, text: 'Add alerts by MITRE technique', enter: true },
      { do: 'waitFor', target: `${SOC_PANEL} .socai-md`, timeout: 30000, optional: true },
      { do: 'wait', ms: 2500 },
    ],
    target: SOC_PANEL,
    placement: 'left',
    hold: 13000,
    title: 'Describe it, and the widget appears',
    body: 'Tell SOC-AI what you want to see and it builds the widget on the dashboard for you. Ask it to change a chart type or remove a widget the same way.',
  },

  /* ── Automation ─────────────────────────────────────────── */
  {
    id: 'soar-flows',
    chapter: 'Automated response',
    route: '/soar/flows',
    before: tidy,
    target: 'main',
    title: 'Automation flows (SOAR)',
    body: 'Flows run on their own when an alert matches their conditions: block an attacker on the firewall, disable a compromised account, kill a process, open an incident, notify the team.',
  },
  {
    id: 'soar-editor',
    chapter: 'Automated response',
    route: '/soar/flows',
    before: [
      { do: 'click', target: 'tbody tr' },
      { do: 'waitFor', target: '.react-flow', timeout: 10000 },
      { do: 'wait', ms: 800 },
    ],
    target: { selector: '.react-flow', up: 2 },
    title: 'Build flows visually',
    body: 'Drag steps from the palette, branch on the results, and the commands run on the agent that matches. Flows you own can also be described to "Edit with AI" and drawn for you.',
  },
  {
    id: 'soar-history',
    chapter: 'Automated response',
    route: '/soar/execution-history',
    before: tidy,
    target: { selector: 'table', up: 'div.rounded-xl' },
    title: 'Every action on record',
    body: 'Each step a flow ran, on which machine, with what result. Failed or unreachable steps stand out so nothing is silently missed.',
  },
  {
    id: 'soar-console',
    chapter: 'Automated response',
    route: '/soar/interactive-console',
    before: [
      { do: 'click', target: 'aside button' },
      { do: 'type', target: 'input[placeholder="Type a command…"]', text: 'whoami', enter: true },
      { do: 'wait', ms: 2500 },
    ],
    target: 'main',
    title: 'A remote console on every agent',
    body: 'Run commands on any machine with the UTMStack agent, Windows, Linux or macOS, straight from the browser. Every command is logged for audit.',
  },

  /* ── Threat intelligence ───────────────────────────────── */
  {
    id: 'threat-intel',
    chapter: 'Threat intelligence',
    route: '/threat-intelligence',
    before: [
      { do: 'type', target: 'input[placeholder^="Paste an IP"]', text: '8.8.8.8', optional: true },
      { do: 'click', target: { selector: 'button', text: /^Lookup$/ }, optional: true },
      { do: 'wait', ms: 1800 },
    ],
    target: 'main',
    title: 'Know who you are dealing with',
    body: 'The Indicators page looks up any IP, domain, hash, URL or CVE against threat feeds and your own logs at once. Indicators, threat actors and feeds stay up to date automatically, and known-bad addresses raise their own alerts.',
  },
  {
    id: 'ti-analyst',
    chapter: 'Threat intelligence',
    route: '/threat-intelligence/analyst',
    before: [
      ...tidy,
      { do: 'type', target: 'input[aria-label="Ask the analyst agent"]', text: 'Is 8.8.8.8 malicious?', enter: true, optional: true },
      { do: 'waitFor', target: '.socai-md', timeout: 40000, optional: true },
      { do: 'wait', ms: 800 },
    ],
    target: 'main',
    hold: 15000,
    title: 'An AI analyst for threat intelligence',
    body: 'Ask about any IP address, domain, hash, URL, CVE or threat actor. The AI Analyst checks ThreatWinds intelligence together with your own alerts and incidents, shows its work step by step, and gives a verdict with its evidence.',
  },

  /* ── Compliance, identities ────────────────────────────── */
  {
    id: 'compliance',
    chapter: 'Compliance',
    route: '/compliance',
    target: 'main',
    title: 'Compliance, mapped and measured',
    body: 'Frameworks such as CMMC, NIST, ISO 27001 and PCI DSS come built in. Each control is checked against your real logs, and reports can be scheduled and emailed to auditors.',
  },
  {
    id: 'compliance-report',
    chapter: 'Compliance',
    route: '/compliance',
    before: [{ do: 'click', target: 'main h3', optional: true }, { do: 'wait', ms: 1500 }],
    target: 'main',
    title: 'Evidence for every control',
    body: 'Open a framework to see which controls pass, which fail and the evidence behind each one, then export the report.',
  },
  {
    id: 'user-auditor',
    chapter: 'Identity',
    route: '/user-auditor',
    target: 'main',
    title: 'Every account, every change',
    body: 'The User Auditor follows Active Directory and Linux accounts from the logs: who logged on, who was created, added to an admin group, locked out or left unused for months.',
  },

  /* ── Configure ──────────────────────────────────────────── */
  {
    id: 'datasources',
    chapter: 'Data collection',
    route: '/datasources',
    target: 'main',
    title: 'Data sources',
    body: 'Agents on servers and laptops, firewalls and switches sending syslog or NetFlow, and cloud services read through their APIs. See each source’s status, volume and last event, and open a console on any agent.',
  },
  {
    id: 'integrations',
    chapter: 'Data collection',
    route: '/integrations',
    target: 'main',
    title: 'Connect almost anything',
    body: 'Step-by-step guides for Windows, Linux and macOS agents, firewalls, antivirus, Microsoft 365, Azure, AWS, Google Cloud, GitHub and more. Unknown formats can be added as custom integrations.',
  },
  {
    id: 'alerting-rules',
    chapter: 'Detection',
    route: '/alerting-rules',
    target: 'main',
    title: 'Detection rules you can read and change',
    body: 'Hundreds of correlation rules ship with UTMStack, each with its MITRE technique and impact. Switch them on or off, edit them, write your own, or test them against a sample before saving.',
  },
  {
    id: 'pipelines',
    chapter: 'Detection',
    route: '/pipelines',
    target: 'main',
    title: 'Parsing pipelines',
    body: 'Pipelines turn raw logs into clean, named fields that rules, searches and dashboards can use. Test one against a sample log before you save it.',
  },
  {
    id: 'tenants',
    chapter: 'Multitenancy',
    route: '/tenants',
    target: 'main',
    title: 'Many companies, one console',
    body: 'Run several companies or business units from one installation, each with its own data, users and settings. Managed service providers use this to serve all their customers.',
  },

  /* ── End ────────────────────────────────────────────────── */
  {
    id: 'finish',
    chapter: 'That’s the tour',
    route: '/home',
    before: homeCards,
    placement: 'center',
    title: 'Thank you',
    body: 'Thanks for taking the tour. The console is all yours — explore it at your own pace, and ask SOC-AI anything about your data.',
  },
]
