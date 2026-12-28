import { joinText, loc, normal, terms, type Place, type Rect, type Row, type Sheet } from './core.ts'
import { clipGeometry, printedLabel } from './clipGeometry.ts'
import { readingColumns, sectionAt, webRange } from './sections.ts'
import type { Paper } from './paper.ts'

export type Evidence = { to: Place; text: string; section?: Place; refs: Place[] }

const mid = (r: Rect) => r.y + r.h / 2
const right = (r: Rect) => r.x + r.w
const within = (r: Rect, b: Rect) =>
  mid(r) >= b.y && mid(r) <= b.y + b.h && r.x + r.w / 2 >= b.x && r.x + r.w / 2 <= right(b)
const prose = (s: string) => normal(s.replace(/[\p{Cc}\p{Cf}]/gu, ' '))

// Preserve the citation destinations in the page, including ambiguous pairs of
// papers by the same author and year. Repeated links on an author and date are one citation.
export function refsFor(sheet: Sheet, rows: Rect[]) {
  const refs = new Map<string, Place>()
  for (const { rect, to } of sheet.links) {
    if (to?.kind !== 'citation') continue
    if (
      rows.some(
        (r) =>
          Math.abs(mid(rect) - mid(r)) < 0.62 * Math.max(rect.h, r.h) &&
          rect.x < right(r) + 0.003 &&
          right(rect) > r.x - 0.003,
      )
    ) {
      refs.set(loc(to), to)
    }
  }
  return [...refs.values()]
}

// A fraction of a long article can mean dozens of paragraphs. Keep the
// selection in view even if the preceding paragraph is extremely long.
export function webSelectionEvidence(book: Paper, at: Place): Evidence | undefined {
  const span = webRange(book, at)
  const box = at.boxes?.[0]
  if (!span || !box) return
  const { start, end } = span
  const sheet = book.sheets[at.page]
  const rows = sheet.rows.slice(start, end)
  const before = sheet.rows[start - 1]?.text.slice(-480) ?? ''
  const selected = rows.map((row) => row.text).join(' ')
  const after = sheet.rows[end]?.text.slice(0, 480) ?? ''
  const offset = Math.max(0, before.length + 1 + Math.floor(box.x * rows[0].text.length) - 1050)
  const text = [before, selected, after]
    .join(' ')
    .slice(offset, offset + 3000)
    .trim()
  const to: Place = { ...at, layout: 'html', label: 'Selection' }
  return { text, to, section: sectionAt(book, at), refs: refsFor(sheet, rows) }
}

// A conventional table may have several text runs per row. For numbered
// methods spanning several lines, the PDF often lists all lines in a cell
// together. Preserve those lines as one cell under the printed row label.
function byLine(rows: Row[]) {
  const lines: Row[][] = []
  for (const r of [...rows].sort((a, b) => mid(a) - mid(b) || a.x - b.x)) {
    const prev = lines.at(-1)
    if (!prev || mid(r) - mid(prev[0]) > 0.6 * Math.max(r.h, prev[0].h)) lines.push([r])
    else prev.push(r)
  }
  return lines
}

// Large cell padding and table rules can leave the text-only crop at the
// caption. Include adjacent rows only if their cells line up in multiple columns.
function tableRows(sheet: Sheet, frame: Rect, rows: Row[]) {
  if (!rows.length || byLine(rows).some((line) => line.length > 1)) return rows
  const side = right(frame) < 0.51 ? -1 : frame.x > 0.49 ? 1 : 0
  const lines = byLine(
    sheet.rows.filter(
      (r) => !within(r, frame) && (!side || (side < 0 ? right(r) < 0.515 : r.x > 0.485)),
    ),
  )
  for (const step of [1, -1]) {
    let edge = step === 1 ? frame.y + frame.h : frame.y
    const cells: Row[] = []
    let prev: Row[] = []
    for (const line of step === 1 ? lines : [...lines].reverse()) {
      const gap = (mid(line[0]) - edge) * step
      if (gap < 0) continue
      if (
        gap > Math.max(0.06, 3.5 * line[0].h) ||
        line.length < 2 ||
        line.some((r) => r.text.length > 50 || r.h > 0.026)
      )
        break
      if (
        prev.length &&
        line.filter((r) =>
          prev.some((p) => Math.abs(p.x - r.x) < 0.014 || Math.abs(right(r) - right(p)) < 0.014),
        ).length < 2
      )
        break
      edge = mid(line[0])
      cells.push(...line)
      prev = line
    }
    if (cells.length > prev.length) return [...rows, ...cells]
  }
  return rows
}

function tableText(rows: Row[]) {
  const x0 = Math.min(...rows.map((r) => r.x))
  const labels = rows.filter((r) => r.x < x0 + 0.03 && /^[A-Z]{1,4}\d{1,3}\b/.test(r.text))
  const keyed = labels.length >= 2 && labels.every((r, i) => !i || r.y > labels[i - 1].y + 0.008)
  const lines = byLine(rows)
  const out: string[] = []
  let group: Row[][] = []
  const flush = () => {
    if (group.length)
      out.push(
        group
          .sort((a, b) => a[0].x - b[0].x)
          .map((cell) => joinText(cell))
          .join(' | '),
      )
    group = []
  }
  for (const line of lines) {
    const key = keyed && labels.find((label) => line.includes(label))
    // A spanning cell can end just above a new label on almost the same
    // baseline. Preserve the PDF's order when its last line is still in that cell.
    if (key && group.length) {
      for (const r of line) {
        if (r.y >= key.y - key.h * 0.05 || rows.indexOf(r) > rows.indexOf(key)) continue
        const prev = group.find((g) => Math.abs(g[0].x - r.x) < 0.005)
        if (prev) prev.push(r)
      }
    }
    const pending = key ? line.filter((r) => !group.some((g) => g.includes(r))) : line
    if (!keyed || key || mid(line[0]) < labels[0].y) flush()
    for (const r of pending.sort((a, b) => a.x - b.x)) {
      const cell = group.find(
        (g) =>
          Math.abs(g[0].x - r.x) < 0.009 ||
          (keyed && r.x > g[0].x && r.x < right(g[0]) && mid(r) > mid(g[0])) ||
          (keyed && g.some((a) => Math.abs(right(a) - r.x) < 0.002 && Math.abs(mid(a) - mid(r)) < a.h)),
      )
      if (cell) cell.push(r)
      else group.push([r])
    }
  }
  flush()
  return out.join('\n')
}

function* paragraphs(rows: Row[], headings?: Set<number>) {
  let block: Row[] = []
  let length = 0
  for (const row of rows) {
    if (headings?.has(row.y)) {
      if (block.length) yield block
      block = []
      length = 0
      continue
    }
    const previous = block.at(-1)
    if (previous) {
      const gap = row.y - (previous.y + previous.h)
      const h = Math.max(row.h, previous.h)
      const nextColumn =
        row.y < previous.y - 1.8 * h ||
        (gap > -0.6 * h && (row.x > right(previous) + 0.035 || right(row) < previous.x - 0.035))
      const startsList = /:$/.test(previous.text) && /^\s*(?:[•–-]|\d+[.)])/.test(row.text)
      const newParagraph =
        gap > (startsList ? 1.8 : 0.54) * h ||
        (gap > -0.3 * h && row.x > previous.x + 0.015 && /[.!?]$/.test(previous.text))
      if (
        nextColumn ||
        newParagraph ||
        length + row.text.length > 970 ||
        (length > 650 && /[.!?]$/.test(previous.text))
      ) {
        // If a word spans two lines, carry both into the same excerpt.
        const carry =
          !nextColumn && !newParagraph && block.length > 1 && /[-‐]$/.test(previous.text)
            ? block.pop()
            : undefined
        yield block
        block = carry ? [carry] : []
        length = carry ? carry.text.length + 1 : 0
      }
    }
    block.push(row)
    length += row.text.length + 1
  }
  if (block.length) yield block
}

// A pinned object and a search hit should describe exactly the same PDF content.
export function objectExcerpt(sheet: Sheet, to: Place) {
  const b = clipGeometry(sheet.rows, to)
  const inClip = sheet.rows.filter((r) => within(r, b))
  const rows = to.kind === 'table' ? tableRows(sheet, b, inClip) : inClip
  const text = to.kind === 'table' ? tableText(rows) : joinText(rows)
  return { b, rows, text }
}

// A float's typeset position can precede its own section. Prefer the
// closest paragraph that links to it, provided it is on a neighbouring page.
export function nearbyMention(book: Paper, to: Place, b: Rect) {
  let closest: { page: number; rect: Rect; excerpt: string } | undefined
  let distance = Infinity
  const id = loc(to)
  for (let page = Math.max(0, to.page - 1); page <= to.page + 1 && page < book.sheets.length; page++) {
    for (const link of book.sheets[page].links) {
      if (link.to?.kind !== to.kind || loc(link.to) !== id || (page === to.page && within(link.rect, b)))
        continue
      const d = Math.abs(page + mid(link.rect) - to.page - to.y)
      if (d < distance) {
        distance = d
        closest = { page, rect: link.rect, excerpt: link.excerpt }
      }
    }
  }
  return closest
}

type Candidate = Evidence & { context: string }
function* candidates(book: Paper): Generator<Candidate> {
  const byPage = new Map<number, Place[]>()
  for (const to of book.places)
    if (['figure', 'table', 'equation'].includes(to.kind)) {
      if (!byPage.has(to.page)) byPage.set(to.page, [])
      byPage.get(to.page)!.push(to)
    }
  // Snapshot an unfinished scan once. Layout reconstruction for each
  // paragraph would otherwise index an entire draft on every line.
  const layout =
    book.ready === false && !book.web
      ? { sheets: book.sheets, outline: book.outline, places: book.places }
      : book
  for (const [page, sheet] of book.sheets.entries()) {
    const seen = new Set<string>()
    const objects = new Set<Row>()
    for (const to of byPage.get(page) ?? []) {
      const label = printedLabel(sheet.rows, to)
      if (!label || seen.has(label.label)) continue
      seen.add(label.label)
      const { b, rows, text } = objectExcerpt(sheet, to)
      for (const r of rows) objects.add(r)
      const nearby = nearbyMention(book, to, b)
      const section =
        (nearby && sectionAt(layout, { page: nearby.page, x: nearby.rect.x, y: nearby.rect.y })) ??
        sectionAt(layout, { page, x: to.x ?? b.x, y: to.y })
      // Equations are often named only in the lines that introduce them. Use
      // those lines to rank the formula, keeping the actual excerpt unchanged.
      const lead =
        to.kind === 'equation'
          ? joinText(
              sheet.rows.filter(
                (r) => mid(r) < b.y && mid(r) >= b.y - 0.07 && r.x < right(b) && right(r) > b.x,
              ),
            )
          : ''
      const target = { ...to, ...label }
      yield {
        to: target,
        context: [lead, nearby?.excerpt].join(' '),
        text: (text || target.detail || target.label)
          .replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ')
          .slice(0, 3200),
        section,
        refs: refsFor(sheet, rows),
      }
    }
    for (const column of readingColumns(layout, page)) {
      // Web documents have no running headers or footers. Respect their
      // actual headings and keep content at both ends of the article.
      const headings = book.web ? new Set(book.outline.map((h) => h.y)) : undefined
      const body = book.web
        ? column
        : column.filter(
            (r) =>
              !objects.has(r) &&
              r.y > 0.045 &&
              r.y < 0.945 &&
              !(right(r) < 0.085 && /^\d+$/.test(r.text)),
          )
      for (const rows of paragraphs(body, headings)) {
        const text = prose(joinText(rows))
        if (!text || (!book.web && (text.length < 38 || !/\p{L}{3}/u.test(text)))) continue
        const { x, y } = rows[0]
        const section = sectionAt(layout, { page, x, y })
        if (/^(?:references|bibliography|works cited)\s*$/i.test(section?.label ?? '')) continue
        // A heading alone isn't a useful answer, and can otherwise outrank the
        // paragraph below it when a query repeats the method's name.
        if (
          section &&
          (text === section.label || text.replace(/^[A-Z0-9][\d.]*\s+/, '') === section.detail)
        )
          continue
        const to: Place = {
          kind: 'passage',
          page,
          y,
          x,
          label: book.web ? 'Passage' : 'Passage · p. ' + (page + 1),
          layout: book.web ? 'html' : undefined,
          boxes: rows.map(({ x, y, w, h }) => ({ x, y, w, h })),
        }
        yield { to, text, section, refs: refsFor(sheet, rows), context: '' }
      }
    }
  }
}

// PDF text layers often separate a subscript from its symbol. A lookup
// may spell the same variable as alpha_1, α1 or α ₁. Keep the printed text
// and its page geometry intact and normalise only the index.
const greek = new Map(
  'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'
    .split(' ')
    .map((name, i) => [name, 'αβγδεζηθικλμνξοπρστυφχψω'[i]]),
)
const notation = (value: string) =>
  normal(value)
    .toLowerCase()
    .replace(/\b([a-z]+)(?=[ _{]*\d)/g, (word) => greek.get(word) ?? word)
    .replace(/([α-ω])\s*_?\s*\{?(\d+)\}?/gu, '$1$2')
const tokenize = (text: string) =>
  terms(notation(text)).map((t) =>
    t.length > 5
      ? t.replace(/(?:ing|ed|s)$/, '')
      : t.length > 3 && !/ss$/.test(t)
        ? t.replace(/s$/, '')
        : t,
  )
const labelOf = (p?: Place) => (p ? [p.label, p.detail].filter(Boolean).join(' ') : '')
function build(book: Paper) {
  const df = new Map<string, number>()
  const items = Array.from(candidates(book), ({ context, ...e }) => {
    const tokens = tokenize(e.text)
    const counts = new Map<string, number>()
    for (const w of tokens) counts.set(w, (counts.get(w) ?? 0) + 1)
    for (const w of counts.keys()) df.set(w, (df.get(w) ?? 0) + 1)
    return {
      e,
      counts,
      size: tokens.length,
      heading: new Set(tokenize(labelOf(e.section))),
      context: new Set(tokenize(context)),
      plain: tokens.join(' '),
    }
  })
  return { items, df }
}
const cache = new WeakMap<Paper, ReturnType<typeof build>>()
const boilerplate =
  /\b(?:did|authors?|main|key|different|various|work(?:ed|s)?|say|explain|describe[ds]?|compar(?:e|ed|ing)|defin(?:e[ds]?|itions?)|methods?|tables?|figures?|equations?|papers?|original(?:ly)?|introduc(?:e|ed)|own|summari[sz]e|approach(?:es)?|propos(?:e|ed))\b/g
export const labels = (s: string) =>
  Array.from(
    s.matchAll(
      /\b(fig(?:ure)?|tab(?:le)?|eq(?:uation)?|sec(?:tion)?|appendix)(?=\b|\d)\.?\s*\(?([a-z]?\d+(?:\.\d+)*[a-z]?|[a-z])\b/gi,
    ),
    (m) => (m[1].slice(0, 2) + m[2]).toLowerCase(),
  )

// Rank only local document content. The caller may ask a model to select an item,
// but its text, location, linked references and surrounding section stay paired.
export function evidenceFor(
  book: Paper,
  query: string,
  limit: number,
  purpose: 'question' | 'explanation' = 'question',
): Evidence[] {
  if (!query.trim() || !Number.isFinite(limit) || limit < 1) return []
  const index = cache.get(book) ?? build(book)
  if (book.ready) cache.set(book, index)
  const { items, df } = index
  const q = normal(query).toLowerCase()
  const words = [...new Set(tokenize(q.replace(boilerplate, ' ')))].slice(0, 60)
  const explicit = new Set(labels(query))
  const codes = (q.match(/\b[a-z]{1,3}\d{1,3}\b/g) ?? [])
    .slice(0, 16)
    .map((code) => new RegExp('^' + code + '\\b', 'im'))
  // A search for the meaning of notation may include the word
  // "equations". That is not a request to show every numbered equation.
  const requested =
    purpose === 'explanation'
      ? undefined
      : q.match(/\b(figures?|equations?|tables?)\b/)?.[1]?.replace(/s$/, '')
  const inventory =
    /\b(?:which|what|list|name|enumerate)\b/.test(q) &&
    /\b(?:tested|compared|evaluated|studied|used)\b/.test(q)
  const namedObjects = items.filter(
    ({ e }) =>
      e.to.kind !== 'passage' &&
      explicit.has(e.to.kind.slice(0, 2) + e.to.label.toLowerCase().split(' ').at(-1)),
  )
  const provenance =
    /\b(?:sources?|papers|cit(?:e[ds]?|ations?)|references?|introduced|original(?:ly)?|proposed|prior|inspired|adapted|provenance|attribut\w*)\b/.test(
      q,
    )
  const methods =
    /\b(?:methods?|approach(?:es)?|techniques?|rules?|compar\w*|procedures?|algorithms?|baselines?)\b/.test(
      q,
    )
  const origins = methods && provenance
  const page = q.match(/\b(?:page|p)\.?\s+(\d+)\b/)?.[1]
  const resultSummary =
    /^(?:what (?:are|were) (?:the |their )?(?:main |key )?(?:results?|findings?|outcomes?)|what (?:did|do) (?:the authors|they|you) (?:find|conclude))\??$/.test(
      q,
    ) ||
    (methods && !words.length && /\bcompar\w*/.test(q))
  const overview =
    resultSummary ||
    /^(?:what (?:did|do) (?:the authors|they|you) do|how does (?:this|it) work|what(?:'s| is) the (?:point|goal|purpose) of (?:this|the) paper)\??$/.test(
      q,
    ) ||
    /^(?:what(?:'s| is) (?:this|the) (?:paper|study)(?: about)?\??$|(?:tl;?\s?dr|summary|summari[sz]e|overview)\b)/i.test(
      q,
    ) ||
    /\b(?:main|key|principal|major|central) (?:claims?|results?|contributions?|findings?|takeaways?|argument)\b/.test(
      q,
    )
  const caveats =
    /\b(?:limitations?|weakness\w*|caveats?|shortcomings?|future work|generali[sz]ability)\b/.test(q)
  const performance = /\b(?:best|strongest|winner|highest|outperform\w*)\b/.test(q)
  const countNoun = /\b(?:how many|number of)\s+(\w+)/.exec(q)?.[1]
  const count =
    countNoun &&
    new RegExp(
      '\\b(?:\\d[\\d,]*|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty)\\s+' +
        countNoun +
        '\\b',
      'i',
    )
  const technical =
    !/\b(?:better|worse|best|performance|limit\w*|results?|weakness\w*|impact|effect|ablat\w*|sensitivit\w*|accurac\w*)\b/.test(
      q,
    )
  const ranked = items.map(({ e, counts, size, context, heading, plain }) => {
    const clip = e.to.kind !== 'passage'
    const specific = clip && namedObjects.some((item) => item.e === e)
    let score = specific ? 500 : 0
    if (
      !clip &&
      namedObjects.some(
        ({ e: other }) =>
          e.to.page === other.to.page &&
          e.to.boxes?.some(
            (r) =>
              Math.abs(mid(r) - other.to.y) < 0.045 &&
              (other.to.kind !== 'equation' ||
                other.to.x == null ||
                (r.x < other.to.x + 0.03 && right(r) > other.to.x - 0.03)),
          ),
      )
    )
      score += 9
    const section = labelOf(e.section)
    const key = e.section?.key
      ?.replace(/^(?:sub)*section\./, 'se')
      .replace(/^appendix\./, 'ap')
      .toLowerCase()
    if (explicit.size) {
      if (key && explicit.has(key)) score += 28
      if (labels(e.text).some((id) => explicit.has(id))) score += 12
    }
    for (const word of words) {
      const f = counts.get(word) || 0
      const idf = Math.log(1 + (items.length + 0.5) / ((df.get(word) ?? 0) + 0.5))
      if (f) score += (idf * 2.2 * f) / (f + 0.5 + 0.7 * Math.min(3, size / 60))
      if (heading.has(word)) score += idf * 0.7
      if (context.has(word)) score += idf * (requested === e.to.kind ? 1.1 : 0.3)
    }
    if (words.length > 1 && (' ' + plain + ' ').includes(' ' + words.join(' ') + ' ')) score += 5
    if (codes.some((code) => code.test(e.text))) score += 12
    if (requested === e.to.kind && words.some((word) => context.has(word) && /\d/.test(word))) score += 8
    if (
      inventory &&
      e.to.kind === 'table' &&
      words.some((word) => counts.has(word) || heading.has(word))
    ) {
      if (words.some((word) => tokenize(e.text.slice(0, 110)).includes(word))) score += 5
      if (e.refs.length) score += 6
      if (e.to.page < book.sheets.length * 0.35) score += 4
    }
    if (page && e.to.page === Number(page) - 1) score += q.includes(e.to.kind) ? 60 : 30
    const quantity = count && count.exec(e.text)
    if (quantity) {
      score += 9
      if (/\b(?:all|we (?:compare|test|study|evaluate)|across|in total)\b/i.test(e.text)) score += 4
      if (
        e.to.page < book.sheets.length * 0.3 ||
        /abstract|results|method|introduction|design/i.test(section)
      )
        score += 3
      const lead = e.text.slice(Math.max(0, quantity.index - 42), quantity.index)
      if (/\bwe (?:compare|test|study|evaluate|use|include|consider) (?:all )?$/i.test(lead)) score += 6
      if (e.to.kind === 'table' && quantity.index < 55) score += 5
    }
    if (overview) {
      if (/abstract|contributions?|conclusions?/i.test(section)) score += 12
      else if (e.to.page === 0 && !clip) score += 5
      if (/(?:^|\b)(?:results?|findings?)\b/i.test(section)) {
        score += resultSummary ? 13 : 6
        if (e.to.kind === 'table') score += 2
      }
    }
    if (performance && /\b(?:best|strongest|highest|outperform\w*|top[- ]rank\w*)\b/i.test(e.text)) {
      if (/^(?:\d+\.?\s*)?(abstract|results?|contributions?|conclusions?)\s*$/i.test(section)) score += 7
      if (e.to.kind === 'table') score += 2
    }
    if (caveats && /limitation|discussion|future work|conclusion|caveat/i.test(section)) {
      score += 3
      if (
        /\b(?:unclear|limitation\w*|generali[sz]\w*|cannot|lack\w*|do(?:es)? not|future work|we have no|remains?)\b/i.test(
          e.text,
        )
      )
        score += 8
    }
    if (
      methods &&
      !words.length &&
      !overview &&
      technical &&
      /\b(methods?|approach(?:es)?|rules?|framework)\b/i.test(e.text)
    ) {
      score += e.to.kind === 'table' ? 7 : 3
    }
    if (provenance && e.refs.length) {
      score += Math.min(6, e.refs.length) * (origins ? 1.7 : 0.2)
      if (origins && e.to.kind === 'table') score += 9
      if (origins && /related work|prior work/i.test(section)) score += 2
    }
    if (clip && requested === e.to.kind && !explicit.size) score += score ? 10 : 1.5
    if (!score) return { score, e }
    if (!clip && size < 15) score *= 0.65
    if (technical && !explicit.size && !origins && !overview && !caveats && !count) {
      if (
        !clip &&
        words.some((w) => counts.has(w)) &&
        /\b(?:we (?:introduce|propose|define|present|develop|train|learn)|in this (?:work|paper)|formally|we assume|[Dd]efinition \d+)\b/i.test(
          e.text,
        )
      )
        score *= 1.3
      if (/methods?|approach|framework|design|definition|procedures?|methodology/i.test(section))
        score *= 1.16
      if (
        requested !== e.to.kind &&
        (/discussion|related work|conclusion|limit\w*|sensitivity|proof|appendix/i.test(section) ||
          /^Proof\b/i.test(e.text))
      )
        score *= 0.6
      if (words.length && words.every((w) => heading.has(w)) && heading.size <= words.length + 2)
        score *= 1.3
      if (e.to.page < book.sheets.length * 0.3) score *= 1.14
      if (e.to.page === 0 && !section && !clip && e.text.length < 160) score *= 0.5
    }
    return { score, e }
  })
  const hits = ranked.filter((x) => x.score > 0).sort((a, b) => b.score - a.score)
  if (purpose !== 'explanation') return hits.slice(0, limit).map(({ e }) => e)
  // A block of aligned equations often has several destinations covering
  // the same lines. Leave room for the surrounding derivation and prose.
  const seen = new Set<string>()
  const distinct: Evidence[] = []
  for (const { e } of hits) {
    const key = e.to.page + ':' + e.text.slice(0, 180)
    if (seen.has(key)) continue
    seen.add(key)
    distinct.push(e)
    if (distinct.length >= limit) break
  }
  return distinct
}
