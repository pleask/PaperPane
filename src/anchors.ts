import { named, shorten, surrounding, type Place, type Row, type Sheet } from './core.ts'

const number = String.raw`(?:[A-Z]\.?)?\d{1,3}(?:\.\d{1,3}){0,2}[a-z]?`
const tag = new RegExp(String.raw`\(\s*${number}\s*\)$`, 'i')
const value = String.raw`(?:\(\s*${number}\s*\)|${number}\b(?!\.\d))`
const equation = new RegExp(
  String.raw`\beq(?:uation)?(s?)\.?\s*(${value}(?:\s*(?:,(?:\s*and\b)?|and\b|or\b|to\b|[-–−])\s*${value})*)`,
  'gi',
)
const item = new RegExp(value, 'gi')
const label = (s: string) => s.replace(/[()\s]/g, '')

// TeX often gives the equation tag its own text run at the edge of a column.
function equations(places: Place[], sheets: Sheet[]) {
  const targets = new Map<string, Place>()
  for (const t of places) {
    if (t.kind !== 'equation') continue
    const id = t.key?.replace(/^eq(?:uation)?\./i, '') || t.label.replace(/^Equation\s+/i, '')
    targets.set(id.toLowerCase(), t)
  }
  const inferred = new Map<string, Place | null>()
  for (const [page, s] of sheets.entries()) {
    for (const r of s.rows) {
      const m = tag.exec(r.text)
      if (!m) continue
      const id = label(m[0]),
        key = id.toLowerCase()
      if (targets.has(key)) continue
      const prefix = r.text.slice(0, m.index).trim()
      const edge = r.x + r.w
      if (prefix) {
        if (!/[=≠≤≥<>≈∼≡∝∈→∑∫±+×−]/.test(prefix) || /\beq(?:uation)?s?\b/i.test(prefix)) continue
      } else if (edge < 0.68 && !(edge > 0.38 && edge < 0.51)) continue
      const to = named('equation.' + id, page, r.y)
      if (prefix) to.detail = shorten(prefix)
      inferred.set(key, inferred.has(key) ? null : to)
    }
  }
  for (const [key, t] of inferred)
    if (t) {
      places.push(t)
      targets.set(key, t)
    }
  return targets
}

// Require a caption delimiter and an unambiguous printed identifier. A
// destination like figure.caption.7 might actually point to "Figure 3".
const identifier = String.raw`(?:(?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?|[IVXLCDM]+|[A-Z])\b(?!\.\d)`
const caption = new RegExp(
  String.raw`^(Figure|Fig\.|Table|Tab\.|Appendix|Section)\s+(${identifier})(?=[:.](?:\s|$)|\s+[—–]|$)`,
  'i',
)
const mention = new RegExp(
  String.raw`\b(fig(?:ure)?s?|tab(?:le)?s?|appendix|appendices|sec(?:tion)?s?)\.?\s+\(?(${identifier})`,
  'gi',
)
const following = new RegExp(String.raw`\s*(?:,(?:\s*and\b)?|and\b|or\b|[-–−])\s*(${identifier})`, 'iy')
const keyOf = (word: string, id: string) => word.slice(0, 2).toLowerCase() + ':' + id.toUpperCase()
function captions(places: Place[], sheets: Sheet[]) {
  const targets = new Map<string, Place | null>()
  for (const to of places) {
    if (!['figure', 'table', 'section', 'appendix'].includes(to.kind)) continue
    const id = /^(?:Figure|Table) (\S+)$/i.exec(to.label)?.[1] ?? to.key?.split('.').slice(1).join('.')
    if (!id) continue
    const key = keyOf(to.kind, id)
    if (targets.get(key) !== to) targets.set(key, targets.has(key) ? null : to)
  }
  const inferred = new Map<string, Place | null>()
  for (const [page, sheet] of sheets.entries()) {
    for (const r of sheet.rows) {
      const m = caption.exec(r.text)
      if (!m) continue
      const key = keyOf(m[1], m[2])
      if (targets.has(key)) continue
      const to = named(m[1].toLowerCase().replace('.', '') + '.' + m[2], page, r.y)
      to.x = r.x
      to.detail = shorten(r.text, 164)
      inferred.set(key, inferred.has(key) ? null : to)
    }
  }
  for (const [key, to] of inferred) {
    targets.set(key, to)
    if (to) places.push(to)
  }
  return targets
}

function linkMentions(targets: Map<string, Place | null>, page: number, sheet: Sheet, row: Row) {
  for (const m of row.text.matchAll(mention)) {
    const word = m[1]
    function add(id: string, start: number, end: number) {
      let to = targets.get(keyOf(word, id))
      // A subfigure reference such as Fig. 2a can point to the whole
      // figure, but never override a separate (or ambiguous) 2a caption.
      if (to === undefined && /^fig/i.test(word) && /\d[a-z]$/i.test(id))
        to = targets.get(keyOf(word, id.slice(0, -1)))
      if (!to || (to.page === page && Math.abs(to.y - row.y) < 0.025)) return
      link(sheet, row, to, start, end)
    }
    const end = m.index + m[0].length
    add(m[2], m.index, end)
    // Only continue a plural reference. "In Figure 1, 2 participants ..."
    // does not refer to a second figure.
    if (!/s$/i.test(word)) continue
    following.lastIndex = end
    let another
    while ((another = following.exec(row.text))) {
      add(another[1], following.lastIndex - another[1].length, following.lastIndex)
    }
  }
}

const heading =
  /^(?:(?:\d+|[IVX]+)\.?\s+)?(?:references(?: cited)?|bibliography|works cited|literature cited):?$/i
const entry = /^(?:\[\s*([1-9]\d{0,2})\s*\]|([1-9]\d{0,2})\.(?=\s|$))\s*/
const publication = /\b(?:1[89]\d{2}|20\d{2})[a-z]?\b|https?:\/\/|arxiv:|10\.\d{4,9}\//i

// Only accept a sequence starting at 1 under a bibliography heading. A single
// item or an ordinary decimal list needs additional publication evidence.
function bibliography(places: Place[], sheets: Sheet[]) {
  const targets = new Map<string, Place>()
  const excluded = new Set<Row>()
  const entries: { page: number; row: Row; text: string; bracketed: boolean }[] = []
  let active = false,
    gap = 0
  for (const [page, sheet] of sheets.entries()) {
    for (const row of sheet.rows) {
      if (heading.test(row.text)) {
        active = true
        gap = 0
        continue
      }
      if (!active) continue
      if (
        (!entries.length && ++gap > 8) ||
        /^(?:appendix|appendices|supplementary (?:material|information))\b/i.test(row.text)
      ) {
        active = false
        continue
      }
      excluded.add(row)
      const m = entry.exec(row.text)
      const prev = entries.at(-1)
      if (m && Number(m[1] || m[2]) === entries.length + 1 && (!prev || !!m[1] === prev.bracketed)) {
        entries.push({ page, row, text: row.text.slice(m[0].length), bracketed: !!m[1] })
      } else if (prev && prev.text.length < 400) prev.text += ' ' + row.text
    }
  }
  const first = entries[0]
  if (
    first &&
    entries.slice(0, 2).every((e) => /\p{L}{2}/u.test(e.text)) &&
    (first.bracketed || entries.length > 1) &&
    (publication.test(first.text) ||
      (first.bracketed &&
        entries.length > 1 &&
        entries.slice(0, 2).every((e) => /\p{L}{2}.*[.,]/u.test(e.text))))
  ) {
    for (const [i, { page, row }] of entries.entries()) {
      const id = String(i + 1)
      // A real cite destination may be in the hanging indent just above the text.
      let t = places.find(
        (p) =>
          p.kind === 'citation' &&
          p.page === page &&
          Math.abs(p.y - row.y) < 0.009 &&
          (p.x === undefined || Math.abs(p.x - row.x) < 0.15),
      )
      if (!t) {
        t = {
          page,
          x: row.x,
          y: row.y,
          key: 'cite.inferred.' + id,
          label: 'Reference [' + id + ']',
          kind: 'citation',
        }
        places.push(t)
      }
      targets.set(id, t)
    }
  }
  return { targets, excluded }
}

// Merged PDF rows have no character coordinates. Approximate proportional
// type so a short citation near the end of a line stays under its hit area.
function proportional(text: string) {
  let units = 0
  for (const c of text) {
    if (" .,:;'iljt!".includes(c)) units += 0.265
    else if ('()[]rfI-'.includes(c)) units += 0.32
    else if ('acezs'.includes(c)) units += 0.46
    else if ('MmW'.includes(c)) units += 0.83
    else if (/[A-Zw]/.test(c)) units += 0.68
    else units += 0.515
  }
  return units
}
function link(sheet: Sheet, row: Row, to: Place | undefined, start: number, end: number) {
  if (!to) return
  // Common monospaced PDF fonts have a 0.6 em advance.
  const average = (row.w * sheet.width) / (row.h * sheet.height * row.text.length)
  const width = Math.abs(average - 0.6) < 0.015 ? (s: string) => s.length : proportional
  const scale = row.w / width(row.text)
  // Leave room for a bold lead-in or stretched spaces before the equation number.
  const extra =
    to.kind === 'equation' && /^\s+\p{L}/u.test(row.text.slice(end)) ? Math.min(0.014, row.h) : 0
  const x = row.x + scale * width(row.text.slice(0, start))
  // Keep adjoining [1][2] boxes apart despite floating point rounding.
  const right = Math.min(row.x + row.w, row.x + scale * width(row.text.slice(0, end)) + extra)
  const rect = {
    x,
    y: row.y,
    w: right - x - Number.EPSILON,
    h: row.h,
  }
  if (
    sheet.links.some(
      ({ rect: r, to: target, guessed }) =>
        (r.x < rect.x + rect.w && rect.x < r.x + r.w && r.y < rect.y + rect.h && rect.y < r.y + r.h) ||
        (!guessed &&
          target === to &&
          Math.abs(r.y - rect.y) < 0.009 &&
          r.x < rect.x + rect.w + 0.02 &&
          r.x + r.w > rect.x - 0.02),
    )
  )
    return
  sheet.links.push({ rect, to, excerpt: surrounding(sheet.rows, rect), guessed: true })
}

const citation =
  /(?<![\p{L}\p{N}_])\[\s*[1-9]\d{0,2}(?:\s*[,;–−-]\s*[1-9]\d{0,2})*\s*\](?![\p{L}\p{N}_])/gu
export function recoverAnchors(places: Place[], sheets: Sheet[]): void {
  const eqs = equations(places, sheets)
  const refs = bibliography(places, sheets)
  const labels = captions(places, sheets)
  for (const [page, s] of sheets.entries()) {
    // Some PDF generators encode an internal link with the raw destination
    // array. Reuse a unique matching place so it gets the same metadata.
    for (const l of s.links) {
      const p = l.to
      if (!p || p.key || p.kind !== 'page' || !p.y) continue
      const matches = places.filter(
        (t) =>
          p.page === t.page &&
          Math.abs(p.y - t.y) < 0.001 &&
          (p.x === undefined || t.x === undefined || Math.abs(p.x - t.x) < 0.001),
      )
      if (
        matches.length === 1 &&
        ['equation', 'citation', 'figure', 'table', 'section', 'appendix'].includes(matches[0].kind)
      )
        l.to = matches[0]
    }
    for (const r of s.rows) {
      if (labels.size && !refs.excluded.has(r)) linkMentions(labels, page, s, r)
      for (const m of r.text.matchAll(equation)) {
        const offset = m.index + m[0].length - m[2].length
        for (const v of m[2].matchAll(item)) {
          if (v.index && !m[1] && !v[0].startsWith('(')) break
          const to = eqs.get(label(v[0]).toLowerCase())
          link(s, r, to, v.index ? offset + v.index : m.index, offset + v.index + v[0].length)
        }
      }
      if (!refs.targets.size || refs.excluded.has(r)) continue
      for (const m of r.text.matchAll(citation)) {
        const ids = [...m[0].matchAll(/\d+/g)]
        for (const v of ids) {
          const start = m.index + v.index
          link(
            s,
            r,
            refs.targets.get(v[0]),
            ids.length === 1 ? m.index : start,
            ids.length === 1 ? m.index + m[0].length : start + v[0].length,
          )
        }
      }
    }
  }
}
