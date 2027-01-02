import { doiId, publication, titleKey, safeTitle, distinctiveTitle } from '../desktop/publications.mjs'
import { arxivId, claim, shorten, type Place, type Sheet, type Rect, type Jump } from './core.ts'

// Only an indexed reference or a validated public paper lead for a missing
// definition can start a title search. Never forward arbitrary PDF links,
// questions, selections or restored text to web search.
type CitationMatch = { title: string; author?: string; coauthor?: string; year?: number }
const automatic = new WeakMap<Place, CitationMatch>()
export function citationMatch(t: Place) {
  const record = automatic.get(t)
  return record && record.title === t.paperTitle ? record : undefined
}
export function safeCitationTitle(t: Place): string | undefined {
  return citationMatch(t)?.title
}

// ACL proceedings often replace the original TeX destinations with opaque
// PAX IDs. Several IDs can point to the same entry (author, year and later
// mentions). Group those links by their printed destination. Only promote
// a group after the text at that location has parsed as an actual citation.
function paxEntries(places: Place[], sheets: Sheet[]) {
  const groups = new Map<string, { ref: Place; links: Jump[] }>()
  const links = sheets.flatMap((s) =>
    s.links.filter((l) => l.to?.kind === 'page' && /^PAX@.{1,500}@\d+$/.test(l.to.key || '')),
  )
  if (!links.length) return groups
  const position = (page: number, at: { x?: number; y: number }) =>
    2 * page + Number((at.x ?? 0) > 0.36) + at.y
  let begin = Infinity,
    end = Infinity,
    headingHeight = 0
  for (const [page, sheet] of sheets.entries()) {
    if (!sheet) continue
    for (const row of sheet.rows) {
      if (/^(?:\d+\.?\s+)?(?:references|bibliography):?$/i.test(row.text)) {
        begin = position(page, row)
        headingHeight = row.h
      } else if (
        position(page, row) > begin &&
        row.h >= headingHeight * 0.96 &&
        (/^(?:appendi(?:x|ces)\b|supplementary (?:material|information)\b)/i.test(row.text) ||
          /^[A-Z]\.?\s+[A-Z][^,;.?!]+$/.test(row.text))
      ) {
        end = position(page, row)
        break
      }
    }
    if (end < Infinity) break
  }
  if (begin === Infinity) return groups
  for (const link of links) {
    const to = link.to!
    if (to.x === undefined || position(to.page, to) <= begin || position(to.page, to) >= end) continue
    const row = sheets[to.page]?.rows.find(
      (r) => Math.abs(r.y - to.y) < Math.min(0.007, r.h * 0.6) && Math.abs(r.x - to.x!) < 0.018,
    )
    if (!row || !/^(\[\d+\]\s*)?\p{Lu}/u.test(row.text)) continue
    const key = 'cite.pax.' + [to.page, row.x.toFixed(3), row.y.toFixed(3)].join('.')
    let group = groups.get(key)
    if (!group) {
      const existing = places.find(
        (p) =>
          p.kind === 'citation' &&
          p.page === to.page &&
          Math.abs(p.y - row.y) < 0.007 &&
          Math.abs((p.x ?? row.x) - row.x) < 0.025,
      )
      const ref = existing || {
        kind: 'citation',
        key,
        label: 'Reference',
        page: to.page,
        x: row.x,
        y: row.y,
      }
      group = { ref, links: [] }
      groups.set(key, group)
    }
    group.links.push(link)
  }
  return groups
}

// TeX often places its destination in the hanging indent before a reference.
// Keep each column separate, including a reference that wraps to the next one.
export function identifyCitations(places: Place[], sheets: Sheet[]) {
  const pax = paxEntries(places, sheets)
  const refs = places.filter((p) => p.kind === 'citation')
  for (const { ref } of pax.values()) if (!refs.includes(ref)) refs.push(ref)
  if (!refs.length) return
  // Proceedings often put the conference name on the right in odd pages
  // and on the left in even pages. Ignore repeated lines near the top.
  const running = new Set<string>()
  const seen = new Set<string>()
  for (const page of new Set(refs.flatMap((t) => [t.page, t.page + 1]))) {
    const lines = sheets[page]?.rows.filter((r) => r.y < 0.1 && r.text.length >= 12).map((r) => r.text)
    if (!lines) continue
    for (const line of new Set(lines)) {
      if (seen.has(line)) running.add(line)
      seen.add(line)
    }
  }
  // If a printed hyphen falls at a line break, the document itself
  // may settle the spelling. Build this only for ambiguous breaks.
  let words: Set<string> | undefined
  function joinWord(_: string, left: string, hyphen: string, right: string) {
    if (!words) {
      words = new Set<string>()
      for (const page of sheets) {
        if (!page) continue
        for (const row of page.rows)
          for (const word of row.text.match(/[\p{L}\p{M}]+(?:[-‐‑][\p{L}\p{M}]+)*/gu) ?? [])
            words.add(word.toLowerCase().replace(/[‐‑]/g, '-'))
      }
    }
    const joined = left + right
    return words.has(joined.toLowerCase()) && !words.has((left + '-' + right).toLowerCase())
      ? joined
      : left + hyphen + right
  }
  const right = (p: Place) => (p.x ?? 0) > 0.36
  const columns = refs.some(right) && refs.some((r) => !right(r))
  const col = (p: Place) => (columns && right(p) ? 1 : 0)
  const stride = columns ? 2 : 1
  const order = (p: Place) => p.page * stride + col(p)
  refs.sort((a, b) => order(a) - order(b) || a.y - b.y)
  for (const [i, t] of refs.entries()) {
    const next = refs[i + 1]
    const start = order(t)
    const urls: string[] = []
    const lines: string[] = []
    // Never borrow a URL from the following bibliography entry or a remote appendix.
    const end = next ? Math.min(start + stride, order(next)) : t.y > 0.78 ? start + 1 : start
    for (let j = start; j <= end; j++) {
      // Large collaborations may span three columns before the date and
      // title. Continue that far only with strong evidence of a name list.
      if (j > start + 1 && !longAuthorList(lines.join(' '))) break
      const continuation = !next && j > start
      if (continuation && (!lines.length || /[.!?]$/.test(lines.at(-1)!))) break
      const s = sheets[Math.floor(j / stride)]
      if (!s) continue
      const lo = start === j ? t.y - 0.005 : 0.025
      const hi =
        next && order(next) === j
          ? next.y - 0.005
          : next
            ? 0.967
            : continuation
              ? 0.2
              : Math.min(t.y + 0.17, 0.967)
      const within = (r: Rect) =>
        r.y >= lo && r.y < hi && (!columns || Number(r.x + r.w * 0.5 >= 0.5) === j % 2)
      let lastY: number | undefined
      let linkBottom = hi
      const rows = s.rows
        .filter((r) => within(r) && !(r.x < 0.065 && /^\d+$/.test(r.text)))
        .sort((a, b) => a.y - b.y || a.x - b.x)
      for (const r of rows) {
        // Running headers crossing the gutter belong to neither column.
        if (r.y < 0.1 && running.has(r.text)) continue
        if (columns && r.y < 0.08 && r.x < 0.46 && r.x + r.w > 0.54) continue
        if (
          continuation &&
          lastY === undefined &&
          !/^(?:proceedings\b|journal\b|doi\b|arxiv\b|url\b|https?:|pp\.|volume\b|in\b)/i.test(r.text)
        )
          break
        if (
          !next &&
          (continuation || lastY !== undefined) &&
          (/^(?:appendi(?:x|ces)\b|supplementary (?:material|information)\b)/i.test(r.text) ||
            (r.h > rows[0].h * 1.1 && /^[A-Z]\.?\s+\p{Lu}/u.test(r.text)))
        ) {
          linkBottom = Math.min(linkBottom, r.y - 0.004)
          break
        }
        if (lastY !== undefined && r.y - lastY > 0.043) break
        if (r.y > 0.9 && /^\d+$/.test(r.text) && (r.y > 0.92 || Math.abs(0.5 - r.x - r.w / 2) < 0.03))
          continue
        lastY = r.y
        linkBottom = Math.min(hi, r.y + r.h + 0.004)
        lines.push(r.text)
      }
      if (continuation && lastY === undefined) break
      for (const l of s.links)
        if (l.url && within(l.rect) && l.rect.y < linkBottom && !urls.includes(l.url)) urls.push(l.url)
    }
    // A DOI ending in a period may be followed by another sentence. Join only
    // clear continuations, including the numeric suffix of an explicit arXiv ID.
    const text = lines
      .join('\n')
      .replace(/(\b10\.48550\/arxiv\.\d{4}\.\d{1,4})\s+(?=\d{1,4}\b)/gi, '$1')
      .replace(/(\b10\.18653\/v1\/\d{4})\s+(?=\.[a-z]+[a-z0-9.-]*\.\d+)/gi, '$1')
      .replace(/(\b10\.18653\/v1\/\d{4}\.[a-z0-9.-]+-)\s+(?=[a-z0-9.-]+\.\d+)/gi, '$1')
      .replace(/(https?:)\n(?=\/\/)/gi, '$1')
      .replace(
        /((?:\barxiv\s*[:.]\s*|https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/)\d{4}\.)\n(?=\d{4,5}(?:v[1-9]\d{0,3})?\b)/gi,
        '$1',
      )
      .replace(
        /(\b10\.\d{4,9}\/(?:[-._;()/:a-z0-9]*[-/])?)\n(?!(?:https?:|doi:|10\.\d{4,9}\/))(?=[\da-z])/gi,
        '$1',
      )
      .replace(/(\b10\.\d{4,9}\/\d{3,})\n(?=\d+-\d+\b)/g, '$1')
      // Preserve uncertain compounds, including those outside English.
      .replace(/\u00ad\n?/gu, '')
      .replace(/([\p{L}\p{M}]+)([-‐])\n([\p{Ll}\p{Lo}\p{M}]+)/gu, joinWord)
      .replace(/([-‐‑])\n(?=\p{L})/gu, '$1')
      .replace(/\n/g, ' ')
    const ambiguous = assignSources(t, urls, text)
    automatic.delete(t)
    t.paperTitle = undefined
    if (!text) continue
    const short = compactAuthors(text)
    t.detail = shorten(short, 620)
    if (ambiguous) continue
    const parsed = parseEntry(short)
    if (!parsed) continue
    const { authors, title } = parsed
    t.paperTitle = title
    const date = citationYear(short.replace(title, ''))
    if (t.label === 'Reference') t.label = citationName(authors, date) || t.label
    // A sentence can cite several papers by the same author. Use the date
    // on this entry when the nearby text belongs to a different one.
    else if (date) t.label = t.label.replace(/\([1-9]\d{3}[a-z]?\)$/, '(' + date + ')')
    if (canSearch(t, text, title)) {
      const parts = authors.split(/,\s*|\s+(?:and|&)\s+/)
      const coauthor =
        parts[0].includes(' ') && parts[1]?.includes(' ') ? firstAuthor(parts[1]) : undefined
      automatic.set(t, {
        title,
        author: firstAuthor(authors)?.replace(/[\x60´ˇ¨˝˜˘ˆ](?=\p{L})/gu, ''),
        ...(coauthor ? { coauthor } : {}),
        year: date ? Number(date.slice(0, 4)) : undefined,
      })
    }
  }
  for (const { ref, links } of pax.values()) {
    if (!ref.paperTitle || (!safeCitationTitle(ref) && !ref.publication && !ref.doi)) continue
    if (!places.includes(ref)) places.push(ref)
    for (const link of links) {
      link.to = ref
      link.excerpt = claim(link.excerpt, ref.label)
    }
  }
}

function assignSources(t: Place, urls: string[], text: string) {
  // Parse a URL as a unit. An unrelated site's path or query can itself contain
  // an identifier, which is insufficient evidence to open the cited paper.
  const prose = text.replace(/https?:\/\/\S+/gi, (match) => {
    const url = match.replace(/[.,;]+$/, '')
    if (publication(url) || doiId(url)) urls.push(url)
    return ' '
  })
  const dois = new Map<string, string>()
  const printed = prose.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi) ?? []
  for (const input of [...urls, ...printed.map((id) => id.replace(/[.,;]+$/, ''))]) {
    const id = doiId(input)
    if (id && !dois.has(id.toLowerCase())) dois.set(id.toLowerCase(), id)
  }
  for (const id of dois.values()) urls.push('https://doi.org/' + id)
  for (const [match] of prose.matchAll(/\barxiv\s*[:.]\s*\d\S*/gi)) {
    const id = arxivId(match)
    if (id) urls.push('https://arxiv.org/abs/' + id)
  }
  for (const m of prose.matchAll(/\b(?:arxiv|corr),\s*abs\/(\d{4}\.\d{4,5}(?:v[1-9]\d{0,3})?)\b/gi))
    urls.push('https://arxiv.org/abs/' + m[1])
  // A missing bibliography anchor can put more than one article in this region.
  // Repeated links to the same PDF are fine. Do not silently choose between papers.
  const papers = new Map<string, string>()
  for (const url of urls) {
    const item = publication(url)
    if (item && !papers.has(item.url)) papers.set(item.url, url)
  }
  const ambiguous = dois.size > 1 || papers.size > 1
  const source = ambiguous ? undefined : papers.values().next().value
  t.doi = ambiguous ? undefined : dois.values().next().value
  t.publication = publication(source)
  t.arxiv = t.publication?.site === 'arXiv' ? t.publication.id : undefined
  t.landing = ambiguous ? undefined : source || urls.find((url) => doiId(url)) || urls[0]
  return ambiguous
}

// Two common reference styles end the author list with a surname or with
// an initial. Don't mistake the words following a middle initial for a title.
const publicationInfo =
  /(?:[.?!]["”]?|[,;])\s+(?=(?:in (?:the )?(?:advances in|proc(?:eedings)?\b|findings\b|international conference)|arxiv\b|advances in\b|proceedings of\b|journal of\b|transactions (?:of|on)\b|https?:|doi:|isbn\b|url\b|pp\.|vol\.))/i
function citationYear(entry: string) {
  // arXiv:1910.04867, 2019b cites the paper in 2019, not in 1910.
  return entry
    .replace(/https?:\/\/\S+|\b10\.\d{4,9}\/\S+|\b\d{4}\.\d{4,5}(?:v\d+)?\b/gi, ' ')
    .replace(/\b\d+\s*[-–]\s*\d+\b/g, ' ')
    .match(/\b[1-9]\d{3}[a-z]?\b/i)?.[0]
}
const initial = /^\p{Lu}\.?$/u
function firstAuthor(authors: string) {
  const lead = authors.split(/,\s*|\s+(?:and\b|&|et al\b)\s*/i)[0].trim()
  const first = lead.split(/\s+/)
  const author = /^(?:van|de|del|von|le|al)\b| (?:group|forum|team|lab)$/i.test(lead)
    ? lead
    : first.at(-1)
  if (author && author.length <= 40 && !initial.test(author)) return author
}
function citationName(authors: string, date?: string) {
  const author = firstAuthor(authors)
  if (!author) return
  if (!/\bet al\b|,\s+and\s+|,\s+&\s+/i.test(authors)) return author
  return author + ' et al.' + (date ? ' (' + date + ')' : '')
}

function authorList(s: string) {
  // TeX may print the accent as a separate glyph before the letter.
  s = s.replace(/[`´ˇ¨˝˜˘ˆ](?=\p{L})/gu, '')
  if (!/^[\p{L}\p{M}.,&’'()\-– ]+$/u.test(s) || !/\p{Lu}[\p{L}’'-]/u.test(s)) return false
  return s
    .split(/[\s,.]+/)
    .filter(Boolean)
    .every((w) => /^(?:\p{Lu}|(?:a[ln]|and|das?|de[lnrs]?|di|du|et|van|von|&)$)/u.test(w))
}

function longAuthorList(text: string) {
  return text.length > 900 && !/[:/?!]|\d{4}/.test(text) && text.split(',').length > text.length / 36
}
function compactAuthors(text: string) {
  if (text.length < 900) return text
  const boundary = /\.\s+(?=[1-9]\d{3}[a-z]?\.\s+)/u.exec(text)
  if (!boundary || !longAuthorList(text.slice(0, boundary.index))) return text
  const first = text.split(',', 1)[0]
  return authorList(first) ? first + ' et al. ' + text.slice(boundary.index + boundary[0].length) : text
}
const referenceNumber = /^\s*(?:\[\s*\d+\s*\]|\d+\.)\s*/
function parseEntry(entry: string) {
  const text = entry
    .replace(referenceNumber, '')
    .trim()
    .slice(0, 2400)
    .replace(
      /([?!])\s+(?:In .{1,160}(?:editors?\b|\(eds?\b|conference\b)|(?:[A-Z]\w+\s+){0,4}Journal\b).*$/u,
      '$1',
    )
  if (!text || /[\p{Cc}\p{Cf}]/u.test(text)) return
  // Retain the question mark on a title, even before a lowercase venue
  // (e.g. "... methods? arXiv preprint ...").
  const venue = publicationInfo.exec(text)
  const beforeSource = (venue ? text.slice(0, venue.index + Number(/^[?!]/.test(venue[0]))) : text)
    .replace(
      /,\s+(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+)?[1-9]\d{3}[a-z]?[.]?$/i,
      '',
    )
    .replace(/\.$/, '')
  // APA puts the date before the title. IEEE frequently quotes the title.
  const quoted = /^(.{2,1000}?)[.,]\s+["“]([^"”]+?)[.,]?["”](?:[,.\s]|$)/u.exec(text)
  const dated = /^(.{2,1000}?)\s+\(?[1-9]\d{3}[a-z]?\)?[.:]?\s+(.+)$/u.exec(beforeSource)
  let authors = '',
    title = ''
  if (quoted) {
    authors = quoted[1].replace(/\s+\(?[1-9]\d{3}[a-z]?\)?$/, '')
    title = quoted[2]
  } else if (dated && authorList(dated[1])) {
    authors = dated[1]
    title = dated[2].split(/\.\s+/, 1)[0]
  } else {
    for (const m of beforeSource.matchAll(/\.\s+/g)) {
      const lead = beforeSource.slice(0, m.index)
      if (!authorList(lead)) continue
      const segment = beforeSource.slice(m.index + m[0].length).split(/\.\s+/, 1)[0]
      if (
        !distinctiveTitle(segment) ||
        (!segment.includes(' ') && !/\p{Lo}/u.test(segment)) ||
        /\s(?:\p{Lu}|et al|Jr)$/u.test(segment)
      )
        continue
      if (
        authorList(segment) &&
        (/,|\band\b|&/.test(segment) ||
          (/\b\p{Lu}$/u.test(lead) &&
            !lead.includes(',') &&
            segment !== beforeSource.slice(m.index + m[0].length)))
      )
        continue
      // A period after a given-name initial can precede the last surname,
      // then a comma before an unquoted title.
      const pair = /^([\p{Lu}][\p{L}’'-]+),\s+(\p{Lu}.+)$/u.exec(segment)
      if (pair && /\b\p{Lu}$/u.test(lead) && /\b(?:and|&)\s+[^,]*$/u.test(lead)) {
        authors = lead + '. ' + pair[1]
        title = pair[2]
      } else {
        authors = lead
        title = segment
      }
      break
    }
  }
  title = title
    .replace(/\s+\([1-9]\d{3}[a-z]?\)$/, '')
    .trim()
    .replace(/^["“]|[.,]?[”"]$/g, '')
    .replace(/\.$/, '')
  if (
    !authorList(authors) ||
    !distinctiveTitle(title) ||
    title.length > 300 ||
    !/\p{L}.*\s+.*\p{L}|\p{Lo}{4}/u.test(title) ||
    /^(?:arxiv|doi|url|https?|isbn|accessed|retrieved|available|vol\.|pp\.|in proceedings)\b/i.test(
      title,
    )
  )
    return
  return { authors, title }
}
export function titleSuggestion(entry: string) {
  return parseEntry(entry)?.title ?? ''
}

// Keep the printed entry intact for matching and lookup. Only split a preview
// around a title that the bibliography index actually identified.
export function citationPreview(t: Place) {
  const entry = t.detail ?? ''
  const title = t.paperTitle
  const source = t.arxiv ? 'arXiv:' + t.arxiv : t.doi ? 'DOI ' + t.doi : t.publication?.site
  const identifiers =
    /\b(?:(?:arxiv\s+preprint\s+)?arxiv\s*[:.]\s*\d|(?:arxiv|corr),\s*abs\/\d|(?:doi:?\s*)?10\.\d{4,9}\/|(?:url:?\s*)?https?:\/\/)/i
  if (!title) {
    const text = source && entry.split(identifiers, 1)[0].trim()
    return text ? { label: t.label, text, source } : { label: t.label, text: entry }
  }

  const year = citationYear(entry.replace(title, ''))
  const label = year && !t.label.includes(year) ? t.label + ' · ' + year : t.label
  const at = entry.indexOf(title)
  if (at < 0) return { label, title, source }

  // Keep the period on initials and abbreviations, but not the separator
  // between the byline and the title.
  const authors = entry
    .slice(0, at)
    .replace(referenceNumber, '')
    .replace(/[\s,"“]+$/, '')
    .replace(/\s+\(?[1-9]\d{3}[a-z]?\)?[.:]?$/i, '')
    .replace(/(?<!\b(?:\p{Lu}|et al|Jr|Sr))\.$/u, '')
  const venue = entry
    .slice(at + title.length)
    .split(identifiers, 1)[0]
    .replace(/^[\s.,;”"]+|[\s.,;]+$/g, '')
    .replace(/(?:^|[, .]+)\(?[1-9]\d{3}[a-z]?\)?$/i, '')
  return { label, title, authors, venue, source }
}

// Look for publication information after the title, regardless of
// the language or abbreviation used for the venue. A bare date is weak
// evidence, and a publication name in the title doesn't count.
function canSearch(t: Place, entry: string, title: string) {
  const at = entry.indexOf(title)
  const rest = entry.slice(at + title.length)
  if (!t.publication && !t.doi) {
    if (at < 0 || !citationYear(entry.replace(title, ''))) return false
    const details = rest.replace(/\b\d{3,4}[a-z]?\b/gi, '')
    if (!/\p{L}[\p{M}\p{L}]/u.test(details) && !/\d+\s*[-–]\s*\d+/.test(rest)) return false
  }
  return safeTitle(entry, title)
}

// The user saw exactly the value that may leave this device. A proposal
// alone is never permission. Only this in-memory reference is changed.
export function approveLookup(to: Place, value: string) {
  const title = value.trim()
  if (!safeTitle(to.detail || title, title)) return false
  to.paperTitle = title
  automatic.set(to, { title })
  return true
}

// Background reading is distinct from a reference in the PDF. Accept only
// a paper title, never a generated URL or the highlighted phrase as a query.
// The resolver also checks the downloaded PDF's own printed title.
export function backgroundPaper(title: string, term: string, context: string[]): Place | undefined {
  const key = titleKey(title)
  if (
    !title ||
    title.length > 220 ||
    (key.length < 12 && !/\p{Lo}{4}/u.test(key)) ||
    key === titleKey(term) ||
    !safeTitle(title, title) ||
    context.some((text) => titleKey(text).includes(key))
  )
    return
  const lead: Place = {
    kind: 'citation',
    key: 'background:' + key,
    label: 'Background · ' + shorten(title, 120),
    page: 0,
    y: 0,
    paperTitle: title,
  }
  automatic.set(lead, { title })
  return lead
}
export function localTitleMatch(t: Place, titles: Record<string, string>, parent: string) {
  const suggested = titleKey(t.paperTitle)
  if (!suggested && !t.detail) return
  const reference = ' ' + titleKey(t.detail) + ' '
  const matches = Object.entries(titles).filter(([id, title]) => {
    const key = titleKey(title)
    return (
      id !== parent &&
      (suggested
        ? distinctiveTitle(key) && key === suggested
        : key.length >= 32 && key.split(' ').length >= 6 && reference.includes(' ' + key + ' '))
    )
  })
  return matches.length === 1 ? matches[0][0] : undefined
}

// Direct publisher links can occur in the body as well as the bibliography.
export function directPaper(url: string): Place | undefined {
  const item = publication(url)
  const doi = doiId(url)
  if (!item && !doi) return
  return {
    kind: 'citation',
    page: 0,
    y: 0,
    key: 'url:' + (item?.url ?? url),
    publication: item,
    doi,
    landing: url,
    label: item ? item.site + ' · ' + shorten(item.id, 50) : 'DOI ' + doi,
  }
}
