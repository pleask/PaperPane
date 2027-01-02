import { loc, normal, shorten, type Place } from './core.ts'
import { columnAt, sectionAt } from './sections.ts'
import type { Paper } from './paper.ts'
import { native, explain } from './platform.ts'
import { currentModel, modelReady } from './model.ts'
import { backgroundPaper, safeCitationTitle } from './references.ts'
import { titleKey } from '../desktop/publications.mjs'
import { resolveCitation, type CitationOptions } from './resolveCitation.ts'
import {
  evidenceFor,
  sampleEvidence,
  labels,
  refsFor,
  webSelectionEvidence,
  type Evidence,
} from './evidence.ts'
import { visualEvidence } from './visualEvidence.ts'
import { regionItem } from './cardEvidence.ts'
import type {
  Answer,
  AnswerInput,
  AuthorLookup,
  WebSource,
  EvidenceItem,
  Plan,
  PlanSource,
  Research,
  ResearchSource,
  TargetQuery,
} from './researchTypes.ts'

import type { Card } from './stack.ts'
import {
  readCards,
  activeCards,
  chooseEvidence,
  excerptKey,
  paperTitle,
  readingContext,
  topicQuery,
  type Entry,
  type LocalExcerpt,
} from './readingContext.ts'

type Context = Pick<CitationOptions, 'books' | 'obtain' | 'indexed' | 'modelId'> & {
  signal: AbortSignal
  sidebar?: Card[]
  reviewPublic?: (kind: 'name' | 'title' | 'term', suggestion: string) => Promise<string>
  report: (study: Research) => void
}
const isVisual = (t: Place) => ['table', 'figure', 'equation', 'region', 'footnote'].includes(t.kind)
const heading = (t?: Place) => (t ? shorten([t.label, t.detail].filter(Boolean).join(' · '), 175) : '')
const refLabel = (t: Place) =>
  shorten(t.label === 'Reference' ? t.paperTitle || 'Cited paper' : t.label, 140)
const sourceName = (t: Place, p?: Paper) => {
  if (!p?.localCopy) return refLabel(t)
  const anonymous = p.sheets[0].rows.some(
    (r) => r.y < 0.45 && /\banonymous (?:author|submission)/i.test(r.text),
  )
  return refLabel(t) + (anonymous ? ' · anonymous local copy' : ' · local copy')
}
const extractKey = (e: Evidence) => loc(e.to) + '|' + e.text.slice(0, 80)

// A citation identifier such as "cite.smith" is only unique within its PDF.
const refKey = (bookId: string, ref: Place) => bookId + '/' + loc(ref)
type Citation = { owner: Paper; ref: Place }
function catalogue(library: ReturnType<typeof readCards>, seed: LocalExcerpt[], question: string) {
  const mentions = new Map<string, string>()
  const relevant = new Set(seed.flatMap((e) => e.refs.map((r) => refKey(e.bookId, r))))
  const refs: (Citation & { key: string; priority: number })[] = []
  for (const owner of library.searchable) {
    for (const sheet of owner.sheets)
      for (const { to, excerpt } of sheet.links) {
        if (to?.kind !== 'citation' || !excerpt) continue
        const key = refKey(owner.id, to)
        if (!mentions.has(key)) mentions.set(key, shorten(excerpt, 250))
      }
    for (const ref of owner.places) {
      if (ref.kind !== 'citation') continue
      const key = refKey(owner.id, ref)
      const named =
        ref.label.length > 5 && question.toLowerCase().includes(ref.label.split(' ')[0].toLowerCase())
      refs.push({
        owner,
        ref,
        key,
        priority:
          Number(relevant.has(key)) * 4 +
          Number(named) * 2 +
          Number(library.source(owner.id) === 'main'),
      })
    }
  }
  const originals = new Map<string, Citation>(),
    ids = new Map<string, string>()
  const references: PlanSource[] = []
  for (const { owner, ref, key } of refs.sort((a, b) => b.priority - a.priority)) {
    if (ids.has(key)) continue
    const id = 'r' + (references.length + 1)
    ids.set(key, id)
    originals.set(id, { ref, owner })
    references.push({
      id,
      from: library.source(owner.id),
      name: refLabel(ref),
      title: safeCitationTitle(ref) || '',
      context: relevant.has(key) ? '' : mentions.get(key) || '',
    })
    if (references.length === 100) break
  }
  return { originals, ids, references }
}

// A few nearby printed lines disambiguate a number or a short symbol even
// when the same string occurs hundreds of times elsewhere in the paper.
function anchorEvidence(book: Paper, study: Research): Evidence | undefined {
  const at = study.anchor,
    box = at?.boxes?.[0]
  if (at?.kind === 'region') return regionItem(book, at, study.question)
  if (!at || !box) return
  const sheet = book.sheets[at.page]
  if (!sheet) return
  if (book.web) return webSelectionEvidence(book, at)
  const center = box.x + box.w / 2,
    lo = Math.max(0, box.y - 0.078),
    hi = Math.min(1, (at.boxes?.at(-1)?.y ?? box.y) + 0.085)
  const column = columnAt(book, { page: at.page, x: center, y: box.y + box.h / 2 })
  // A deliberate cross-column range can run from near the bottom of the
  // left column to the top of the right one. Keep all selected lines even
  // if the last line is above the first. Limit extra context to one column.
  const rows = sheet.rows.filter(
    (r) =>
      (r.y + r.h > lo && r.y < hi && (!column?.rows.length || column.rows.includes(r))) ||
      at.boxes?.some((b) => b.x < r.x + r.w && r.x < b.x + b.w && b.y < r.y + r.h && r.y < b.y + b.h),
  )
  if (!rows.length) return
  const text = rows
    .map((r) => r.text)
    .join(' ')
    .slice(0, 3000)
  const to = {
    ...at,
    label: 'Selection · p. ' + (at.page + 1),
    boxes: rows.map(({ x, y, w, h }) => ({ x, y, w, h })),
    x: center,
    y: box.y,
  }
  const refs = refsFor(sheet, rows)
  return { text, to, section: sectionAt(book, { page: at.page, x: center, y: box.y }), refs }
}

function uniqueEvidence(candidates: Evidence[], limit: number) {
  const seen = new Set<string>()
  return candidates
    .filter((e) => {
      const key = extractKey(e)
      if (!e.text.trim() || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, limit)
}
function findMain(book: Paper, study: Research) {
  const anchor = anchorEvidence(book, study)
  // An image-only strip has no terms to search for. A generic explanation
  // question would otherwise retrieve unrelated text or a nearby table.
  if (study.anchor?.kind === 'region' && study.explain && !study.selected) return anchor ? [anchor] : []
  const q = study.explain
    ? study.selected || study.question
    : study.question + ' ' + (study.selected || '')
  const primary = evidenceFor(book, q, study.explain ? 7 : 12)
  if (anchor?.to.kind === 'region') return uniqueEvidence([anchor, ...primary], study.explain ? 7 : 12)
  if (anchor && study.anchor) {
    const nearby = evidenceFor(book, 'page ' + (study.anchor.page + 1) + ' ' + q, 12)
      .filter((e) => e.to.page === study.anchor?.page && isVisual(e.to))
      .sort((a, b) => Math.abs(a.to.y - anchor.to.y) - Math.abs(b.to.y - anchor.to.y))
    return uniqueEvidence([anchor, ...nearby.slice(0, 2), ...primary], study.explain ? 7 : 12)
  }
  return primary
}
async function withToken<T>(
  signal: AbortSignal,
  operation: (token: string) => Promise<T>,
  kind: 'research' | 'lookup' = 'research',
) {
  signal.throwIfAborted()
  const token = crypto.randomUUID()
  const stop = () => {
    if (kind === 'lookup') void native?.cancelLookup(token).catch(() => {})
    else void native?.cancelResearch(token).catch(() => {})
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const output = await operation(token)
    signal.throwIfAborted()
    return output
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
// A term can occur in captions throughout a paper. Keep those text matches
// but avoid sending a distant figure merely because its caption uses the term.
function explanationImages(rows: Entry[], study: Research, cited: boolean) {
  const selected = normal(study.selected ?? '')
  const named = new Set(labels(selected).filter((s) => /^(fi|eq|ta)/.test(s)))
  if (named.size) {
    const matches = ({ item }: Entry) => labels(item.to.label).some((s) => named.has(s))
    return [...rows].sort((a, b) => Number(matches(b)) - Number(matches(a)))
  }
  // Numbers, formulae, single symbols, graphics and explicit citations
  // can need an image even when the relevant object is on another page.
  const words = /\p{L}{2}/u.test(selected) && /^[\p{L}\p{M}\s.'’,()–-]+$/u.test(selected)
  if (
    !study.anchor ||
    cited ||
    !words ||
    /\b(fig(?:ure)?s?|tables?|charts?|plots?|diagrams?|eq(?:uation)?s?|et al)\b/i.test(selected)
  )
    return rows
  return rows.filter(({ item }) => item.bookId === study.mainId && item.to.page === study.anchor?.page)
}

async function imagesFor(rows: Entry[], ctx: Context, max: number) {
  const visuals: AnswerInput['visuals'] = []
  for (const { item } of rows) {
    const p = ctx.books.get(item.bookId)
    if (!p || !isVisual(item.to)) continue
    const data = await visualEvidence(p, item.to, ctx.signal).catch(() => undefined)
    ctx.signal.throwIfAborted()
    if (data) visuals.push({ id: item.id, data })
    if (visuals.length >= max) break
  }
  return visuals
}

// Any selection can need a cited source. Only short, named concepts
// can prompt a search for a paper outside the current bibliography.
// Author classification is part of the private reader's existing turn.
// Only apply a size/shape bound here, independent of script and case.
function possibleName(term: string) {
  const value = term.replace(/[\d,;.*†‡`¶⁎∗#✉\s]+$/u, '')
  return (
    term.length <= 120 &&
    value.split(/\s+/).length <= 12 &&
    /\p{L}/u.test(value) &&
    /^[\p{L}\p{M} .,'’‘ʼ·‐‑–-]+$/u.test(value) &&
    !labels(term).length
  )
}

function matchesSelection(name: string, term: string, passage: string) {
  const key = (value: string) => {
    const letters = value
      .normalize('NFKD')
      .replace(/[\p{M}'’‘ʼ]/gu, '')
      .toLowerCase()
    return ' ' + (letters.match(/\p{L}+/gu) ?? []).join(' ') + ' '
  }
  const full = key(name)
  const selected = key(term)
  // A selected surname can expand to the full name printed beside it.
  return full === selected || (full.includes(selected) && key(passage).includes(full))
}

function missingDefinition(answer: Answer, allowPartial = false) {
  return (
    !answer.findings.some((f) => f.answer.trim()) ||
    (!allowPartial && (answer.needsSource ?? !!answer.limitation.trim()))
  )
}
export async function investigate(book: Paper, base: Research, ctx: Context) {
  const bridge = native
  if (!bridge) throw Error('Use the desktop app to ask about a paper.')
  const { signal, report } = ctx
  let declined = false
  async function reviewPublic(kind: 'name' | 'title' | 'term', suggestion: string) {
    signal.throwIfAborted()
    if (!base.web || !ctx.reviewPublic || declined) return ''
    publish({ progress: 'Review the public search', preview: undefined })
    const value = (await ctx.reviewPublic(kind, suggestion)).trim()
    signal.throwIfAborted()
    if (!value) declined = true
    return value
  }
  await modelReady
  signal.throwIfAborted()
  const modelId = ctx.modelId ?? currentModel()
  const localOnly = base.web === false
  let study = base
  const publish = (patch: Partial<Research>) => {
    signal.throwIfAborted()
    study = { ...study, ...patch }
    report(study)
  }
  const { selected, question } = base
  const cards = base.explain ? [] : activeCards(ctx.sidebar ?? [], question)
  const focus = base.anchorBookId ? ctx.books.get(base.anchorBookId) : book
  const visible = new Set([
    book,
    ...cards.filter((c) => !c.study).map((c) => ctx.books.get(c.id)),
    focus,
  ])
  await Promise.all([...visible].map((p) => (p && !p.stopped ? ctx.indexed(p) : undefined)))
  signal.throwIfAborted()
  const library = readCards(book, ctx.books, cards, question, focus)
  const scoped = (p: Paper, items: Evidence[]): LocalExcerpt[] =>
    items.map((e) => ({ ...e, bookId: p.id }))
  const main = scoped(book, findMain(book, focus === book ? base : { ...base, anchor: undefined }))
  const onSide = focus && focus !== book ? scoped(focus, findMain(focus, base)) : []
  const expanded = topicQuery(question, cards)
  const clue = expanded === question ? '' : expanded
  if (clue) main.push(...scoped(book, evidenceFor(book, clue, 4)))
  if (!main.length && !base.explain) main.push(...scoped(book, sampleEvidence(book, 4)))
  const extra = library.search(question + ' ' + (selected || ''), 5)
  if (clue) for (const [i, hits] of library.search(clue, 3).entries()) extra[i].push(...hits)
  const rawGroups = library.groups.map((g) => g.items)
  const seed = [...main, ...onSide, ...rawGroups.flat(), ...extra.flat()]
  const { originals, ids, references } = catalogue(library, seed, expanded)
  const request = { title: paperTitle(book), selected, question }
  const seen = new Map<string, Entry>()
  function entry(e: LocalExcerpt, refId?: string): Entry {
    const { bookId, to, text, section, refs } = e
    const key = excerptKey(bookId, to, text)
    const prev = seen.get(key)
    if (prev) return prev
    const id = 'e' + (seen.size + 1)
    const ref = refId ? originals.get(refId)?.ref : undefined
    const doc = library.sources.get(bookId)
    const paper = ctx.books.get(bookId)
    const item: EvidenceItem = {
      id,
      bookId,
      ...(e.web ? { web: e.web } : {}),
      to,
      text,
      section,
      source: ref ? sourceName(ref, paper) : doc?.name || (paper?.web ? 'This webpage' : 'This paper'),
      title: ref?.paperTitle || doc?.title || paperTitle(paper ?? book),
    }
    const linked = [
      ...new Set(refs.map((r) => ids.get(refKey(bookId, r))).filter((v): v is string => !!v)),
    ].slice(0, 40)
    const source = refId ?? library.source(bookId)
    if (!source) throw Error('The source of this excerpt is unavailable.')
    const data = {
      id,
      source,
      page: e.web ? 0 : to.page + 1,
      label: shorten(
        to === base.anchor && to.kind === 'region' ? 'Selected area · ' + to.label : to.label,
        225,
      ),
      section: heading(section),
      text: text.slice(0, 3500),
      refs: linked,
    }
    const value = { item, data }
    seen.set(key, value)
    return value
  }
  const entries = (rows: LocalExcerpt[]) => rows.map((e) => entry(e))
  const home = entries(main)
  const anchor = entries(onSide)
  const sides = rawGroups.map(entries)
  const open = extra.map(entries)
  const frame = (rows: Entry[]) =>
    readingContext(
      rows,
      library.sources,
      library.groups,
      sides,
      selected && focus ? library.source(focus.id) : undefined,
    )
  const baseGroups = [anchor, home, ...sides, ...open]
  const local = chooseEvidence(baseGroups, 52000, 60)
  const targets: TargetQuery[] = []
  const warnings: string[] = []
  if ((ctx.sidebar?.length ?? 0) > cards.length && !base.explain)
    warnings.push('This sidebar is large. I prioritised the newest and most relevant items.')
  if (base.anchorBookId && !focus) warnings.push('The PDF containing the selection is no longer open.')
  if (base.follow && references.length && !base.explain) {
    publish({
      progress: 'Checking the paper and its references…',
      evidence: local.slice(0, 3).map((e) => e.item),
    })
    try {
      const plan = await withToken(signal, (token) =>
        bridge.planResearch(
          {
            ...request,
            ...frame(local),
            references,
            outline: book.outline.map(heading).slice(0, 75),
            evidence: local.map((e) => e.data),
          },
          token,
          modelId,
        ),
      )
      if (plan.query) {
        home.push(...entries(scoped(book, evidenceFor(book, plan.query, 6))))
        for (const [index, more] of library.search(plan.query, 5).entries())
          open[index].push(...entries(more))
      }
      targets.push(...plan.targets.filter((t) => originals.has(t.id)))
    } catch (error) {
      signal.throwIfAborted()
      if (/sign in|install|login|authentication|API key/i.test(explain(error))) throw error
      warnings.push('The reference search was unavailable. I used the material already open.')
    }
  } else if (base.follow && base.explain && base.anchor) {
    // A highlighted citation is an explicit choice. For a term, try the
    // current paper first so an ordinary definition still costs one turn.
    const rects = base.anchor.boxes ?? []
    for (const link of book.sheets[base.anchor.page].links) {
      const target = link.to
      if (
        target?.kind !== 'citation' ||
        !rects.some(
          (r) =>
            r.x < link.rect.x + link.rect.w &&
            r.x + r.w > link.rect.x &&
            r.y < link.rect.y + link.rect.h &&
            r.y + r.h > link.rect.y,
        )
      )
        continue
      const id = ids.get(refKey(book.id, target))
      if (id)
        targets.push({ id, topic: selected || question, query: link.excerpt || selected || question })
      break
    }
  }
  const records: ResearchSource[] = []
  const groups = new Map<string, Entry[]>()
  const sourceEntries = (paper: Paper, t: TargetQuery) => {
    const candidates = base.explain
      ? evidenceFor(paper, normal(t.query), 8, 'explanation')
      : evidenceFor(paper, normal(t.query), targets.length > 8 ? 4 : 6)
    return scoped(paper, candidates).map((e) => entry(e, t.id))
  }
  const progress = () => {
    const n = records.filter((r) => r.status === 'ready' || r.status === 'unavailable').length
    const searching = records.find((r) => r.status === 'searching')
    const partial = targets.flatMap(({ id }) => groups.get(id)?.slice(0, 1) ?? [])
    publish({
      progress:
        base.explain && searching
          ? 'Checking ' + refLabel(searching.ref) + '…'
          : 'Checking cited papers · ' + n + ' of ' + targets.length,
      sources: records.slice(),
      evidence: [...partial, ...home.slice(0, 2)].map((e) => e.item),
    })
  }
  async function retrieve() {
    let next = records.length
    if (next >= targets.length) return
    for (const t of targets.slice(next)) {
      const { owner, ref } = originals.get(t.id)!
      records.push({ from: owner.id, ref, status: 'queued', topic: t.topic })
    }
    const worker = async () => {
      while (next < targets.length) {
        signal.throwIfAborted()
        const index = next++,
          t = targets[index]
        const { ref } = records[index]
        records[index] = { ...records[index], status: 'searching' }
        progress()
        try {
          const sourceSignal = AbortSignal.any([
            signal,
            AbortSignal.timeout(base.explain ? 55000 : 34000),
          ])
          const paper = await resolveCitation(
            { book: originals.get(t.id)!.owner, to: ref },
            {
              books: ctx.books,
              indexed: ctx.indexed,
              obtain: ctx.obtain,
              signal: sourceSignal,
              localOnly,
              modelId,
              onStatus: base.explain
                ? ({ message }) => publish({ progress: refLabel(ref) + ' · ' + message })
                : undefined,
            },
          )
          if (base.explain) publish({ progress: 'Searching ' + refLabel(ref) + ' for an explanation…' })
          await ctx.indexed(paper)
          signal.throwIfAborted()
          const candidates = sourceEntries(paper, t)
          if (!candidates.length && !base.explain)
            throw Error('Couldn’t find a relevant passage in this PDF.')
          groups.set(t.id, candidates)
          records[index] = { ...records[index], status: 'ready', bookId: paper.id }
        } catch (e) {
          signal.throwIfAborted()
          records[index] = { ...records[index], status: 'unavailable', error: shorten(explain(e), 230) }
        }
        progress()
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker))
  }
  // Share the excerpt budget across the main paper, cited sources and
  // sidebar items so one long answer cannot displace the main document.
  const webHits: Entry[] = []
  const searchWeb = async (operation: (token: string) => Promise<WebSource[]>) => {
    const hits = await withToken(
      signal,
      async (token) => {
        let active = true
        const off = bridge.onLookupProgress?.((event) => {
          if (active && event.token === token && !signal.aborted) publish({ progress: event.message })
        })
        const close = () => {
          if (!active) return
          active = false
          off?.()
        }
        signal.addEventListener('abort', close, { once: true })
        try {
          return await operation(token)
        } finally {
          signal.removeEventListener('abort', close)
          close()
        }
      },
      'lookup',
    )
    // A second lookup may return a different excerpt or fragment link
    // on a page we have already checked. Keep its original source ID.
    const pages = new Set(webHits.map(({ item }) => item.bookId))
    const snippets = new Set(webHits.map(({ item }) => item.text))
    const added: Entry[] = []
    for (const hit of hits) {
      const name = 'Web · ' + hit.host
      const bookId = 'web:' + hit.url.split('#')[0]
      if (!hit.text.trim() || pages.has(bookId) || snippets.has(hit.text)) continue
      pages.add(bookId)
      snippets.add(hit.text)
      library.include(bookId, hit.title, name, false, true)
      added.push(
        entry({
          bookId,
          web: hit.url,
          text: hit.text,
          refs: [],
          to: { kind: 'passage', page: 0, y: 0, label: name },
        }),
      )
    }
    webHits.unshift(...added)
    return added.length
  }
  const collect = () =>
    chooseEvidence([
      anchor,
      home.slice(0, 1),
      localHits,
      home,
      ...targets.map((t) => groups.get(t.id) ?? []),
      webHits,
      ...sides,
      ...open,
    ])
  const attempted = new Set<string>()
  const localHits: Entry[] = []
  let lastImageId: string | undefined
  const answerFrom = async (
    rows: Entry[],
    illustration?: Entry,
    mode: Pick<AnswerInput, 'allowAuthor' | 'author'> = {},
  ): Promise<Answer> => {
    if (!rows.length)
      return {
        summary: '',
        findings: [],
        limitation:
          'No relevant passages were found. Try a more specific term or select the passage on the page.',
      }
    publish({
      progress: mode.author
        ? 'Checking the author against the paper…'
        : illustration
          ? 'Reading ' + illustration.data.label + ' on page ' + illustration.data.page + '…'
          : webHits.length
            ? 'Checking the explanation against the sources…'
            : base.explain
              ? groups.size
                ? 'Reading the source…'
                : 'Reading the surrounding text…'
              : 'Writing an answer with sources…',
      evidence: rows.slice(0, Math.max(3, targets.length + 1)).map((e) => e.item),
    })
    // A margin selection is explicit, even if it contains no selectable
    // text, comes from another PDF or mentions a figure somewhere else.
    const region =
      base.anchor?.kind === 'region'
        ? rows.find(({ item }) => item.bookId === focus?.id && item.to === base.anchor)
        : undefined
    const pinned = library.groups.flatMap(({ detail }, i) =>
      ['figure', 'table', 'equation', 'region', 'footnote'].includes(detail.kind) ? sides[i] : [],
    )
    const attached = new Set(pinned.map((p) => p.data.id))
    const topic = normal(question).toLowerCase()
    const priority = ({ data }: Entry) =>
      Number(data.label.length >= 4 && topic.includes(data.label.toLowerCase())) * 4 +
      Number(attached.has(data.id)) * 2 +
      Number(topic.includes(data.label.toLowerCase().split(' ')[0]))
    const visualRows = mode.author
      ? []
      : illustration
        ? [illustration]
        : base.explain
          ? region
            ? []
            : explanationImages(rows, base, targets.length > 0)
          : [...rows].sort((a, b) => priority(b) - priority(a))
    const visuals = await imagesFor(
      region && !mode.author ? [region, ...visualRows.filter((e) => e !== region)] : visualRows,
      ctx,
      base.explain ? (region && illustration ? 2 : 1) : 3,
    )
    if (region && !selected && visuals[0]?.id !== region.data.id)
      throw Error('Couldn’t read the selected area. Try selecting it again.')
    lastImageId = visuals[0]?.id
    const payload: AnswerInput = {
      ...request,
      ...frame(rows),
      ...mode,
      refine: attempted.size < 2 && !webHits.length,
      explain: base.explain,
      nearby:
        !mode.author && base.explain && base.follow && !records.length && base.anchor
          ? references.filter((r) => rows[0].data.refs.includes(r.id)).slice(0, 8)
          : undefined,
      visuals,
      evidence: rows.map((e) => e.data),
      sources: records.map((r, i) => ({
        id: targets[i].id,
        name: sourceName(r.ref, r.bookId ? ctx.books.get(r.bookId) : undefined),
        title: safeCitationTitle(r.ref) || '',
        topic: shorten(r.topic, 220),
        available: r.status === 'ready',
      })),
    }
    return withToken(signal, async (token) => {
      // Never flash a provisional byline or a profile before its identity
      // and citations have been checked.
      if (!base.explain || !bridge.onExplanationText || mode.allowAuthor || mode.author)
        return bridge.answerResearch(payload, token, modelId)
      // This channel carries only the current finding's public answer text.
      // A cancelled request may still finish after another selection starts.
      let active = true
      const unsubscribe = bridge.onExplanationText((event) => {
        if (
          !active ||
          signal.aborted ||
          event?.token !== token ||
          typeof event.text !== 'string' ||
          !event.text.trim() ||
          event.text.length > 2000
        )
          return
        publish({ preview: event.text })
      })
      const close = () => {
        if (!active) return
        active = false
        unsubscribe()
      }
      signal.addEventListener('abort', close, { once: true })
      try {
        return await bridge.answerResearch(payload, token, modelId)
      } finally {
        signal.removeEventListener('abort', close)
        close()
      }
    })
  }
  const term = normal(selected || '')
  const searchAuthor =
    base.explain && base.follow && base.web && base.anchor && possibleName(term)
      ? bridge.searchAuthor
      : undefined
  // Author names are sometimes links to bibliography entries. Classify
  // these selections before downloading a paper that may not be needed.
  if (!searchAuthor) await retrieve()
  let rows = collect()
  let answer = await answerFrom(rows, undefined, searchAuthor ? { allowAuthor: true } : undefined)

  function complete(answer: Answer) {
    const used = new Set(answer.findings.flatMap((f) => f.evidence))
    publish({
      summary: answer.summary,
      findings: answer.findings,
      preview: undefined,
      status: 'complete',
      progress: '',
      limitation: [...warnings, answer.limitation].filter(Boolean).join(' '),
      evidence: rows
        .filter((e) => used.has(e.item.id))
        .map(({ item }) => {
          const paper = ctx.books.get(item.bookId)
          // Keep the entire source passage, but start near the actual term in
          // long excerpts. The selection itself already has its exact position.
          if (!base.explain || !paper || !term || item.to.kind !== 'passage' || item.to === main[0]?.to)
            return item
          const line = item.to.boxes?.find((b) =>
            paper.sheets[item.to.page]?.rows.some(
              (r) =>
                r.y === b.y && r.x === b.x && normal(r.text).toLowerCase().includes(term.toLowerCase()),
            ),
          )
          return line ? { ...item, to: { ...item.to, y: line.y, x: line.x } } : item
        }),
      sources: records.filter((r) => r.status === 'ready' || !r.ref.key?.startsWith('background:')),
    })
  }

  // The paper can establish authorship without saying what the author
  // works on. A byline alone must not short-circuit the public search.
  if (searchAuthor && answer.author !== undefined) {
    const unresolved = (limitation = 'I couldn’t verify which author this is from public sources.') =>
      complete({ summary: '', findings: [], limitation })
    if (!answer.author?.name || !matchesSelection(answer.author.name, term, rows[0].data.text))
      return unresolved('I couldn’t verify the author’s full name from this selection.')
    const name = await reviewPublic('name', answer.author.name)
    if (!name) return unresolved('No name was sent for public search.')
    const author: AuthorLookup = { ...answer.author, name, field: '' }
    publish({ progress: 'Looking up ' + name + ' in public research profiles…', preview: undefined })
    try {
      await searchWeb((token) => searchAuthor(author, token, undefined, modelId))
    } catch (error) {
      signal.throwIfAborted()
      return unresolved('The author search failed. ' + shorten(explain(error), 145))
    }
    // Keep the selected byline and its paper metadata alongside the public
    // sources. Other mentions of the same surname can describe someone else.
    if (!webHits.length) return unresolved()
    const byline = rows[0]
    const checkProfile = () => {
      rows = chooseEvidence([[byline], webHits])
      return answerFrom(rows, undefined, { author })
    }
    let profile = await checkProfile()
    // Try publications once when the profile was inconclusive. The verifier
    // handles namesakes separately, so ambiguity never triggers a wider search.
    if (profile.retryAuthor === true && !profile.findings.length) {
      publish({ progress: 'Looking for publications by ' + name + '…', preview: undefined })
      try {
        const added = await searchWeb((token) => searchAuthor(author, token, true, modelId))
        if (added) profile = await checkProfile()
      } catch {
        // Preserve the original limitation if the follow-up was unavailable.
        signal.throwIfAborted()
      }
    }
    const publicIds = new Set(rows.filter((row) => row.item.web).map((row) => row.data.id))
    const findings = profile.findings.filter((f) => f.evidence.some((id) => publicIds.has(id)))
    if (!findings.length) return unresolved(profile.limitation || undefined)
    return complete({ summary: '', findings, limitation: profile.limitation })
  }
  const allowBackground = !!base.web && !!term
  const webSearch = base.web && base.explain && base.follow ? bridge.searchConcept : undefined
  const topic = shorten(term, 160)
  // A retry can only inspect searchable open papers and references
  // actually retrieved for this question. It cannot dispatch a lookup.
  const refineLocal = async () => {
    while (answer.localQuery && attempted.size < 2) {
      const query = normal(answer.localQuery).slice(0, 320)
      if (!query || attempted.has(query.toLowerCase())) return
      attempted.add(query.toLowerCase())
      publish({ progress: 'Looking for another passage in the open sources…', preview: undefined })
      const found: Entry[] = []
      for (const paper of library.searchable) {
        if (paper.stopped) continue
        found.push(...entries(scoped(paper, evidenceFor(paper, query, 6, 'explanation'))))
      }
      for (const [i, record] of records.entries()) {
        const paper = record.status === 'ready' && record.bookId && ctx.books.get(record.bookId)
        if (paper && !paper.stopped) found.push(...sourceEntries(paper, { ...targets[i], query }))
      }
      const fresh = found.filter((hit) => !rows.some((r) => r.data.id === hit.data.id))
      if (!fresh.length) return
      localHits.unshift(...fresh.slice(0, 12))
      const more = chooseEvidence([rows.slice(0, 1), localHits, rows])
      if (!more.some((row) => fresh.includes(row))) return
      try {
        const updated = await answerFrom(more)
        if (updated.findings.length || !answer.findings.length) {
          rows = more
          answer = updated
        } else return
      } catch (error) {
        signal.throwIfAborted()
        warnings.push('Couldn’t check the additional passages. ' + shorten(explain(error), 140))
        return
      }
    }
  }
  await refineLocal()
  const refresh = async (requireNewSource = false) => {
    await retrieve()
    const more = collect()
    const added = more.filter((e) => !rows.some((prev) => prev.data.id === e.data.id))
    if (!added.length || (requireNewSource && !added.some((e) => e.data.source.startsWith('r')))) return
    const updated = await answerFrom(more)
    // A broader search can still return less evidence than the first one.
    // Keep a useful, cited partial answer if the second pass draws a blank.
    if (missingDefinition(updated, true) && !missingDefinition(answer, true)) return
    rows = more
    answer = updated
    await refineLocal()
  }
  if (searchAuthor && targets.length) await refresh()
  // PDF text extraction can flatten or lose a formula. If the missing
  // evidence is a specific numbered object in this paper, show the model
  // the printed object once before looking outside the paper.
  let checkedObject = false
  const checkObject = async (hint: string) => {
    if (checkedObject || !focus || targets.length || !missingDefinition(answer)) return
    const named = labels(hint).filter((s) => /^(fi|eq|ta)/.test(s))
    if (!named.length) return
    const hits = entries(scoped(focus, evidenceFor(focus, hint, 5, 'explanation')))
    const object = hits.find(
      ({ item }) => isVisual(item.to) && labels(item.to.label).some((s) => named.includes(s)),
    )
    if (!object || object.data.id === lastImageId) return
    checkedObject = true
    const passages = focus === book ? home : anchor
    passages.splice(1, 0, object, ...hits.filter((e) => e !== object))
    const more = collect()
    if (!more.some((e) => e.data.id === object.data.id)) return
    const updated = await answerFrom(more, object)
    if (missingDefinition(updated, true) && !missingDefinition(answer, true)) return
    rows = more
    answer = updated
  }
  if (base.explain && base.anchor && !answer.lookup) await checkObject(answer.limitation)
  // When the local pass identifies a specific linked method, open that
  // reference immediately. Keep the broader search for ambiguous cases.
  const lead = answer.lookup
  if (
    base.explain &&
    base.follow &&
    term &&
    lead &&
    !targets.length &&
    rows[0]?.data.refs.includes(lead.id) &&
    originals.has(lead.id) &&
    missingDefinition(answer)
  ) {
    targets.push({ id: lead.id, topic, query: normal(lead.query + ' ' + topic).slice(0, 420) })
    publish({ preview: undefined })
    await refresh()
  }
  if (
    base.explain &&
    base.follow &&
    term &&
    (references.length || allowBackground || webSearch) &&
    missingDefinition(answer)
  ) {
    // A unique citation on the same printed line is still usable if the
    // planner returns no reference or times out. Avoid guessing among many.
    const surrounding = local[0]?.item.to.boxes ?? []
    const lines = surrounding.filter((line) =>
      base.anchor?.boxes?.some(
        (b) => Math.abs(line.y + line.h / 2 - b.y - b.h / 2) < 0.75 * Math.max(line.h, b.h),
      ),
    )
    const linked =
      base.anchor && focus && lines.length ? refsFor(focus.sheets[base.anchor.page], lines) : []
    const regionRefs = base.anchor?.kind === 'region' ? local[0]?.data.refs : undefined
    const adjacent =
      regionRefs?.length === 1
        ? regionRefs[0]
        : linked.length === 1 && focus
          ? ids.get(refKey(focus.id, linked[0]))
          : undefined
    let concept = ''
    publish({ progress: 'Checking which paper explains this…', preview: undefined })
    try {
      let plan: Plan
      try {
        plan = await withToken(signal, (token) =>
          bridge.planResearch(
            {
              ...request,
              ...frame(local),
              definition: true,
              allowWeb: !!webSearch,
              gap: shorten(answer.limitation || answer.findings[0]?.answer || '', 460),
              references,
              outline: [],
              evidence: local.map((e) => e.data),
            },
            token,
            modelId,
          ),
        )
      } catch (error) {
        signal.throwIfAborted()
        if (!adjacent || targets.length) throw error
        plan = { query: '', targets: [] }
      }
      if (!plan.targets.length && !plan.backgroundTitle && plan.query) await checkObject(plan.query)
      concept = plan.webConcept || ''
      const proposed = plan.backgroundTitle?.trim() || ''
      const matched =
        proposed && references.find((r) => r.title && titleKey(r.title) === titleKey(proposed))
      const background = allowBackground && !matched ? proposed : ''
      const query = normal(plan.query + ' ' + topic).slice(0, 420)
      if (plan.query) home.push(...entries(scoped(book, evidenceFor(book, query, 5, 'explanation'))))
      const suggestions = [...plan.targets]
      if (matched) {
        if (!suggestions.some((t) => t.id === matched.id))
          suggestions.unshift({ id: matched.id, topic, query: plan.query })
      }
      if (
        !suggestions.length &&
        !background &&
        adjacent &&
        !targets.length &&
        missingDefinition(answer)
      ) {
        suggestions.push({ id: adjacent, topic, query: plan.query || answer.limitation || topic })
      }
      for (const target of suggestions) {
        if (!originals.has(target.id)) continue
        const next = { ...target, query: normal(target.query + ' ' + topic).slice(0, 420) }
        const index = targets.findIndex((t) => t.id === target.id)
        if (index < 0) {
          if (targets.length < 2) targets.push(next)
          continue
        }
        // The first passages may only mention the term. Search the open
        // PDF again with the more specific query, without redownloading it.
        const sourceId = records[index]?.bookId
        const paper = sourceId && ctx.books.get(sourceId)
        if (paper) {
          const prior = groups.get(target.id) ?? []
          const hits = sourceEntries(paper, next)
          if (hits.length) groups.set(target.id, [...hits, ...prior])
        }
      }
      // Read new cited passages before trying external sources. When the
      // planner has only a background lead, include any new local hits in
      // that answer instead of asking twice about the same paper.
      const pendingBackground = background || (webSearch && concept)
      if (targets.length > records.length || suggestions.length || !pendingBackground)
        await refresh(!!pendingBackground)
      if (background && missingDefinition(answer)) {
        const context = [request.title, ...local.map((e) => e.data.text)]
        const valid = backgroundPaper(background, term, context)
        const released = valid && (await reviewPublic('title', background))
        const ref = released && backgroundPaper(released, term, context)
        if (ref) {
          const id = 'r' + (originals.size + 1)
          originals.set(id, { owner: book, ref })
          targets.push({ id, topic: term, query })
          await refresh(!!(webSearch && concept))
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      warnings.push('The additional source lookup failed. ' + shorten(explain(error), 150))
    }
    if (webSearch && concept && missingDefinition(answer)) concept = await reviewPublic('term', concept)
    const needsWeb = webSearch && !!concept && missingDefinition(answer)
    let webProblem = ''
    if (needsWeb) {
      publish({ progress: 'Searching the web for an explanation…', preview: undefined })
      try {
        await searchWeb((token) => webSearch(concept, token, modelId))
        await refresh()
      } catch (error) {
        signal.throwIfAborted()
        webProblem = 'The web search failed. ' + shorten(explain(error), 145)
        if (!webHits.length) await refresh()
      }
    }
    if (missingDefinition(answer, true)) {
      const checked = records.filter((r) => r.status === 'ready').map((r) => refLabel(r.ref))
      const failed = records.filter(
        (r) => r.status === 'unavailable' && !r.ref.key?.startsWith('background:'),
      )
      const limitation = checked.length
        ? 'I checked ' +
          checked.join(' and ') +
          ' but couldn’t verify an explanation for this selection.'
        : 'I couldn’t verify an explanation in this paper.'
      answer = {
        summary: '',
        findings: [],
        limitation: [
          limitation,
          declined ? 'Kept the suggested search private.' : '',
          failed.length
            ? 'I couldn’t open ' + failed.map((r) => refLabel(r.ref)).join(' or ') + '.'
            : '',
          needsWeb
            ? webProblem || 'I couldn’t verify an explanation on the web for “' + concept + '”.'
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      }
    }
  }
  complete(answer)
}
