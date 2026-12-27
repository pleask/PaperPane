import { clamp, joinText, type Place, type Rect, type Row } from './core.ts'

export type Ink = { width: number; height: number; ink: Uint8Array }
type Band = { left: number; right: number; top: number; bottom: number; rule: boolean }

const caption =
  /^(fig(?:ure)?|tab(?:le)?)\.?\s+([a-z]?\d+(?:\.\d+)*[a-z]?|[a-z](?:\.\d+)+|[ivxlcdm]+)(?:\s*[:.|‒–—-]\s*|\s*$)/i
const equation = /\(\s*([a-z]?\.?\d+(?:\.\d+)*[a-z]?)\s*\)$/i
const end = (r: Rect) => r.x + r.w
const middle = (r: Rect) => r.y + r.h / 2

// Hyperref destinations like table.caption.12 can point to printed Table 6.
// A destination at the top of a chart may be far above its caption.
function marker(rows: Row[], to: Place) {
  const math = to.kind === 'equation'
  const number = /^(?:fig(?:ure)?|tab(?:le)?|eq(?:uation)?)\.((?:[a-z]\.?)?\d+(?:\.\d+)*[a-z]?)$/i.exec(
    to.key ?? '',
  )?.[1]
  let best = Infinity,
    found
  for (const r of rows) {
    const m = (math ? equation : caption).exec(r.text)
    if (!m || (!math && to.kind !== (m[1].toLowerCase().startsWith('f') ? 'figure' : 'table'))) continue
    const printed = m[math ? 1 : 2]
    const dy = r.y - to.y
    if (dy < -0.095 || (math && dy > 0.12)) continue
    const dx = to.x === undefined ? 0 : Math.max(0, r.x - to.x, to.x - end(r))
    const score =
      Math.abs(dy) +
      (dy < -0.025 ? 0.6 : 0) +
      dx * (math ? 0.1 : 0.55) +
      (number && printed !== number ? 0.9 : 0)
    if (score < best) {
      best = score
      found = { r, printed }
    }
  }
  return found
}

// Infer a gutter only from repeated prose edges. Full-width floats often share
// a page with two columns of text, and may even be centred over that gutter.
function margins(rows: Row[], ref: Row | undefined, to: Place) {
  const numbers = rows.filter((r) => /^\d+$/.test(r.text) && end(r) < 0.085)
  let left = numbers.length >= 5 ? Math.max(...numbers.map(end)) + 0.003 : 0,
    right = 1
  const prose = rows.filter((r) => r.w > 0.19 && r.w < 0.45 && r.text.split(/\s+/).length >= 4)
  const a = prose.filter((r) => end(r) > 0.41 && end(r) < 0.51 && r.x < 0.24)
  const b = prose.filter((r) => r.x >= 0.48 && r.x < 0.59 && end(r) > 0.76)
  const paired =
    ref &&
    rows.some(
      (r) =>
        Math.abs(middle(r) - middle(ref)) < ref.h &&
        ((end(r) < 0.51 && ref.x > 0.5) || (r.x > 0.5 && end(ref) < 0.51)) &&
        (to.kind === 'equation' ? equation.test(r.text) : caption.test(r.text)),
    )
  if (
    paired ||
    (a.length + b.length >= 5 && ((a.length && b.length) || Math.max(a.length, b.length) >= 8))
  ) {
    const mid = (Math.max(...a.map(end), 0.45) + Math.min(...b.map((r) => r.x), 0.55)) / 2
    if (ref && ref.x < mid && end(ref) > mid) return { left, right }
    if ((ref?.x ?? to.x ?? 0) < mid) right = mid
    else left = mid
  }
  // A short line of prose can touch the top of a large delimiter in the
  // projection. Restrict the scan to the formula side of that blank gutter.
  if (ref && to.kind === 'equation' && to.x !== undefined && to.x < ref.x - 0.04) {
    for (const r of rows) {
      if (
        r.x >= left &&
        r.x < left + 0.18 &&
        end(r) < to.x - 0.025 &&
        r.y > ref.y - 2.3 * ref.h &&
        r.y < ref.y - 0.5 * ref.h &&
        /^\p{L}{3,}(?:\s+\p{L}+)*[,.:]?$/u.test(r.text)
      )
        left = end(r) + 0.007
    }
  }
  return { left, right }
}

function inspect(rows: Row[], to: Place) {
  const hit = marker(rows, to)
  const { left, right } = margins(rows, hit?.r, to)
  const local = rows.filter((r) => r.x + r.w / 2 >= left && r.x + r.w / 2 <= right)
  const lines: Row[] = []
  if (hit && to.kind !== 'equation') {
    const first = hit.r
    lines.push(first)
    for (const r of local.slice().sort((a, b) => a.y - b.y || a.x - b.x)) {
      const prev = lines.at(-1)!
      // Typeset subscripts may start a separate PDF text run above the
      // next baseline. They belong to the current line, not a new line.
      if (r.y < prev.y + first.h * 0.6 || (r.h < first.h * 0.82 && r.x > first.x + 0.02)) continue
      const spacing = (middle(r) - middle(prev)) / first.h
      if (spacing > 1.7 || caption.test(r.text)) break
      if (spacing > 1.35 && r.w < first.w * 0.4 && /[.!?]$/.test(prev.text)) break
      if (r.h < first.h * 0.86 || r.h > first.h * 1.16) break
      if (Math.abs(r.x - first.x) > 0.024 && Math.abs(r.x + r.w / 2 - first.x - first.w / 2) > 0.024)
        break
      lines.push(r)
    }
  }
  return { hit, lines, left, right, local }
}

export function printedLabel(rows: Row[], to: Place) {
  const { hit, lines, local } = inspect(rows, to)
  if (!hit) return
  const label = to.kind[0].toUpperCase() + to.kind.slice(1) + ' ' + hit.printed
  if (!lines.length) return { label }
  const parts = lines.flatMap((line) =>
    local
      .filter((r) => r.x >= line.x - 0.005 && Math.abs(middle(r) - middle(line)) < line.h * 0.5)
      .sort((a, b) => a.x - b.x),
  )
  const detail = joinText(parts).replace(caption, '').trim()
  return { label, detail: detail || undefined }
}

// The projected ink bands include image objects, table rules, accents, and paths
// that are entirely absent from PDF text extraction.
function bands(rows: Row[], left: number, right: number, mask?: Ink) {
  const runs: Band[] = []
  function add(a: number, b: number, top: number, bottom: number, rule = false) {
    const prev = runs.at(-1)
    if (!prev || top > prev.bottom) runs.push({ left: a, right: b, top, bottom, rule })
    else {
      prev.left = Math.min(prev.left, a)
      prev.right = Math.max(prev.right, b)
      prev.bottom = Math.max(prev.bottom, bottom)
      prev.rule ||= rule
    }
  }
  if (!mask) {
    for (const r of rows.slice().sort((a, b) => a.y - b.y)) add(r.x, end(r), r.y, r.y + r.h)
    return runs
  }
  const { width: w, height: h, ink } = mask,
    x0 = Math.round(w * left),
    x1 = Math.round(w * right)
  for (let y = 0; y < h; y++) {
    let a = x1,
      b = x0,
      run = 0,
      longest = 0
    for (let x = x0; x < x1; x++) {
      if (ink[y * w + x]) {
        a = Math.min(a, x)
        b = x + 1
        longest = Math.max(longest, ++run)
      } else run = 0
    }
    if (b > a) add(a / w, b / w, y / h, (y + 1) / h, longest > 0.25 * (x1 - x0))
  }
  return runs
}

export function clipGeometry(rows: Row[], to: Place, mask?: Ink): Rect {
  const { hit, lines, left, right, local } = inspect(rows, to)
  const runs = bands(local, left, right, mask)
  const math = to.kind === 'equation',
    table = to.kind === 'table'
  const em = hit?.r.h || 0.013
  const center = hit ? middle(hit.r) : to.y + em / 2
  if (!runs.length) {
    const h = math ? 0.1 : 0.35
    return { x: left, y: clamp(to.y - (math ? 0.04 : 0.02), 0, 1 - h), w: right - left, h }
  }
  function nearest(y: number) {
    let i = runs.findIndex((b) => b.bottom >= y)
    if (i < 0) return runs.length - 1
    if (i && y - runs[i - 1].bottom < runs[i].top - y) i--
    return i
  }
  let first = nearest(center),
    last = nearest(lines.length ? middle(lines.at(-1)!) : center)
  const hasTop = !!hit && !math && hit.r.y - to.y > em * 2
  if (hasTop) {
    const start = runs.findIndex((b) => b.bottom >= to.y + em * 0.15)
    if (start >= 0) first = Math.min(start, first)
  } else {
    const before = runs[first - 1],
      after = runs[last + 1]
    const above = before ? runs[first].top - before.bottom : Infinity
    const below = after ? after.top - runs[last].bottom : Infinity
    // Default to a figure above, table below. A nearby closing rule or a
    // missing neighbour on the usual side can reverse that convention.
    const up =
      !math &&
      !!hit &&
      (table
        ? above < 1.8 * em && !!before?.rule && !after?.rule && below > above
        : above < 3.5 * em || below > 3.5 * em)
    function extend(step: -1 | 1) {
      const start = step === 1 ? last : first
      for (let i = start; runs[i + step]; i += step) {
        const next = runs[i + step]
        const gap = step === 1 ? next.top - runs[i].bottom : runs[i].top - next.bottom
        const firstGap = i === start
        const limit = math ? 1.1 : table ? (firstGap ? 1.8 : 1.08) : firstGap ? 3.5 : 1.86
        if (gap > em * limit) break
        const text = local.filter((r) => middle(r) >= next.top && middle(r) <= next.bottom)
        if (text.some((r) => caption.test(r.text) || (math && equation.test(r.text)))) break
        if (math) {
          if (text.some((r) => /^\p{L}{3,}[,:.]?$|\p{L}{3,}\s+\p{L}{2,}/u.test(r.text))) break
          if (gap > em * 0.56 && !text.some((r) => /[=+−±∑∫≤≥]/.test(r.text))) break
        }
        const prose = text.some(
          (r) => r.w > (right - left) * 0.53 && r.text.length > 42 && r.h >= 0.88 * em,
        )
        if (!math && !firstGap && prose && (!table || (runs[i].rule && gap > 0.75 * em))) break
        if (step === 1) last = i + step
        else first = i + step
      }
    }
    if (math || up) extend(-1)
    if (math || !up) extend(1)
  }
  return bounds(runs, first, last, left, right)
}

function bounds(runs: Band[], first: number, last: number, left: number, right: number) {
  const chosen = runs.slice(first, last + 1)
  const x = Math.max(left, Math.min(...chosen.map((b) => b.left)) - 0.017)
  const endX = Math.min(right, Math.max(...chosen.map((b) => b.right)) + 0.017)
  const top = runs[first].top,
    bottom = runs[last].bottom
  const y = Math.max(0, top - Math.min(0.012, (top - (runs[first - 1]?.bottom ?? 0)) / 2))
  const endY = Math.min(1, bottom + Math.min(0.012, ((runs[last + 1]?.top ?? 1) - bottom) / 2))
  return { x, y, w: endX - x, h: endY - y }
}

// A new table may have the same schema. Only attach a continuation if column
// headings repeat at the same positions with no new caption above them.
export function repeatedHeader(source: Row[], first: Rect, rows: Row[]) {
  const inside = (r: Row) => r.x >= first.x && end(r) <= end(first)
  const head = source.filter(
    (r) =>
      inside(r) &&
      r.y >= first.y &&
      r.y < first.y + Math.min(0.18, first.h) &&
      !caption.test(r.text) &&
      /\p{L}/u.test(r.text),
  )
  const next = rows
    .filter((r) => r.y < 0.2 && r.x < end(first) && end(r) > first.x)
    .sort((a, b) => a.y - b.y)
  for (const cell of next) {
    if (caption.test(cell.text)) break
    const firstCell = head.find((r) => r.text === cell.text && Math.abs(r.x - cell.x) < 0.012)
    if (!firstCell) continue
    const repeated = head.some(
      (r) =>
        r.x > end(firstCell) + 0.02 &&
        Math.abs(r.y - firstCell.y) < firstCell.h * 0.4 &&
        next.some(
          (n) =>
            n.text === r.text && Math.abs(n.x - r.x) < 0.012 && Math.abs(n.y - cell.y) < cell.h * 0.4,
        ),
    )
    if (repeated) return cell
  }
}

export function continuedTable(rows: Row[], header: Row, frame: Rect, mask?: Ink) {
  const local = rows.filter((r) => r.x >= frame.x && end(r) <= end(frame))
  const runs = bands(local, frame.x, end(frame), mask)
  const index = runs.findIndex((b) => b.top <= middle(header) && b.bottom >= middle(header))
  if (index < 0) return
  const rule = runs[index - 1]
  const first = rule?.rule && runs[index].top - rule.bottom < header.h ? index - 1 : index
  let last = index
  while (runs[last + 1] && runs[last + 1].top - runs[last].bottom < 1.15 * header.h) {
    const next = runs[last + 1]
    if (local.some((r) => middle(r) >= next.top && middle(r) <= next.bottom && caption.test(r.text)))
      break
    last++
  }
  if (runs[last].bottom < header.y + 2 * header.h) return
  const { y, h } = bounds(runs, first, last, frame.x, end(frame))
  return { x: frame.x, y, w: frame.w, h }
}
