import { sectionDestination } from './sections.ts'
import { followReply } from './replyScroll.ts'
import { useCallback, useLayoutEffect, useEffect, useRef, useState } from 'react'
import { citationClaim, type CitationClick } from './claimEvidence.ts'
import { pagePlace, type Jump, type Place } from './core.ts'
import type { Paper, Source } from './paper.ts'
import { resolveCitation } from './resolveCitation.ts'
import type { Research, AskInput } from './researchTypes.ts'
import { investigate } from './research.ts'
import { fromFile, explain, native } from './platform.ts'
import { isQuestion, raise, slotKey, stamp, type Card } from './stack.ts'
import type { CitationRequest, Progress } from './Citation.tsx'

// Async work belongs to one section at a time. A slow arrival must never
// replace another paper, reorder newer clicks or resurrect a removed section.
export function useStack(
  initial: Card[],
  main: Paper,
  books: Map<string, Paper>,
  obtain: (src: Source) => Promise<Paper>,
  indexed: (p: Paper) => Promise<void>,
  tell: (message: string) => void,
) {
  const [cards, render] = useState(initial)
  const rows = useRef(initial)
  const snapshots = useRef(new Map<string, Card>())
  const questions = useRef(new Map<string, AbortController>())
  // A sidebar card follows a paper. A claim belongs to one particular click.
  // Never replay automatic checks when restoring saved cards or sessions.
  const clicks = useRef(new Map<string, CitationClick>())
  const tasks = useRef(new Map<string, string>())
  const rail = useRef<HTMLDivElement>(null)
  const citationFile = useRef<HTMLInputElement>(null)
  const attachment = useRef<Card | undefined>(undefined)
  const update = (fn: (cards: Card[]) => Card[]) => {
    const next = fn(rows.current)
    rows.current = next
    render(next)
  }
  const current = (card: Card) => {
    const last = snapshots.current.get(card.uid)
    return last && last.id === card.id
      ? { ...card, at: last.at, zoom: last.zoom, full: last.full, text: last.text }
      : card
  }
  function interrupted(study: Research): Research {
    return {
      ...study,
      status: 'stopped',
      progress: 'Search stopped.',
      sources: study.sources.filter((s) => s.status === 'ready' || s.status === 'unavailable'),
    }
  }
  const serializable = () =>
    rows.current
      .filter((row) => !row.lookup)
      .map((c) => (c.study?.status === 'working' ? { ...c, study: interrupted(c.study) } : current(c)))
  const record = useCallback((card: Card) => {
    snapshots.current.set(card.uid, card)
  }, [])
  const newReply = useRef<string | undefined>(undefined)
  const stopFollowing = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => {
    const uid = newReply.current
    if (!uid || !rail.current) return
    newReply.current = undefined
    stopFollowing.current?.()
    const item = rail.current.children[cards.findIndex((c) => c.uid === uid)]
    if (item instanceof HTMLElement) stopFollowing.current = followReply(rail.current, item)
  }, [cards])
  useEffect(() => () => stopFollowing.current?.(), [])
  const top = () => {
    newReply.current = undefined
    stopFollowing.current?.()
    if (rail.current) rail.current.scrollTop = 0
  }
  const cancel = (uid: string) => {
    questions.current.get(uid)?.abort()
    questions.current.delete(uid)
    const token = tasks.current.get(uid)
    if (!token) return
    tasks.current.delete(uid)
    void native?.cancelLookup(token).catch(() => {})
  }
  useEffect(
    () => () => {
      for (const id of tasks.current.keys()) cancel(id)
      for (const id of questions.current.keys()) cancel(id)
    },
    [],
  )
  const remove = (card: Card) => {
    cancel(card.uid)
    snapshots.current.delete(card.uid)
    clicks.current.delete(card.uid)
    if (attachment.current?.uid === card.uid) attachment.current = undefined
    update((items) => items.filter((item) => item.uid !== card.uid))
  }
  const edit = (uid: string, fn: (c: Card) => Card) =>
    update((items) => items.map((c) => (c.uid === uid ? fn(c) : c)))
  function disarm(uid: string) {
    const click = clicks.current.get(uid)
    if (click?.automatic) clicks.current.set(uid, { ...click, automatic: undefined })
  }
  const fold = (card: Card) => {
    disarm(card.uid)
    edit(card.uid, (c) => ({ ...current(c), fold: !c.fold }))
  }
  const stop = (card: Card) => {
    disarm(card.uid)
    cancel(card.uid)
    edit(card.uid, (c) =>
      c.study
        ? { ...c, study: interrupted(c.study) }
        : c.lookup
          ? { ...c, lookup: { ...c.lookup, error: 'Search stopped.' } }
          : c,
    )
  }
  async function fetchCitation(
    card: Card,
    request: CitationRequest,
    options: { file?: Promise<Source> } = {},
  ) {
    const { book: from, to, excerpt } = request
    const { file } = options
    const uid = card.uid
    if (file) {
      // Choosing an attachment is not permission to send its contents.
      const click = clicks.current.get(uid) ?? { claim: excerpt.slice(0, 1200), grouped: false }
      clicks.current.set(uid, { ...click, id: crypto.randomUUID(), automatic: undefined })
      edit(uid, current)
    }
    cancel(uid)
    const token = crypto.randomUUID()
    tasks.current.set(uid, token)
    const active = () => tasks.current.get(uid) === token
    const progress: Progress = { request, started: Date.now() }
    try {
      const target = await resolveCitation(request, {
        books,
        obtain,
        indexed,
        token,
        active,
        file,
        onPublisher: (doi) => {
          progress.publisherDOI = doi
        },
        onStatus: (value) => {
          progress.status = value
          if (!file && active()) edit(uid, (c) => ({ ...c, lookup: { ...progress } }))
        },
        onProgress: (stage) => {
          progress.status = undefined
          progress.agent = stage === 'agent'
          progress.titleLookup = stage === 'title'
          if (!file && active()) edit(uid, (c) => ({ ...c, lookup: { ...progress } }))
        },
      })
      if (!active()) return
      const label = to.label === 'Reference' ? target.title : to.label
      const opened = stamp(target, { ...pagePlace(0), label }, excerpt)
      snapshots.current.delete(uid)
      edit(uid, (c) => ({
        ...opened,
        uid,
        excerpt: c.excerpt,
        fold: c.fold,
        citation: { from: from.id, ref: to },
      }))
    } catch (e) {
      if (active()) {
        disarm(uid)
        if (file && !card.lookup) tell(explain(e))
        else
          edit(uid, (c) => ({
            ...c,
            lookup: { ...progress, request: { ...request, excerpt: c.excerpt }, error: explain(e) },
          }))
      }
    } finally {
      if (active()) tasks.current.delete(uid)
    }
  }
  function pin(p: Paper, study: Research) {
    const card = {
      ...stamp(
        p,
        { ...pagePlace(0), key: 'explanation:' + crypto.randomUUID(), label: study.question },
        '',
      ),
      study,
    }
    const same = rows.current.find((c) => c.study === study)
    keep(same ? { ...same, fold: false } : card)
  }
  function research(p: Paper, input: AskInput, existing?: Card) {
    if (!native) return
    const uid = existing?.uid ?? crypto.randomUUID()
    cancel(uid)
    const controller = new AbortController()
    questions.current.set(uid, controller)
    const { question, selected, follow, anchor, explain: isExplanation } = input
    // Only the cards present at submission belong to this turn. Retrying a
    // question must not use the answer being replaced as its own context.
    const context = rows.current
      .filter((c) => c.uid !== uid && !c.lookup && (!c.study || c.study.status === 'complete'))
      .map(current)
    const sidebar = [...context.filter((c) => !isQuestion(c)), ...context.filter(isQuestion).reverse()]
    const root = isExplanation ? p : main
    const base: Research = {
      question,
      selected,
      follow,
      anchor,
      explain: isExplanation,
      mainId: root.id,
      anchorBookId: anchor ? (input.anchorBookId ?? p.id) : undefined,
      progress: 'Reading the paper…',
      status: 'working',
      findings: [],
      sources: [],
      evidence: [],
    }
    const card = {
      ...stamp(root, { ...pagePlace(0), key: 'question:' + uid, label: input.question }, ''),
      study: base,
      uid,
    }
    if (!existing) newReply.current = uid
    update((items) => (existing ? items.map((c) => (c.uid === uid ? card : c)) : [...items, card]))
    const active = () => questions.current.get(uid) === controller
    void investigate(root, base, {
      sidebar: isExplanation ? [] : sidebar,
      books,
      obtain,
      indexed,
      signal: controller.signal,
      report: (study) => {
        if (active()) edit(uid, (c) => ({ ...c, study }))
      },
    })
      .catch((e) => {
        if (active())
          edit(uid, (c) => ({ ...c, study: { ...c.study!, status: 'failed', progress: explain(e) } }))
      })
      .finally(() => {
        if (active()) questions.current.delete(uid)
      })
  }
  function add(p: Paper, t: Place, q = '', link?: Jump, automatic?: string) {
    if (p.ready && (t.kind === 'section' || t.kind === 'appendix')) t = sectionDestination(p, t)
    const fresh = stamp(p, t, q, p.web ? t.y : Math.max(0, t.y - 0.022))
    const request = { book: p, to: t, excerpt: q }
    if (t.kind === 'citation') {
      fresh.citation = { from: p.id, ref: t }
      fresh.lookup = { request }
    }
    const key = slotKey(fresh)
    const existing = rows.current.find((c) => slotKey(c) === key)
    // Following an explicit link reopens it. Pinning a suggestion directly
    // keeps the fold state the reader was looking at.
    const card = existing ? { ...current(existing), fold: false } : fresh
    if (card.citation) {
      if (link) clicks.current.set(card.uid, citationClaim(p, link, automatic))
      else clicks.current.delete(card.uid)
      card.excerpt = q
      if (card.lookup) card.lookup = { ...card.lookup, request }
    }
    keep(card)
    if (!existing && fresh.lookup) void fetchCitation(fresh, request)
  }
  function keep(card: Card) {
    update((items) => raise(items, card))
    top()
  }
  function origin(card: Card): CitationRequest | undefined {
    if (card.lookup) return card.lookup.request
    const info = card.citation
    const book = info && books.get(info.from)
    if (info && book) return { book, to: info.ref, excerpt: card.excerpt }
  }
  async function attach(card: Card) {
    const request = origin(card)
    if (!request) return
    if (!native) {
      attachment.current = card
      citationFile.current?.click()
      return
    }
    try {
      const file = await native.open()
      if (file && rows.current.some((x) => x.uid === card.uid))
        void fetchCitation(card, request, { file: Promise.resolve(file) })
    } catch (e) {
      if (!card.lookup) tell(explain(e))
      else edit(card.uid, (c) => ({ ...c, lookup: { request, error: explain(e) } }))
    }
  }
  function accept(file: File) {
    const card = attachment.current
    attachment.current = undefined
    const request = card && origin(card)
    if (card && request) void fetchCitation(card, request, { file: fromFile(file) })
  }
  return {
    cards,
    research,
    pin,
    current,
    serializable,
    record,
    add,
    keep,
    remove,
    fold,
    stop,
    rail,
    top,
    attach,
    fetchCitation,
    clickFor: (card: Card) => clicks.current.get(card.uid),
    disarmChecks: () => clicks.current.forEach((_, uid) => disarm(uid)),
    origin,
    citationFile,
    accept,
  }
}
