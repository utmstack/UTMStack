import { isManual, workState, type Report, type ReportSummary } from '../types/compliance.types'

export const EMPTY_SUMMARY: ReportSummary = {
  compliantPct: 0,
  total: 0,
  evaluated: 0,
  compliant: 0,
  nonCompliant: 0,
  atRisk: 0,
  notCovered: 0,
  notEvaluated: 0,
  pending: 0,
  outOfScope: 0,
}

/** Counts that say how far the assessment has gone, all derived from the report. */
export function workCounts(report: Report) {
  const rows = report.controls ?? []
  let action = 0
  let review = 0
  let done = 0
  let manual = 0
  let evidence = 0
  let withEvidence = 0
  for (const r of rows) {
    const w = workState(r)
    if (w === 'action') action++
    else if (w === 'review') review++
    if (w !== 'review') done++
    if (isManual(r)) manual++
    const n = r.evidences?.length ?? 0
    evidence += n
    if (n > 0) withEvidence++
  }
  return { total: rows.length, action, review, done, manual, evidence, withEvidence }
}
