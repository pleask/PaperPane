import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChartColumn, Table2 } from 'lucide-react'
import type { PDFPageProxy } from 'pdfjs-dist'
import type { Rect } from './core.ts'
import type { Paper } from './paper.ts'
import { Modal } from './widgets.tsx'

const ChartReview = lazy(() => import('./ChartReview.tsx'))
export type DataSource = { name: string; label: string } & (
  | { kind: 'table' | 'region' | 'figure'; page: PDFPageProxy; box: Rect; original: ReactNode }
  | { kind: 'web'; table: HTMLTableElement }
)

export function ChartAction({ source }: { source: DataSource }) {
  const [opened, open] = useState<DataSource>()
  const trigger = useRef<HTMLButtonElement>(null)
  const figure = source.kind === 'figure'
  const title = figure ? 'View as table' : source.kind === 'region' ? 'Explore data' : 'View as chart'
  function close() {
    open(undefined)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  return (
    <>
      <button
        className="chart-action"
        type="button"
        ref={trigger}
        onMouseUp={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          open(source)
        }}
        aria-haspopup="dialog"
      >
        {figure ? <Table2 size={15} /> : <ChartColumn size={15} />} {title}
      </button>
      {opened &&
        createPortal(
          <div
            onMouseUp={(e) => e.stopPropagation()}
            onMouseMove={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <Modal title="Chart and table" onClose={close}>
              <Suspense fallback={<p role="status">Opening the original…</p>}>
                <ChartReview source={opened} />
              </Suspense>
            </Modal>
          </div>,
          document.body,
        )}
    </>
  )
}

// Keep app controls outside the saved table and its annotated text nodes.
// Only the unabridged article offers conversion, never a partial excerpt.
export function WebTableActions({
  flow,
  book,
}: {
  flow: RefObject<HTMLDivElement | null>
  book: Paper
}) {
  const [tables, setTables] = useState<{ table: HTMLTableElement; target: HTMLElement }[]>([])
  useEffect(() => {
    const elements = flow.current!.querySelectorAll<HTMLTableElement>('.web-content table')
    const targets: typeof tables = []
    for (const table of elements) {
      if (
        table.parentElement?.closest('table') ||
        table.rows.length < 2 ||
        table.rows[0].cells.length < 2
      )
        continue
      const target = document.createElement('div')
      target.className = 'web-chart-action'
      table.after(target)
      targets.push({ table, target })
    }
    setTables(targets)
    return () => targets.forEach((t) => t.target.remove())
  }, [flow, book])
  return tables.map(({ target, table }, i) =>
    createPortal(
      <ChartAction
        source={{
          kind: 'web',
          name: book.name,
          table,
          label: table.caption?.textContent?.trim() || 'Table ' + (i + 1),
        }}
      />,
      target,
      String(i),
    ),
  )
}
