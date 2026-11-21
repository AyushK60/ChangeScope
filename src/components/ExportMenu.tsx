/**
 * M8 export menu — the shared Export control for the Rehearsal, Compare and
 * Coverage panels. Pure builders + serializers produce the file contents at
 * click time from what the panel already holds; a Blob + object URL + a
 * temporary anchor downloads it (URL revoked afterwards).
 *
 * Accessibility: trigger is a real button with aria-haspopup/aria-expanded;
 * the menu is role="menu" with focusable menuitem buttons (Tab/Enter work
 * natively), Escape closes and restores focus to the trigger, clicking
 * outside closes without stealing focus, and completion is announced once in
 * this control's own polite status region. Blob/quota failures surface as a
 * calm status line — never a crash.
 *
 * Print honesty: browsers cannot print a file the app does not open (the app
 * never opens new tabs by policy), and printing the live app view would be
 * poor (canvas + floating cards). So the menu's print entry downloads the
 * HTML report — which carries its own print stylesheet — with a status line
 * saying to open the file and print it. Nothing here relaxes the CSP.
 */

import { useEffect, useRef, useState } from 'react'
import type { ReportDocument } from '../report/model'
import { serializeReportJson } from '../report/json'
import { reportTables, tableToCsv } from '../report/csv'
import { serializeReportHtml } from '../report/html'
import { reportFileName } from '../report/fileName'

export const EXPORT_LABEL = 'Export report'
export const EXPORT_MENU_ITEM_JSON = 'JSON'
export const EXPORT_MENU_ITEM_CSV = 'CSV'
export const EXPORT_MENU_ITEM_HTML = 'HTML'
export const EXPORT_MENU_ITEM_PRINT = 'Print (via the HTML file)'
export const EXPORT_STATUS_JSON = (name: string): string => `Downloaded ${name}`
export const EXPORT_STATUS_CSV = (count: number): string => `Downloaded ${count} CSV file${count === 1 ? '' : 's'}, one per table`
export const EXPORT_STATUS_HTML = (name: string): string => `Downloaded ${name}`
export const EXPORT_STATUS_PRINT = (name: string): string =>
  `Downloaded ${name} — open the HTML file in your browser and print it; the report page carries its own print stylesheet.`
export const EXPORT_STATUS_ERROR =
  'The export could not be created in this browser. Nothing was downloaded; no data left the page.'
export const EXPORT_DISABLED_NOTE = 'Nothing to export yet.'
/** Coverage panel explanation when the session is the synthetic fixture. */
export const EXPORT_DISABLED_SYNTHETIC =
  'No coverage numbers to export for the synthetic demo — analyze a public repository first.'

type ExportFormat = 'json' | 'csv' | 'html' | 'print'

export interface ExportMenuProps {
  /** Build the report at click time from what the panel already holds. */
  build: () => ReportDocument
  /** Extra slug parts for the file name (e.g. the two compare refs). */
  slugParts?: readonly string[]
  /** data-testid prefix, e.g. "rehearsal" → "rehearsal-export-trigger". */
  testIdPrefix: string
  /** Nothing to export: the control is disabled with an explanation. */
  disabled?: boolean
  disabledReason?: string
}

function download(fileName: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Revoke after the click has been processed — an immediate revoke can race
  // the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

export function ExportMenu({ build, slugParts = [], testIdPrefix, disabled = false, disabledReason }: ExportMenuProps) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [open])

  const closeAndRestore = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const run = (format: ExportFormat) => {
    try {
      const doc = build()
      if (format === 'json') {
        const name = reportFileName(doc, 'json', slugParts)
        download(name, serializeReportJson(doc), 'application/json')
        setStatus(EXPORT_STATUS_JSON(name))
      } else if (format === 'csv') {
        const tables = reportTables(doc)
        for (const table of tables) {
          download(reportFileName(doc, 'csv', slugParts, [table.name]), tableToCsv(table), 'text/csv')
        }
        setStatus(EXPORT_STATUS_CSV(tables.length))
      } else {
        const name = reportFileName(doc, 'html', slugParts)
        download(name, serializeReportHtml(doc), 'text/html')
        setStatus(format === 'print' ? EXPORT_STATUS_PRINT(name) : EXPORT_STATUS_HTML(name))
      }
    } catch {
      // Quota errors, Blob construction failures, or anything else: a calm
      // line instead of a crash. Nothing partial is claimed.
      setStatus(EXPORT_STATUS_ERROR)
    }
    closeAndRestore()
  }

  return (
    <div className="export-menu" ref={rootRef} data-testid={`${testIdPrefix}-export`}>
      <button
        type="button"
        ref={triggerRef}
        className="ghost-button export-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={EXPORT_LABEL}
        disabled={disabled}
        title={disabled ? (disabledReason ?? EXPORT_DISABLED_NOTE) : undefined}
        data-testid={`${testIdPrefix}-export-trigger`}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation()
            closeAndRestore()
          }
        }}
      >
        Export
      </button>
      {disabled && disabledReason ? (
        <span className="fineprint export-disabled-note" data-testid={`${testIdPrefix}-export-disabled-note`}>
          {disabledReason}
        </span>
      ) : null}
      {open && (
        <ul
          className="export-list"
          role="menu"
          aria-label={EXPORT_LABEL}
          data-testid={`${testIdPrefix}-export-menu`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              closeAndRestore()
            }
          }}
        >
          <li role="none">
            <button type="button" role="menuitem" data-testid={`${testIdPrefix}-export-json`} onClick={() => run('json')}>
              {EXPORT_MENU_ITEM_JSON}
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" data-testid={`${testIdPrefix}-export-csv`} onClick={() => run('csv')}>
              {EXPORT_MENU_ITEM_CSV}
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" data-testid={`${testIdPrefix}-export-html`} onClick={() => run('html')}>
              {EXPORT_MENU_ITEM_HTML}
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" data-testid={`${testIdPrefix}-export-print`} onClick={() => run('print')}>
              {EXPORT_MENU_ITEM_PRINT}
            </button>
          </li>
        </ul>
      )}
      {status !== null && (
        <p className="fineprint export-status" role="status" data-testid={`${testIdPrefix}-export-status`}>
          {status}
        </p>
      )}
    </div>
  )
}
