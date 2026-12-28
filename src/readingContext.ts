import { loc, normal, shorten, terms, type Place } from './core.ts'
import { firstPageHeading } from './identity.ts'
import { cardEvidence } from './cardEvidence.ts'
import { evidenceFor, type Evidence } from './evidence.ts'
import { isQuestion, type Card } from './stack.ts'
import type { Paper } from './paper.ts'
import type {
  EvidenceItem,
  OpenDocument,
  ReadingContext,
  ResearchText,
  SidebarItem,
} from './researchTypes.ts'

export type Entry = { item: EvidenceItem; data: ResearchText }
export type LocalExcerpt = Evidence & { bookId: string; web?: string }
export type Group = { detail: Omit<SidebarItem, 'evidence'>; items: LocalExcerpt[] }

export function paperTitle(book: Paper) {
  const fallback = book.name.replace(/\.pdf$/i, '')
  return shorten(
    book.title === fallback
      ? firstPageHeading(book.sheets[0]?.rows ?? []) || 'Untitled paper'
      : book.title,
    285,
  )
}

function termsIn(question: string) {
  const words = new Set(terms(question))
  return (text: string) => new Set(terms(text).filter((t) => words.has(t))).size
}

// Cards are ordered as the reader sees them. A large stack keeps its most
// recent items and the older items whose contents best match the question.
export function activeCards(cards: Card[], question: string) {
  const eligible = cards.filter((c) => !c.lookup && (!c.study || c.study.status === 'complete'))
  if (eligible.length <= 48) return eligible
  const score = termsIn(question)
  // Both streams arrive newest first. Avoid losing all recent questions
  // when a reader has collected many figures or PDFs.
  const keep = new Set([
    ...eligible.filter(isQuestion).slice(0, 8),
    ...eligible.filter((c) => !isQuestion(c)).slice(0, 8),
  ])
  const older = eligible
    .filter((c) => !keep.has(c))
    .map((c) => ({
      c,
      n: score(
        [
          c.to.label,
          c.to.detail,
          c.excerpt,
          c.study?.question,
          c.study?.selected,
          c.study?.summary,
          ...(c.study?.findings.map((f) => f.heading + ' ' + f.answer) ?? []),
        ].join(' '),
      ),
    }))
  for (const { c } of older.sort((a, b) => b.n - a.n).slice(0, 48 - keep.size)) keep.add(c)
  return eligible.filter((c) => keep.has(c))
}

export function topicQuery(question: string, cards: Card[]) {
  // Local retrieval still needs a subject when the reader asks e.g.
  // "Which of those works best?" with citation lookups disabled.
  const latest = (
    cards.find((c) => isQuestion(c) && c.study?.findings.length) ??
    cards.find((c) => c.study?.findings.length)
  )?.study
  if (!latest) return question
  const hints = [
    latest.question,
    ...latest.findings.map((f) => f.heading),
    latest.summary,
    latest.findings[0]?.answer,
  ]
    .filter(Boolean)
    .join(' ')
  return normal(question + ' ' + shorten(hints, 650))
}

export function readCards(
  main: Paper,
  books: Map<string, Paper>,
  cards: Card[],
  question: string,
  focus?: Paper,
) {
  const sources = new Map<string, OpenDocument>()
  const searchable = new Set<Paper>([main])
  const include = (bookId: string, title?: string, name?: string, full = false, web = false) => {
    if (bookId === main.id) return
    const p = books.get(bookId)
    const prev = sources.get(bookId)
    const fullText = !!p && (full || !!prev?.searchable)
    if (p && fullText) searchable.add(p)
    const id = prev?.id ?? 'd' + (sources.size + 1)
    const display = shorten(title || prev?.title || (p && paperTitle(p)) || 'Saved excerpt', 285)
    sources.set(bookId, {
      id,
      name: shorten(name || prev?.name || display, 170),
      title: display,
      searchable: fullText,
      ...(web ? { web: true } : {}),
    })
  }
  if (focus) include(focus.id, undefined, undefined, true)
  // Only full-paper cards and the explicit selection grant full-text search.
  // A paper kept in the cache after its card was closed is never a search root.
  for (const card of cards) {
    if (card.study) continue
    const p = books.get(card.id)
    if (!p || p.stopped) continue
    const ref = card.citation?.ref
    const name = ref && ref.label !== 'Reference' ? ref.label : paperTitle(p)
    include(
      card.id,
      ref?.paperTitle,
      shorten(name, 130) + (p.localCopy ? ' · local copy' : ''),
      card.to.kind === 'page',
    )
  }
  const relevance = termsIn(question)
  const turns = cards.filter((c) => !!c.study)
  const recent = turns.find(isQuestion) ?? turns[0]
  // Give every retained turn a short snippet even in a long discussion.
  // Spend the rest of the history budget on the most recent answer.
  const reserve = Math.min(2500, Math.floor(14000 / Math.max(turns.length - 1, 1)))
  let remaining = 20000
  const groups: Group[] = []
  for (const card of cards) {
    const paper = books.get(card.id)
    const study = card.study
    if (study) {
      // Keep the original source objects. The model's earlier prose is a
      // conversation turn, never passed off as a quotable PDF excerpt.
      const original = study.evidence
        .map((e) => ({ ...e, score: relevance(e.text + ' ' + e.source + ' ' + e.to.label) }))
        .sort((a, b) => b.score - a.score)
      const items: LocalExcerpt[] = []
      if (study.selected && study.anchor) {
        const bookId = study.anchorBookId ?? study.mainId
        if (!sources.has(bookId)) include(bookId)
        items.push({ bookId, to: study.anchor, text: study.selected, refs: [] })
      }
      for (const e of original) {
        if (!e.text.trim()) continue
        if (!sources.has(e.bookId))
          include(e.bookId, e.title, e.source === 'This paper' ? undefined : e.source, false, !!e.web)
        items.push({
          bookId: e.bookId,
          to: e.to,
          text: e.text,
          section: e.section,
          refs: [],
          ...(e.web ? { web: e.web } : {}),
        })
      }
      const latest = card === recent
      const budget = Math.min(remaining, latest ? 6000 : reserve)
      const answer = [
        study.summary,
        ...study.findings.map((f) => [f.heading, f.answer].filter(Boolean).join(' — ')),
        study.limitation,
      ]
        .filter(Boolean)
        .join('\n')
      const compact = budget ? shorten(answer, budget) : ''
      remaining -= compact.length
      groups.push({
        detail: {
          kind: study.explain ? 'explanation' : 'answer',
          label: 'Previous answer',
          question: shorten(study.question, latest ? 1400 : 420),
          answer: compact,
        },
        items,
      })
      continue
    }
    if (!paper || paper.stopped) continue
    const full = card.to.kind === 'page'
    const title = full ? paperTitle(paper) : [card.to.label, card.to.detail].filter(Boolean).join(' · ')
    const hits = cardEvidence(paper, card, question, full ? 2 : 5)
    groups.push({
      detail: { kind: full ? 'paper' : card.to.kind, label: shorten(title, 210) },
      items: hits.map((hit) => ({ ...hit, bookId: paper.id })),
    })
  }
  const source = (bookId: string) => (bookId === main.id ? 'main' : sources.get(bookId)?.id)
  function search(query: string, limit: number) {
    return [...searchable]
      .filter((p) => p !== main)
      .map((p) => {
        const hits = evidenceFor(p, query, limit)
        const fallback = hits.length ? hits : evidenceFor(p, 'What is this paper about?', 2)
        return fallback.map((hit) => ({ ...hit, bookId: p.id }))
      })
  }
  return { sources, searchable, source, groups, search, include }
}

// ID space is per question. Reuse a single entry when a saved answer and a
// pinned card point at the same piece of evidence in the same document.
export function excerptKey(id: string, to: Place, text: string) {
  return JSON.stringify([
    id,
    to.kind,
    loc(to),
    to.page,
    to.x,
    to.regions,
    to.kind === 'passage' ? text.slice(0, 300) : '',
  ])
}

export function chooseEvidence(groups: Entry[][], maxChars = 93000, maxRows = 98): Entry[] {
  const seen = new Set<string>(),
    kept: Entry[] = []
  const first = new Set(groups.flatMap((g) => (g[0]?.data.text.trim() ? [g[0].data.id] : [])))
  let remaining = maxChars
  for (let rank = 0; rank < Math.max(0, ...groups.map((g) => g.length)) && remaining > 0; rank++) {
    for (const group of groups) {
      const e = group[rank]
      if (!e || seen.has(e.data.id) || !e.data.text.trim()) continue
      if (kept.length >= maxRows) return kept
      // Preserve at least one extract per card when many long answers
      // share the budget. Keep the full original for opening in the reader.
      const left = rank === 0 ? Math.min(maxRows - kept.length, first.size) : 1
      const budget = Math.floor(remaining / Math.max(left, 1))
      if (rank > 0 && e.data.text.length > budget) continue
      const text = e.data.text.slice(0, budget).trimEnd()
      if (!text) continue
      kept.push(text === e.data.text ? e : { ...e, data: { ...e.data, text } })
      seen.add(e.data.id)
      first.delete(e.data.id)
      remaining -= text.length
    }
  }
  return kept
}

export function readingContext(
  rows: Entry[],
  sources: Map<string, OpenDocument>,
  groups: Group[],
  entries: Entry[][],
  selectedFrom?: string,
): ReadingContext {
  const allowed = new Set(rows.map((r) => r.data.id))
  const docsUsed = new Set(rows.map((r) => r.data.source))
  if (selectedFrom) docsUsed.add(selectedFrom)
  const documents = [...sources.values()].filter((d) => d.searchable || docsUsed.has(d.id))
  const sidebar = groups.map(({ detail }, i) => ({
    ...detail,
    evidence: [...new Set(entries[i].map((e) => e.data.id).filter((id) => allowed.has(id)))],
  }))
  return { selectedFrom, documents, sidebar }
}
