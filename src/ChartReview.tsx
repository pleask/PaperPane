import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import {
  ChartColumn,
  ChartLine,
  ChartScatter,
  Copy,
  FileText,
  Minus,
  Plus,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { DataSource } from './ChartAction.tsx'
import { DataPlot, plotPng } from './DataPlot.tsx'
import {
  asCSV,
  blank,
  heading,
  letter,
  makePlot,
  manual,
  maxColumns,
  maxLength,
  maxRows,
  numericColumns,
  startAxes,
  type Cell,
  type ChartKind,
  type Grid,
} from './chartData.ts'
import { readPdfData, readWebData, webText } from './chartExtract.ts'
import './chart-tables.css'

export default function ChartReview({ source }: { source: DataSource }) {
  const [grid, setGrid] = useState<Grid>()
  useEffect(() => {
    let live = true
    const load = async () =>
      source.kind === 'web'
        ? readWebData(source.table)
        : readPdfData(source.page, source.box, source.kind)
    void load()
      .catch(() => manual('Couldn’t read this object. Enter values or paste cells below.'))
      .then((result) => {
        if (live) setGrid(result)
      })
    return () => {
      live = false
    }
  }, [source])
  if (!grid) return <p role="status">Reading text on this computer…</p>
  return <Editor source={source} initial={grid} />
}

type Position = { row: number; col: number }

function ManualTable({ table }: { table: HTMLTableElement }) {
  if (table.rows.length > maxRows || [...table.rows].some((row) => row.cells.length > maxColumns))
    return <p>Refer to the full table in the saved page.</p>
  return (
    <table className="chart-snapshot">
      <tbody>
        {[...table.rows].map((row, i) => (
          <tr key={i}>
            {[...row.cells].map((cell, j) => (
              <td
                key={j}
                rowSpan={Math.min(maxRows, cell.rowSpan)}
                colSpan={Math.min(maxColumns, cell.colSpan)}
              >
                {cell.querySelector('table,img,math,s,del')
                  ? '[See original]'
                  : webText(cell).slice(0, maxLength)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Original({ source, initial, active }: { source: DataSource; initial: Grid; active?: Cell }) {
  const [zoom, setZoom] = useState(false)
  const original = active?.original
  const box = original?.box
  const sourceView = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Reveal the printed cell within this pane only. Leave the focused grid
    // input and the reader's scroll position in place.
    const host = sourceView.current!
    const mark = host.querySelector('.chart-mark, .selected')
    if (!mark) return
    const a = host.getBoundingClientRect()
    const b = mark.getBoundingClientRect()
    if (b.left < a.left || b.right > a.right)
      host.scrollLeft += b.left - a.left + (b.width - a.width) / 2
    if (b.top < a.top || b.bottom > a.bottom) host.scrollTop += b.top - a.top + (b.height - a.height) / 2
  }, [original, zoom])
  return (
    <section className="chart-source" aria-label="Original">
      <div className="chart-head">
        <strong>Original</strong>
        <span>
          {source.label}
          {source.kind !== 'web' && ' · p. ' + source.page.pageNumber}
        </span>
        {source.kind !== 'web' && (
          <button
            type="button"
            className="icon"
            title={zoom ? 'Fit original' : 'Enlarge original'}
            aria-label={zoom ? 'Fit original' : 'Enlarge original'}
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
          </button>
        )}
      </div>
      <div className="chart-source-scroll" ref={sourceView}>
        {source.kind === 'web' ? (
          initial.source === 'manual' ? (
            <ManualTable table={source.table} />
          ) : (
            <table className="chart-snapshot">
              <tbody>
                {initial.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j} className={cell.original === original ? 'selected' : ''}>
                        {cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className={'chart-crop' + (zoom ? ' enlarged' : '')}>
            {source.original}
            {box && (
              <span
                className="chart-mark"
                style={{
                  top: box.y * 100 + '%',
                  left: box.x * 100 + '%',
                  width: box.w * 100 + '%',
                  height: box.h * 100 + '%',
                }}
              />
            )}
          </div>
        )}
      </div>
      <div className="chart-hint">
        {original && !original.generated ? (
          <span>
            Printed value &nbsp; <strong>{original.text || 'Blank'}</strong>
          </span>
        ) : initial.source === 'manual' ? (
          'Manual entry'
        ) : initial.source === 'labels' ? (
          'From printed data labels. Check each pair.'
        ) : (
          'Select a cell to check the original.'
        )}
      </div>
    </section>
  )
}

const plots = { Bar: ChartColumn, Line: ChartLine, Scatter: ChartScatter }
const address = (r: number, c: number) => letter(c) + (r + 1)
function Editor({ source, initial }: { source: DataSource; initial: Grid }) {
  const [grid, setGrid] = useState(initial)
  const [axes, setAxes] = useState(() => startAxes(initial))
  const [kind, setKind] = useState<ChartKind>('Bar')
  const [active, focus] = useState<Position>()
  const [hovered, hover] = useState<Position>()
  const labelColumn = useRef(axes.x)
  const [notice, notify] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => notify(''), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const [copyError, fail] = useState('')
  const [manualCopy, showCSV] = useState(false)
  const table = useRef<HTMLTableElement>(null)
  const chart = useRef<SVGSVGElement>(null)
  const { rows, header } = grid
  const cols = rows[0].length
  const changed = grid !== initial
  const plot = makePlot(grid, { kind, ...axes })
  const selected = hovered ?? active
  const activeCell = selected && rows[selected.row]?.[selected.col]
  const hasData = rows.slice(Number(header)).some((row) => row.some((cell) => cell.text.trim()))
  const gaps = typeof plot === 'string' ? 0 : plot.points.filter((p) => p.y === undefined).length
  function clear() {
    fail('')
    notify('')
    showCSV(false)
  }
  function focusInput({ row, col }: Position) {
    table.current?.querySelector<HTMLInputElement>('[data-cell="' + address(row, col) + '"]')?.focus()
  }
  function update(next: Grid, select?: Position) {
    clear()
    setGrid(next)
    if (next.rows[0].length !== cols || next.header !== header) setAxes(startAxes(next))
    if (select) requestAnimationFrame(() => focusInput(select))
  }
  function write(row: number, col: number, values: string[][], paste = false) {
    const height = Math.max(rows.length, row + values.length)
    const width = Math.max(cols, ...values.map((r) => col + r.length))
    if (
      height > maxRows ||
      width > maxColumns ||
      values.some((r) => r.some((v) => v.length > maxLength))
    ) {
      fail('Use up to 120 rows, 16 columns and 500 characters per cell.')
      return
    }
    const next = Array.from({ length: height }, (_, i) =>
      Array.from({ length: width }, (_, j) => {
        const cell = rows[i]?.[j] ?? blank()
        const text = values[i - row]?.[j - col]
        return text === undefined ? cell : { ...cell, text }
      }),
    )
    update({ ...grid, rows: next })
    if (paste) setAxes(startAxes({ ...grid, rows: next }))
  }
  function paste(e: ClipboardEvent<HTMLInputElement>, row: number, col: number) {
    const text = e.clipboardData.getData('text/plain')
    if (!/[\t\n\r]/.test(text) && text.length <= maxLength) return
    e.preventDefault()
    if (text.length > maxLength * maxRows * maxColumns) {
      fail('Paste a smaller selection.')
      return
    }
    const values = text
      .replace(/\r\n?/g, '\n')
      .replace(/\n$/, '')
      .split('\n', maxRows + 1)
    if (values.length > maxRows) {
      fail('Paste up to 120 rows.')
      return
    }
    const block = values.map((r) => r.split('\t', maxColumns + 1))
    if (block.some((line) => line.length !== block[0].length)) {
      fail('Paste rectangular rows. Keep a tab for each empty cell.')
      return
    }
    write(row, col, block, true)
  }
  function choose(mode: ChartKind) {
    clear()
    if (mode !== 'Bar' && kind === 'Bar') {
      labelColumn.current = axes.x
      const columns = numericColumns(grid).filter((i) => i !== axes.y)
      if (!columns.includes(axes.x) && columns.length) setAxes({ ...axes, x: columns[0] })
    }
    if (mode === 'Bar' && kind !== 'Bar' && labelColumn.current < cols && labelColumn.current !== axes.y)
      setAxes({ ...axes, x: labelColumn.current })
    setKind(mode)
  }
  async function copy(format: 'PNG' | 'CSV') {
    clear()
    try {
      if (format === 'CSV') await navigator.clipboard.writeText(asCSV(rows))
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': plotPng(chart.current!) })])
      notify(format === 'CSV' ? 'Copied table as CSV.' : 'Copied chart as PNG.')
    } catch {
      if (format === 'CSV') showCSV(true)
      else fail('Couldn’t copy this image. Check clipboard access and try again.')
    }
  }

  return (
    <div className="chart-editor">
      <div className="chart-file" title={source.name}>
        <FileText size={14} />
        <span>{source.name}</span>
      </div>
      <div className="chart-pair">
        <Original {...{ source, initial }} active={activeCell} />
        <section className="chart-view" aria-label="Chart preview">
          <div className="chart-head">
            <strong>Chart</strong>
            <div className="chart-choices" role="group" aria-label="Chart type">
              {(Object.keys(plots) as ChartKind[]).map((name) => {
                const Icon = plots[name]
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={name === kind}
                    onClick={() => choose(name)}
                  >
                    <Icon size={15} />
                    {name}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="chart-axes">
            {(['x', 'y'] as const).map((axis) => (
              <label key={axis}>
                {kind === 'Bar' ? (axis === 'x' ? 'Label' : 'Value') : axis.toUpperCase()}
                <select
                  aria-label={axis === 'x' ? 'Label or X column' : 'Value or Y column'}
                  value={axes[axis]}
                  onChange={(e) => {
                    clear()
                    setAxes({ ...axes, [axis]: Number(e.target.value) })
                  }}
                >
                  {rows[0].map((_, i) => (
                    <option value={i} key={i}>
                      {letter(i) + ' · ' + heading(grid, i)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="chart-result">
            {typeof plot === 'string' ? (
              <p role="status">{plot}</p>
            ) : (
              <DataPlot
                {...{ chart, kind, plot }}
                active={selected?.row}
                focus={(row) => hover(row === undefined ? undefined : { row, col: axes.y })}
              />
            )}
          </div>
          {!!gaps && (
            <div className="chart-hint">
              {gaps === 1 ? '1 missing value' : gaps + ' missing values'} · Gaps are left blank.
            </div>
          )}
        </section>
      </div>
      {initial.notice && (
        <div className="chart-notice" role="status">
          {initial.notice}
        </div>
      )}
      <div className="chart-tools">
        <strong>Table</strong>
        <label>
          <input
            type="checkbox"
            checked={header}
            onChange={(e) => update({ ...grid, header: e.target.checked })}
          />
          First row as headers
        </label>
        <button
          disabled={rows.length >= maxRows}
          onClick={() =>
            update(
              { ...grid, rows: [...rows, rows[0].map(() => blank())] },
              { row: rows.length, col: 0 },
            )
          }
        >
          <Plus size={14} />
          Row
        </button>
        <button
          disabled={cols >= maxColumns}
          onClick={() =>
            update({ ...grid, rows: rows.map((r) => [...r, blank()]) }, { row: 0, col: cols })
          }
        >
          <Plus size={14} />
          Column
        </button>
        <button
          disabled={!changed}
          onClick={() => {
            update(initial)
            setAxes(startAxes(initial))
            setKind('Bar')
            focus(undefined)
          }}
        >
          <RotateCcw size={14} />
          Reset
        </button>
      </div>
      <div className="chart-grid-scroll">
        <table className="chart-grid" ref={table} aria-label="Editable data">
          <thead>
            <tr>
              <th scope="col">#</th>
              {rows[0].map((_, j) => (
                <th key={j} scope="col">
                  <span>
                    {letter(j)}
                    <button
                      type="button"
                      disabled={cols <= 2}
                      title={'Remove column ' + letter(j)}
                      aria-label={'Remove column ' + letter(j)}
                      onClick={() => {
                        focus(undefined)
                        update({ ...grid, rows: rows.map((r) => r.filter((_, k) => j !== k)) })
                      }}
                    >
                      <Minus size={13} />
                    </button>
                  </span>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className={header && i === 0 ? 'chart-header-row' : ''}>
                <th scope="row">{i + 1}</th>
                {row.map((cell, j) => {
                  const key = address(i, j)
                  const edited = cell.text !== (cell.original?.text ?? '')
                  return (
                    <td key={j} className={edited ? 'edited' : ''}>
                      <input
                        aria-label={key}
                        data-cell={key}
                        value={cell.text}
                        onFocus={() => focus({ row: i, col: j })}
                        onBlur={() => focus(undefined)}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={maxLength}
                        onKeyDown={(e) => {
                          if (
                            e.nativeEvent.isComposing ||
                            !['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)
                          )
                            return
                          e.preventDefault()
                          focusInput({
                            row: i + (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1),
                            col: j,
                          })
                        }}
                        onPaste={(e) => paste(e, i, j)}
                        onChange={(e) => write(i, j, [[e.target.value]])}
                      />
                    </td>
                  )
                })}
                <td>
                  <button
                    type="button"
                    title={'Remove row ' + (i + 1)}
                    aria-label={'Remove row ' + (i + 1)}
                    disabled={rows.length <= 2 || (header && i === 0)}
                    onClick={() => {
                      focus(undefined)
                      update({ ...grid, rows: rows.filter((_, k) => i !== k) })
                    }}
                  >
                    <Minus size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manualCopy && (
        <textarea
          readOnly
          autoFocus
          aria-label="CSV for manual copy"
          onFocus={(e) => e.target.select()}
          value={asCSV(rows)}
        />
      )}
      <footer>
        <span role={copyError ? 'alert' : 'status'}>
          {copyError ||
            notice ||
            (manualCopy
              ? 'Select and copy the CSV above.'
              : changed
                ? 'Edits last until you close this window.'
                : 'Check the data before copying. The original stays unchanged.')}
        </span>
        <button disabled={typeof plot === 'string'} onClick={() => void copy('PNG')}>
          <Copy size={15} />
          Copy chart
        </button>
        <button className="primary" disabled={!hasData} onClick={() => void copy('CSV')}>
          <Copy size={15} />
          Copy CSV
        </button>
      </footer>
    </div>
  )
}
