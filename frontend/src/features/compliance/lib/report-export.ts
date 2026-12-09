import type { Control, Report } from '../types/compliance.types'
import { isManual } from '../types/compliance.types'

/**
 * The assessment register: one line per requirement and control, with the
 * verdict, who gave it, the note and the evidence files. The PDF is the report
 * for readers; this is the working list an auditor filters and samples from,
 * and it carries the evidence file names the PDF leaves out.
 */
export function buildAssessmentCsv(
  report: Report,
  library: Map<string, Control>,
  labels: { status: (status: string) => string; manual: string; automatic: string; headers: string[] },
): string {
  const label = labels.status
  const byId = new Map((report.controls ?? []).map((c) => [c.controlId, c]))
  const lines: string[][] = [labels.headers]
  for (const sec of report.sections ?? []) {
    for (const req of sec.requirements ?? []) {
      for (const cid of req.controlIds?.length ? req.controlIds : ['']) {
        const row = byId.get(cid)
        const lib = library.get(cid)
        lines.push([
          sec.name,
          req.id,
          req.name,
          label(req.status),
          cid,
          row?.name ?? lib?.name ?? '',
          lib?.familyName ?? '',
          row ? (isManual(row) ? labels.manual : labels.automatic) : '',
          row ? label(row.status) : '',
          row ? label(row.engineStatus) : '',
          row?.evidence ?? '',
          row?.note ?? '',
          (row?.evidences ?? []).map((u) => u.split('/').pop() ?? u).join('; '),
          row?.editedBy ?? '',
          row?.editedAt ?? '',
        ])
      }
    }
  }
  return lines.map((l) => l.map(csvCell).join(',')).join('\r\n')
}

function csvCell(v: string): string {
  // A leading = + - @ would run as a formula when the file is opened in a
  // spreadsheet; a quote in front keeps it text.
  const safe = /^(?:[\t\r\n]|\s*[=+\-@])/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function saveText(text: string, fileName: string, type = 'text/csv;charset=utf-8') {
  // The byte-order mark makes Excel read the file as UTF-8.
  const blob = new Blob(['﻿', text], { type })
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName
  a.click()
  URL.revokeObjectURL(href)
}
