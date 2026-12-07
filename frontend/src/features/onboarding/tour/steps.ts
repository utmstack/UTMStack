// The guided tour: one stop per feature, in the order a security team works.
// Each stop opens its page, does what a person would do there (with the demo pointer), then
// highlights the result and explains it.
//
// Everything is pointed at the real console on the tenant's own data: rows and dashboards are
// addressed by position ('the first one'), not by name. Text-based targets that stand for a
// console label carry an i18n key (`tr`), resolved at match time in dom.find, so they keep
// matching in whatever language the console is in. The demo's own text (chapter, title, body)
// lives in locales/*/onboarding.json under 'tour'.
import { useTranslation } from 'react-i18next'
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
const homeCards: Action[] = [...tidy, { do: 'click', target: { selector: 'main button', tr: 'socAi.chat.clear' }, onlyIfVisible: true }]

/** The tour stops, with their texts resolved in the visitor's language. */
export function useTourSteps(): Step[] {
  const { t } = useTranslation()
  return [
  /* ── Overview ───────────────────────────────────────────── */
  {
    id: 'welcome',
    chapter: t('onboarding.tour.chapters.overview'),
    route: '/home',
    before: homeCards,
    placement: 'center',
    title: t('onboarding.tour.steps.welcome.title'),
    body: t('onboarding.tour.steps.welcome.body'),
  },
  {
    id: 'overview-kpis',
    chapter: t('onboarding.tour.chapters.overview'),
    route: '/home',
    before: homeCards,
    target: { selector: 'a[href="/threat-management/alerts"]', tr: 'home.kpis.alerts24h', up: 1 },
    title: t('onboarding.tour.steps.overviewKpis.title'),
    body: t('onboarding.tour.steps.overviewKpis.body'),
  },
  {
    id: 'overview-sources',
    chapter: t('onboarding.tour.chapters.overview'),
    route: '/home',
    before: homeCards,
    target: { selector: 'h3', tr: 'home.datasources.title', up: 3 },
    title: t('onboarding.tour.steps.overviewSources.title'),
    body: t('onboarding.tour.steps.overviewSources.body'),
  },
  {
    id: 'overview-ai',
    chapter: t('onboarding.tour.chapters.overview'),
    route: '/home',
    before: homeCards,
    target: { selector: 'textarea[placeholder^="{tr}"]', tr: 'home.hero.placeholder', up: 2 },
    title: t('onboarding.tour.steps.overviewAi.title'),
    body: t('onboarding.tour.steps.overviewAi.body'),
  },
  {
    id: 'overview-ai-answer',
    chapter: t('onboarding.tour.chapters.overview'),
    route: '/home',
    before: [
      { do: 'click', target: { selector: 'main button', tr: 'home.hero.suggestions.systemStatus' } },
      { do: 'waitFor', target: 'main .socai-md', timeout: 30000, optional: true },
      { do: 'wait', ms: 800 },
    ],
    target: { selector: 'main .socai-md', up: 2 },
    hold: 14000,
    title: t('onboarding.tour.steps.overviewAiAnswer.title'),
    body: t('onboarding.tour.steps.overviewAiAnswer.body'),
  },

  /* ── Alerts ─────────────────────────────────────────────── */
  {
    id: 'alerts-list',
    chapter: t('onboarding.tour.chapters.threatManagement'),
    route: '/threat-management/alerts',
    before: tidy,
    target: { selector: 'table', up: 'div.rounded-xl' },
    title: t('onboarding.tour.steps.alertsList.title'),
    body: t('onboarding.tour.steps.alertsList.body'),
  },
  {
    id: 'alerts-triage',
    chapter: t('onboarding.tour.chapters.threatManagement'),
    route: '/threat-management/alerts',
    target: { selector: 'button', tr: 'alerts.status.open', up: 2 },
    title: t('onboarding.tour.steps.alertsTriage.title'),
    body: t('onboarding.tour.steps.alertsTriage.body'),
  },
  {
    id: 'alert-open',
    chapter: t('onboarding.tour.chapters.investigateAlert'),
    route: '/threat-management/alerts',
    before: [...tidy, { do: 'click', target: 'tbody tr' }, { do: 'waitFor', target: DRAWER_CLOSE, timeout: 10000 }],
    target: DRAWER,
    title: t('onboarding.tour.steps.alertOpen.title'),
    body: t('onboarding.tour.steps.alertOpen.body'),
  },
  {
    id: 'alert-actions',
    chapter: t('onboarding.tour.chapters.investigateAlert'),
    route: '/threat-management/alerts',
    before: [{ do: 'click', target: 'tbody tr', skipIf: DRAWER_CLOSE }],
    target: { selector: `${DRAWER} button`, tr: 'alerts.drawer.setStatus', up: 1 },
    title: t('onboarding.tour.steps.alertActions.title'),
    body: t('onboarding.tour.steps.alertActions.body'),
  },
  {
    id: 'alert-events',
    chapter: t('onboarding.tour.chapters.investigateAlert'),
    route: '/threat-management/alerts',
    before: [
      { do: 'click', target: 'tbody tr', skipIf: DRAWER_CLOSE },
      { do: 'click', target: { selector: `${DRAWER} nav button`, tr: 'alerts.drawer.tabs.events' } },
    ],
    target: DRAWER,
    title: t('onboarding.tour.steps.alertEvents.title'),
    body: t('onboarding.tour.steps.alertEvents.body'),
  },
  {
    id: 'alert-socai',
    chapter: t('onboarding.tour.chapters.investigateAlert'),
    route: '/threat-management/alerts',
    before: [
      { do: 'click', target: 'tbody tr' },
      { do: 'click', target: { selector: `${DRAWER} button`, tr: 'socAi.chat.ask' } },
      { do: 'type', target: `${SOC_PANEL} textarea`, text: 'Explain this alert and tell me what to do next', enter: true },
      { do: 'waitFor', target: `${SOC_PANEL} .socai-md`, timeout: 30000, optional: true },
      { do: 'wait', ms: 1500 },
    ],
    target: SOC_PANEL,
    placement: 'left',
    hold: 16000,
    title: t('onboarding.tour.steps.alertSocai.title'),
    body: t('onboarding.tour.steps.alertSocai.body'),
  },

  /* ── Incidents and adversaries ──────────────────────────── */
  {
    id: 'incidents',
    chapter: t('onboarding.tour.chapters.threatManagement'),
    route: '/threat-management/incidents',
    before: tidy,
    target: 'main',
    title: t('onboarding.tour.steps.incidents.title'),
    body: t('onboarding.tour.steps.incidents.body'),
  },
  {
    id: 'incident-open',
    chapter: t('onboarding.tour.chapters.threatManagement'),
    route: '/threat-management/incidents',
    before: [{ do: 'click', target: 'tbody tr' }, { do: 'waitFor', target: DRAWER_CLOSE, timeout: 10000 }],
    target: DRAWER,
    title: t('onboarding.tour.steps.incidentOpen.title'),
    body: t('onboarding.tour.steps.incidentOpen.body'),
  },
  {
    id: 'adversaries',
    chapter: t('onboarding.tour.chapters.threatManagement'),
    route: '/threat-management/adversaries',
    before: tidy,
    target: 'main',
    title: t('onboarding.tour.steps.adversaries.title'),
    body: t('onboarding.tour.steps.adversaries.body'),
  },

  /* ── Log Explorer ───────────────────────────────────────── */
  {
    id: 'logs-search',
    chapter: t('onboarding.tour.chapters.logExplorer'),
    route: '/log-explorer',
    before: [
      ...tidy,
      { do: 'type', target: { selector: 'input[placeholder="{tr}"]', tr: 'logExplorer.query.searchPlaceholder' }, text: 'whoami' },
      { do: 'click', target: { selector: 'button', tr: 'logExplorer.query.search' } },
      { do: 'wait', ms: 1200 },
    ],
    target: 'main',
    title: t('onboarding.tour.steps.logsSearch.title'),
    body: t('onboarding.tour.steps.logsSearch.body'),
  },
  {
    id: 'logs-sql',
    chapter: t('onboarding.tour.chapters.logExplorer'),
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
    title: t('onboarding.tour.steps.logsSql.title'),
    body: t('onboarding.tour.steps.logsSql.body'),
  },

  /* ── Dashboards ─────────────────────────────────────────── */
  {
    id: 'dashboards',
    chapter: t('onboarding.tour.chapters.dashboards'),
    route: '/dashboards/list',
    before: [...tidy, { do: 'click', target: 'main div.grid div.cursor-pointer' }, { do: 'wait', ms: 2000 }],
    target: 'main',
    title: t('onboarding.tour.steps.dashboards.title'),
    body: t('onboarding.tour.steps.dashboards.body'),
  },
  {
    id: 'dashboards-ai',
    chapter: t('onboarding.tour.chapters.dashboards'),
    route: '/dashboards/list',
    before: [
      { do: 'click', target: 'main div.grid div.cursor-pointer', skipIf: { selector: 'main button', tr: 'dashboards.actions.editWithAi' } },
      { do: 'click', target: { selector: 'main button', tr: 'dashboards.actions.editWithAi' } },
      { do: 'type', target: `${SOC_PANEL} textarea`, text: 'Add alerts by MITRE technique', enter: true },
      { do: 'waitFor', target: `${SOC_PANEL} .socai-md`, timeout: 30000, optional: true },
      { do: 'wait', ms: 2500 },
    ],
    target: SOC_PANEL,
    placement: 'left',
    hold: 13000,
    title: t('onboarding.tour.steps.dashboardsAi.title'),
    body: t('onboarding.tour.steps.dashboardsAi.body'),
  },

  /* ── Automation ─────────────────────────────────────────── */
  {
    id: 'soar-flows',
    chapter: t('onboarding.tour.chapters.automation'),
    route: '/soar/flows',
    before: tidy,
    target: 'main',
    title: t('onboarding.tour.steps.soarFlows.title'),
    body: t('onboarding.tour.steps.soarFlows.body'),
  },
  {
    id: 'soar-editor',
    chapter: t('onboarding.tour.chapters.automation'),
    route: '/soar/flows',
    before: [
      { do: 'click', target: 'tbody tr' },
      { do: 'waitFor', target: '.react-flow', timeout: 10000 },
      { do: 'wait', ms: 800 },
    ],
    target: { selector: '.react-flow', up: 2 },
    title: t('onboarding.tour.steps.soarEditor.title'),
    body: t('onboarding.tour.steps.soarEditor.body'),
  },
  {
    id: 'soar-history',
    chapter: t('onboarding.tour.chapters.automation'),
    route: '/soar/execution-history',
    before: tidy,
    target: { selector: 'table', up: 'div.rounded-xl' },
    title: t('onboarding.tour.steps.soarHistory.title'),
    body: t('onboarding.tour.steps.soarHistory.body'),
  },
  {
    id: 'soar-console',
    chapter: t('onboarding.tour.chapters.automation'),
    route: '/soar/interactive-console',
    before: [
      { do: 'click', target: 'aside button' },
      { do: 'type', target: { selector: 'input[placeholder="{tr}"]', tr: 'datasources.console.placeholder' }, text: 'whoami', enter: true },
      { do: 'wait', ms: 2500 },
    ],
    target: 'main',
    title: t('onboarding.tour.steps.soarConsole.title'),
    body: t('onboarding.tour.steps.soarConsole.body'),
  },

  /* ── Threat intelligence ───────────────────────────────── */
  {
    id: 'threat-intel',
    chapter: t('onboarding.tour.chapters.threatIntel'),
    route: '/threat-intelligence',
    before: [
      { do: 'type', target: { selector: 'input[placeholder^="{tr}"]', tr: 'threatIntel.lookup.placeholder' }, text: '8.8.8.8', optional: true },
      { do: 'click', target: { selector: 'button', tr: 'threatIntel.lookup.button' }, optional: true },
      { do: 'wait', ms: 1800 },
    ],
    target: 'main',
    title: t('onboarding.tour.steps.threatIntel.title'),
    body: t('onboarding.tour.steps.threatIntel.body'),
  },
  {
    id: 'ti-analyst',
    chapter: t('onboarding.tour.chapters.threatIntel'),
    route: '/threat-intelligence/analyst',
    before: [
      ...tidy,
      { do: 'type', target: { selector: 'input[aria-label="{tr}"]', tr: 'tiAnalyst.agent.ask' }, text: 'Is 8.8.8.8 malicious?', enter: true, optional: true },
      { do: 'waitFor', target: '.socai-md', timeout: 40000, optional: true },
      { do: 'wait', ms: 800 },
    ],
    target: 'main',
    hold: 15000,
    title: t('onboarding.tour.steps.tiAnalyst.title'),
    body: t('onboarding.tour.steps.tiAnalyst.body'),
  },

  /* ── Compliance, identities ────────────────────────────── */
  {
    id: 'compliance',
    chapter: t('onboarding.tour.chapters.compliance'),
    route: '/compliance',
    target: 'main',
    title: t('onboarding.tour.steps.compliance.title'),
    body: t('onboarding.tour.steps.compliance.body'),
  },
  {
    id: 'compliance-report',
    chapter: t('onboarding.tour.chapters.compliance'),
    route: '/compliance',
    before: [{ do: 'click', target: 'main h3', optional: true }, { do: 'wait', ms: 1500 }],
    target: 'main',
    title: t('onboarding.tour.steps.complianceReport.title'),
    body: t('onboarding.tour.steps.complianceReport.body'),
  },
  {
    id: 'user-auditor',
    chapter: t('onboarding.tour.chapters.identity'),
    route: '/user-auditor',
    target: 'main',
    title: t('onboarding.tour.steps.userAuditor.title'),
    body: t('onboarding.tour.steps.userAuditor.body'),
  },

  /* ── Configure ──────────────────────────────────────────── */
  {
    id: 'datasources',
    chapter: t('onboarding.tour.chapters.dataCollection'),
    route: '/datasources',
    target: 'main',
    title: t('onboarding.tour.steps.datasources.title'),
    body: t('onboarding.tour.steps.datasources.body'),
  },
  {
    id: 'integrations',
    chapter: t('onboarding.tour.chapters.dataCollection'),
    route: '/integrations',
    target: 'main',
    title: t('onboarding.tour.steps.integrations.title'),
    body: t('onboarding.tour.steps.integrations.body'),
  },
  {
    id: 'alerting-rules',
    chapter: t('onboarding.tour.chapters.detection'),
    route: '/alerting-rules',
    target: 'main',
    title: t('onboarding.tour.steps.alertingRules.title'),
    body: t('onboarding.tour.steps.alertingRules.body'),
  },
  {
    id: 'pipelines',
    chapter: t('onboarding.tour.chapters.detection'),
    route: '/pipelines',
    target: 'main',
    title: t('onboarding.tour.steps.pipelines.title'),
    body: t('onboarding.tour.steps.pipelines.body'),
  },
  {
    id: 'tenants',
    chapter: t('onboarding.tour.chapters.multitenancy'),
    route: '/tenants',
    target: 'main',
    title: t('onboarding.tour.steps.tenants.title'),
    body: t('onboarding.tour.steps.tenants.body'),
  },

  /* ── End ────────────────────────────────────────────────── */
  {
    id: 'finish',
    chapter: t('onboarding.tour.chapters.end'),
    route: '/home',
    before: homeCards,
    placement: 'center',
    title: t('onboarding.tour.steps.finish.title'),
    body: t('onboarding.tour.steps.finish.body'),
  },
  ]
}
