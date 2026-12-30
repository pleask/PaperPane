import { clamp, joinText, type Place, type Rect, type Row } from './core.ts'

export type Ink = { width: number; height: number; ink: Uint8Array }
type Band = { left: number; right: number; top: number; bottom: number; rule: boolean }

const caption =
  /^(fig(?:ure)?|tab(?:le)?)\.?\s+([a-z]?\d+(?:\.\d+)*[a-z]?|[a-z](?:\.\d+)+|[ivxlcdm]+)(?:\s*[:.|‒–—-]\s*|\s*$)/i
const equation = /\(\s*([a-z]?\.?\d+(?:\.\d+)*[a-z]?)\s*\)$/i
const end = (r: Rect) => r.x + r.w
const middle = (r: Rect) => r.y + r.h / 2

// Use the same caption grammar for both clipping and night reading.
export function figureAnchors(rows: Row[], page: number): Place[] {
  const figures: Place[] = []
  for (const row of rows) {
    const m = caption.exec(row.text)
    // A reference such as “Figure 2.1 shows…” can otherwise parse as
    // a caption for Figure 2, with a full stop immediately before the 1.
    if (
      m?.[1].toLowerCase().startsWith('f') &&
      !(/\.$/.test(m[0]) && /^\d/.test(row.text.slice(m[0].length)))
    ) {
      figures.push({
        kind: 'figure',
        page,
        label: 'Figure ' + m[2],
        key: 'figure.' + m[2],
        x: row.x,
        y: row.y,
      })
    }
  }
  return figures
}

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
    if (ref && to.kind === 'equation' && !paired) {
      // Inline maths can split a single column into many text runs
      // resembling two columns. A right-aligned equation number then
      // risks leaving the left half of the expression outside the crop.
      const spansGutter = rows.some(
        (r) => Math.abs(middle(r) - middle(ref)) < ref.h && r.x < mid - 0.01 && end(r) > mid + 0.004,
      )
      const wideLines = rows.filter(
        (r) => Math.abs(middle(r) - middle(ref)) < 0.095 && r.w > 0.49 && r.text.length > 40,
      )
      // A full-width caption can sit above two genuine columns.
      if (spansGutter || (wideLines.some((r) => r.y < ref.y) && wideLines.some((r) => r.y > ref.y)))
        return { left, right }
    }
    if ((ref?.x ?? to.x ?? 0) < mid) right = mid
    else left = mid
  }
  // A wrapfigure may occupy the outer third of a single-column page.
  // Confirm the repeated edge of the paragraph beside its caption before
  // narrowing the scan. A short, centred caption alone is not a gutter.
  if (ref && to.kind === 'figure' && ref.w < 0.4) {
    const nearby = rows.filter((r) => Math.abs(r.y - ref.y) < 0.18 && r.text.length >= 26)
    const beside = (edges: Row[]) =>
      edges.length >= 3 && edges.some((r) => Math.abs(middle(r) - middle(ref)) < ref.h)
    if (ref.x > 0.55 && beside(nearby.filter((r) => end(r) <= ref.x && end(r) > ref.x - 0.043)))
      left = Math.max(left, ref.x - 0.007)
    if (end(ref) < 0.45 && beside(nearby.filter((r) => r.x >= end(ref) && r.x < end(ref) + 0.043)))
      right = Math.min(right, end(ref) + 0.007)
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

function captionRows(local: Row[], first: Row) {
  const lines: Row[] = []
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
    if (Math.abs(r.x - first.x) > 0.024 && Math.abs(r.x + r.w / 2 - first.x - first.w / 2) > 0.024) break
    lines.push(r)
  }
  return lines
}

function inspect(rows: Row[], to: Place) {
  const hit = marker(rows, to)
  const { left, right } = margins(rows, hit?.r, to)
  const local = rows.filter((r) => r.x + r.w / 2 >= left && r.x + r.w / 2 <= right)
  const lines = hit && to.kind !== 'equation' ? captionRows(local, hit.r) : []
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

// Text extraction has no horizontal rules. Look for rows of cells close to
// the caption so an evidence excerpt can find the same table as the preview.
function hasCells(rows: Row[], y: number, em: number, step: 1 | -1) {
  const near = rows.filter((r) => {
    const dy = (middle(r) - y) * step
    return dy > 0 && dy <= 4.6 * em && !caption.test(r.text)
  })
  return near.some((r) => {
    const row = near.filter((other) => Math.abs(middle(r) - middle(other)) < em * 0.45)
    return (
      row.some((other) => other.x > end(r) + 0.02) &&
      (row.length >= 3 || row.some((cell) => /\d/.test(cell.text)))
    )
  })
}

function measureClip(rows: Row[], to: Place, mask?: Ink) {
  const info = inspect(rows, to)
  const runs = bands(info.local, info.left, info.right, mask)
  const frame = frameBounds(rows, to, info, runs, mask)
  return { ...info, runs, frame }
}

export function clipGeometry(rows: Row[], to: Place, mask?: Ink): Rect {
  const measured = measureClip(rows, to, mask)
  const { frame, lines } = measured
  if (to.kind !== 'figure' || !mask || !lines.length) return frame

  // A wide gap below a chart can make the following paragraph look
  // closer to the caption. Reuse the artwork detection from dark mode
  // to recover separated panels and stop at the end of the caption.
  const art = artworkBounds(rows, measured, mask)
  if (!art || art.y >= frame.y - 0.01) return frame
  const last = lines.at(-1)!
  const bottom = Math.min(frame.y + frame.h, last.y + last.h + 0.009)
  const x = Math.min(art.x, frame.x)
  return { x, y: art.y, w: Math.max(end(frame), end(art)) - x, h: bottom - art.y }
}

function frameBounds(
  rows: Row[],
  to: Place,
  info: ReturnType<typeof inspect>,
  runs: Band[],
  mask?: Ink,
): Rect {
  const { hit, lines, left, right, local } = info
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
    // A thin closing rule can be nearer than the next chart or table.
    // Vertical grid lines can also join the whole table into one band.
    // In that case a wide mark above a caption could be artwork, so
    // check for cells if another rule is competing for the caption.
    const closingRule =
      before?.rule &&
      (!after?.rule || before.bottom - before.top < 0.5 * em || hasCells(local, runs[first].top, em, -1))
    const up =
      !math &&
      !!hit &&
      (table
        ? above < 1.8 * em &&
          below > above &&
          (closingRule || (!mask && hasCells(local, runs[first].top, em, -1)))
        : above < 3.5 * em || below > 3.5 * em)
    const previous =
      up &&
      local
        .filter((r) => r.y < runs[first].top - em && caption.test(r.text))
        .sort((a, b) => b.y - a.y)[0]
    const ceiling = previous ? middle(captionRows(local, previous).at(-1)!) : 0
    function extend(step: -1 | 1) {
      const start = step === 1 ? last : first
      for (let i = start; runs[i + step]; i += step) {
        const next = runs[i + step]
        const gap = step === 1 ? next.top - runs[i].bottom : runs[i].top - next.bottom
        const firstGap = i === start
        let limit = math ? 1.1 : table ? (firstGap ? 1.8 : mask ? 1.08 : 1.25) : firstGap ? 3.5 : 1.86
        if (previous && step === -1 && next.top <= ceiling) break
        // Rotated column labels can leave a large gap in the text layer.
        if (!mask && table && step === 1 && gap > limit * em && hasCells(local, next.top, em, 1))
          limit = firstGap ? 4 : 2.25
        if (gap > em * limit) break
        const text = local.filter((r) => middle(r) >= next.top && middle(r) <= next.bottom)
        if (text.some((r) => caption.test(r.text) || (math && equation.test(r.text)))) break
        // The final, shorter line of a paragraph can look like a chart
        // label. Check for a full line of prose immediately above it.
        if (up && !table && !firstGap && gap > em && text.length === 1) {
          const tail = text[0]
          if (
            /[.!?]$/.test(tail.text) &&
            tail.h >= 0.88 * em &&
            local.some(
              (r) =>
                Math.abs(r.x - tail.x) < 0.006 &&
                tail.y > r.y &&
                tail.y - r.y < 1.45 * tail.h &&
                r.w > (right - left) * 0.53 &&
                r.text.length > 42,
            )
          )
            break
        }
        if (math) {
          if (text.some((r) => /^\p{L}{3,}[,:.]?$|\p{L}{3,}\s+\p{L}{2,}/u.test(r.text))) break
          if (gap > em * 0.56 && !text.some((r) => /[=+−±∑∫≤≥]/.test(r.text))) break
        }
        const prose = text.some(
          (r) => r.w > (right - left) * 0.53 && r.text.length > 42 && r.h >= 0.88 * em,
        )
        if (!math && !firstGap && prose && (!table || (runs[i].rule && gap > 0.75 * em))) break
        // A running title and its underline can span both columns
        // immediately above the top rule of a table.
        if (
          up &&
          table &&
          !firstGap &&
          next.top < 0.08 &&
          gap > 0.55 * em &&
          runs[i].rule &&
          rows.some(
            (r) => r.y < next.bottom && next.top - r.y < 2 * em && r.w > 0.28 && r.text.length > 20,
          )
        )
          break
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

// The artwork and its labels retain the publisher's colours. The prose
// caption below (or above) it uses the same palette as the rest of the page.
export function figureArt(rows: Row[], to: Place, ink?: Ink): Rect | undefined {
  return artworkBounds(rows, measureClip(rows, to, ink), ink)
}

function artworkBounds(
  rows: Row[],
  measured: ReturnType<typeof measureClip>,
  ink?: Ink,
): Rect | undefined {
  const { hit, lines, left, right, frame } = measured
  if (!hit || !lines.length) return
  const label = hit.r
  const top = label.y,
    em = label.h
  // PDF text extraction may combine every series label on a baseline.
  // Such a legend can be as wide as a running title or a line of prose.
  const legend = (r: Row) => r.h <= 1.15 * em && (r.text.match(/\w\s*=\s*[-−]?\d/g)?.length ?? 0) >= 2
  const last = lines.at(-1)!,
    bottom = last.y + last.h
  // A wrapfigure can occupy just the outer third of an otherwise
  // single-column page. Stop at the repeated edge of the adjoining prose.
  const nearby = rows.filter((r) => r.y < top && r.y > top - 0.2 && r.text.length >= 26)
  const before = nearby.filter((r) => end(r) <= label.x + 0.002 && end(r) > label.x - 0.043)
  const after = nearby.filter((r) => r.x >= end(label) - 0.002 && r.x < end(label) + 0.043)
  const a = before.length >= 3 ? Math.max(left, label.x - 0.007) : left
  const b = after.length >= 3 ? Math.min(right, end(label) + 0.007) : right
  const local = rows.filter((r) => r.x + r.w / 2 >= a && r.x + r.w / 2 <= b)
  const above = top - frame.y,
    below = frame.y + frame.h - bottom
  const min = Math.max(0.033, em * 2.9)
  const up = above >= below && above >= min
  let start = up ? frame.y : top
  let x0 = up ? Math.max(a, frame.x) : b,
    x1 = up ? Math.min(b, end(frame)) : a
  // A second plot or a labelled subfigure can be farther from the
  // caption than the gap between paragraphs. Extend across that gap
  // only when there is uninterrupted artwork on the other side.
  const runs = a === left && b === right ? measured.runs : bands(local, a, b, ink)
  const panels = local.filter(
    (r) => r.y < top && top - r.y < 0.6 && /^\([a-h]\)\s/i.test(r.text) && r.w > 0.14,
  )
  const ceiling = rows.reduce(
    (limit, r) =>
      r.y < top - em * 1.45 && r.x < b - 0.045 && end(r) > a + 0.045 && caption.test(r.text)
        ? Math.max(limit, r.y + r.h)
        : limit,
    0,
  )
  for (let j = runs.length - 1; j >= 0; j--) {
    const run = runs[j]
    if (
      run.top >= start ||
      run.bottom > top + 0.002 ||
      run.bottom - run.top < em * 1.55 ||
      run.right - run.left < 0.055
    )
      continue
    if (run.top < ceiling) break
    const gap = start - run.bottom
    const panel = panels.find((r) => r.y > run.bottom && r.y < start)
    if (gap > Math.max(panel ? 0.15 : 0.08, 4 * em)) break
    // A heading with a coloured background can span an entire column.
    // Don't attach a single isolated text line as an extra panel.
    if (
      !panel &&
      run.bottom - run.top < 2.5 * em &&
      local.some((r) => middle(r) >= run.top && middle(r) <= run.bottom && !legend(r))
    )
      break
    // Superscripts sometimes merge two prose baselines into a band tall
    // enough to look like a plot. Check the band itself as well as the gap.
    const from = run.bottom - run.top < em * 3.2 ? run.top : run.bottom
    const between = local.filter((r) => middle(r) > from && middle(r) < start)
    if (
      between.some(
        (r) =>
          caption.test(r.text) ||
          (r.text.length > 40 &&
            r.w > (b - a) * 0.5 &&
            !legend(r) &&
            !(panel && r.y >= panel.y && r.y < panel.y + em * 4)),
      )
    )
      break
    const head = between.find(
      (r) => middle(r) > run.bottom && r.y - run.bottom < em * 1.8 && r.y < top && r.h >= em * 1.12,
    )
    if (head) break
    start = Math.max(ceiling, run.top - 0.01)
    x0 = Math.min(x0, Math.max(a, run.left - 0.016))
    x1 = Math.max(x1, Math.min(b, run.right + 0.016))
  }
  if (top - start >= min && x0 < x1) {
    // A native link can land in the middle of a multi-row legend.
    const splitLegend = local.some((r) => r.y < start && start - r.y < 0.04 && legend(r))
    if (!up || start < frame.y - 0.01 || splitLegend) {
      // Panel titles or a legend can sit just above the first drawn mark.
      const lead = local.filter(
        (r) =>
          r.y >= ceiling && (r.y >= 0.07 || legend(r)) && r.y >= start - 0.12 && r.y < start + 0.004,
      )
      const gap = lead.length === 1 && top - start > 0.45 ? 0.12 : 0.04
      for (const row of lead) {
        if (
          row.y < start - gap ||
          (row.text.length > 38 && !legend(row)) ||
          row.h > (gap > 0.1 ? 2.2 : 1.3) * em ||
          caption.test(row.text)
        )
          continue
        start = Math.max(ceiling, Math.min(start, row.y - 0.006))
        x0 = Math.min(x0, Math.max(a, row.x - 0.014))
        x1 = Math.max(x1, Math.min(b, end(row) + 0.014))
      }
    }
    if (a !== left || b !== right) {
      const first = runs.find((run) => run.bottom > start && run.top < top)
      if (first) start = Math.max(start, first.top - 0.01)
    }
    // Running headers and the rules below them are outside the figure.
    const header = rows.find(
      (r) =>
        r.y < 0.07 &&
        r.y >= start - 0.012 &&
        r.text.length > 15 &&
        r.w > 0.22 &&
        end(r) > a &&
        r.x < b &&
        !legend(r),
    )
    if (header && top - header.y > 0.085) start = Math.max(start, header.y + header.h + 0.004)
    return { x: x0, y: start, w: x1 - x0, h: top - start - 0.003 }
  }
  if (
    below >= min &&
    !local.some(
      (r) => r.y > bottom && r.y < frame.y + frame.h && r.w > (b - a) * 0.54 && r.text.length > 43,
    )
  )
    return { ...frame, y: bottom + 0.003, h: below - 0.003 }
}
