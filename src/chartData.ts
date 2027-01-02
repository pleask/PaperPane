import type { Rect } from './core.ts'

// Keep the printed value and location across edits and row/column removals.
// The headings generated for a chart or a blank grid have no printed origin.
export type Cell = { text: string; original?: { text: string; box?: Rect; generated?: boolean } }
export type Grid = {
  rows: Cell[][]
  header: boolean
  source: 'table' | 'labels' | 'manual'
  notice?: string
}
export type ChartKind = 'Bar' | 'Line' | 'Scatter'
export const maxColumns = 16
export const maxRows = 120
export const maxLength = 500
export const letter = (col: number) => String.fromCharCode(65 + col)
export const blank = (text = ''): Cell =>
  text ? { text, original: { text, generated: true } } : { text }
export const printed = (text: string, box?: Rect): Cell => ({ text, original: { text, box } })

export function manual(notice: string): Grid {
  return {
    source: 'manual',
    header: true,
    rows: [
      [blank('Label'), blank('Value')],
      [blank(), blank()],
      [blank(), blank()],
    ],
    notice,
  }
}

// Only interpret unambiguous decimals and known unit suffixes. Preserve the
// printed magnitude of percentages. Don't flatten superscripts or footnotes.
const numeric = /^([+−-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+−-]?\d+)?)(?:[ \u00a0\u202f]*([^\s]+))?$/
const knownUnit =
  /^(?:%|‰|°[CF]?|[fpnµμmcdkMGT]?(?:s|m[²³]?|g|Hz|J|W|Wh|Pa|L|l|V|A|K|B|bit|mol)|min|hr|h|days?|years?|px|bps|ppm)$/
export function quantity(text: string) {
  const match = numeric.exec(text.trim())
  if (!match) return
  const unit = match[2] ?? ''
  if (unit) {
    const parts = unit.split('/')
    if (parts.length > 2 || parts.some((p) => !knownUnit.test(p))) return
  }
  const value = Number(match[1].replace(/−/g, '-'))
  if (
    !Number.isFinite(value) ||
    Math.abs(value) > Number.MAX_SAFE_INTEGER ||
    (value !== 0 && Math.abs(value) < 1e-300) ||
    (value === 0 && /[1-9]/.test(match[1].split(/[eE]/)[0]))
  )
    return
  return { value, unit }
}
export const missing = (s: string) => /^(?:[-–—]|n\/?a|\.\.)?$/i.test(s.trim())

export function spreadsheetCell(text: string) {
  // CSV quoting alone doesn't stop spreadsheet programs evaluating formulas.
  // Allow signed numbers, but never arbitrary expressions or invisible prefixes.
  const formula = /^[\s\p{Cf}\p{Cc}]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text)
  const safe = formula && !(quantity(text) && /^[+-][\d.]/.test(text)) ? "'" + text : text
  return /[",\r\n;\t]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
}

export function asCSV(rows: Cell[][]) {
  return rows.map((row) => row.map((c) => spreadsheetCell(c.text)).join(',')).join('\r\n')
}

export function inferHeader(row: Cell[]) {
  return row.slice(1).every((c) => !missing(c.text) && !quantity(c.text) && !/^[+−-]?[.\d]/.test(c.text))
}

export function numericColumns(grid: Grid) {
  const body = grid.rows.slice(Number(grid.header))
  return grid.rows[0]
    .map((_, i) => i)
    .filter(
      (i) =>
        body.some((row) => quantity(row[i].text)) &&
        body.every((row) => missing(row[i].text) || quantity(row[i].text)),
    )
}

export function startAxes(grid: Grid) {
  // Prefer the final metric to a leading row ID or count.
  const numbers = numericColumns(grid)
  const y = numbers.findLast((i) => i !== 0) ?? numbers[0] ?? 1
  return { x: y === 0 ? 1 : 0, y }
}

export function heading(grid: Grid, col: number) {
  return (grid.header && grid.rows[0][col].text.trim()) || 'Column ' + letter(col)
}

export type Point = { label: string; text: string; x?: number; y?: number; row: number }
export type Plot = { points: Point[]; xLabel: string; yLabel: string; percentage: boolean }
export type ChartSettings = { kind: ChartKind; x: number; y: number }

// Reject mixed units instead of silently rescaling or dropping a difficult cell.
export function makePlot(grid: Grid, { x, y, kind }: ChartSettings): Plot | string {
  if (x === y) return 'Choose different columns for the two axes.'
  const from = Number(grid.header)
  const rows = grid.rows.slice(from)
  const titles = grid.rows[0].map((_, i) => heading(grid, i))
  let percentage = false
  for (const column of kind === 'Bar' ? [y] : [x, y]) {
    const units = new Set<string>()
    const declared = titles[column]
      .match(/(?:[(\[]([^\]()]+)[)\]]|([%‰]))$/)
      ?.slice(1)
      .find(Boolean)
      ?.trim()
    for (const [index, row] of rows.entries()) {
      const raw = row[column].text
      if (missing(raw)) continue
      const value = quantity(raw)
      if (!value)
        return (
          'Check ' +
          letter(column) +
          (index + from + 1) +
          '. Choose a numeric column or enter a plain number.'
        )
      units.add(value.unit || declared || '')
    }
    const unit = [...units][0]
    if (units.size > 1 || (unit && declared && unit !== declared))
      return 'Check the units in column ' + letter(column) + '. Use one unit throughout.'
    if (unit && !declared && titles[column].split(/\s+/).at(-1) !== unit)
      titles[column] += ' (' + unit + ')'
    if (column === y) percentage = unit === '%'
  }
  const points = rows.map((row, i) => ({
    row: i + from,
    label: row[x].text.trim(),
    text: row[y].text.trim(),
    x: quantity(row[x].text)?.value,
    y: quantity(row[y].text)?.value,
  }))
  const data = points.filter((p) => p.y !== undefined)
  if (!data.length) return 'Choose a column with numbers, or enter values in the table.'
  const absent = data.find((p) => (kind === 'Bar' ? !p.label : p.x === undefined))
  if (absent)
    return (
      'Enter a ' + (kind === 'Bar' ? 'label' : 'number') + ' in ' + letter(x) + (absent.row + 1) + '.'
    )
  if (kind === 'Line') {
    if (data.length < 2) return 'A line needs at least two points.'
    if (data.some((p, i) => i && p.x! <= data[i - 1].x!))
      return 'Use increasing X values for a line, or choose Scatter.'
  }
  return { points, xLabel: titles[x], yLabel: titles[y], percentage }
}
