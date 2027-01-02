import type { Place } from './core.ts'
import { currentModel, modelName } from './model.ts'
import { publication } from '../desktop/publications.mjs'
import type { Paper, Source } from './paper.ts'
import { confirmsTitle } from './identity.ts'
import { load, native, save, stored, type IndexLimit, type LookupUpdate } from './platform.ts'
import { localTitleMatch, citationMatch } from './references.ts'

export type CitationOptions = {
  modelId?: string
  books: Map<string, Paper>
  obtain: (source: Source) => Promise<Paper>
  indexed: (book: Paper) => Promise<void>
  token?: string
  arxivHint?: string
  signal?: AbortSignal
  active?: () => boolean
  file?: Promise<Source>
  library?: boolean
  annotatedSources?: () => string[]
  onPublisher?: (doi: string) => void
  onStatus?: (value: LookupUpdate) => void
  onProgress?: (stage: 'direct' | 'title' | 'agent') => void
}

// Keep existing local attachments, including those made in older versions.
const assoc = (book: Paper, to: Place) => 'source:' + book.id + ':' + (to.key || to.label)

// A direct link or a restored sidebar item can be a different object from
// the one whose title was parsed. Only a unique indexed entry is eligible.
function bibliographyEntry(book: Paper, to: Place) {
  if (book.places.includes(to)) return to
  const entries = book.places.filter((item) => {
    if (item.kind !== 'citation') return false
    if (to.key && !to.key.startsWith('url:')) return item.key === to.key
    if (to.publication) return item.publication?.url === to.publication.url
    return to.doi && item.doi?.toLowerCase() === to.doi.toLowerCase()
  })
  return entries.length === 1 ? entries[0] : to
}

// Both a clicked citation and an answer's source use the same lookup path.
// The user's question and the citing sentence are never search terms here.
export async function resolveCitation(
  { book, to }: { book: Paper; to: Place },
  {
    books,
    obtain,
    indexed,
    token = crypto.randomUUID(),
    modelId = currentModel(),
    arxivHint,
    signal,
    active,
    file,
    library = true,
    annotatedSources,
    onProgress,
    onStatus,
    onPublisher,
  }: CitationOptions,
): Promise<Paper> {
  function check() {
    signal?.throwIfAborted()
    if (book.stopped || (active && !active())) throw new DOMException('Cancelled.', 'AbortError')
  }
  async function open(src: Source) {
    check()
    if (src.id === book.id) throw Error('That’s the paper containing this citation.')
    const cached = books.get(src.id)
    return cached && (!src.contentId || cached.contentId === src.contentId) ? cached : obtain(src)
  }
  let entry = bibliographyEntry(book, to)
  async function verify(target: Paper, title: string) {
    check()
    onStatus?.({ message: 'Checking the title on the first page…' })
    await target.firstPageIndexed
    check()
    if (!confirmsTitle(title, target.title, target.sheets[0].rows))
      throw Error('The PDF title could not be verified.')
  }
  function remember(target: Paper) {
    check()
    save(assoc(book, entry), target.id)
    return target
  }

  let searching = false
  async function resolve() {
    check()
    // A local attachment is an explicit choice. Never search when it fails.
    if (file) {
      const target = remember(await open(await file))
      save('chosen-' + assoc(book, entry), target.id)
      return target
    }

    onProgress?.('direct')
    const waitForEntry = !book.ready && !to.publication && !to.doi
    if (waitForEntry) {
      onStatus?.({ message: 'Finding the entry in the bibliography…' })
      await indexed(book)
      check()
      entry = bibliographyEntry(book, to)
    }
    check()
    const saved = stored(assoc(book, entry), '') || (entry !== to && stored(assoc(book, to), ''))
    const chosen =
      stored('chosen-' + assoc(book, entry), '') ||
      (entry !== to && stored('chosen-' + assoc(book, to), ''))
    // Prefer a library copy with the reader's annotations to a previously
    // downloaded copy. An explicit replacement always wins.
    if (library && native?.ledge && !(chosen && chosen === saved)) {
      try {
        onStatus?.({ message: 'Checking PaperLedge…' })
        const hit = await native.ledge.resolve(libraryIdentity(entry), book.id, annotatedSources?.())
        check()
        if (hit) {
          const target = await open(hit.source)
          if (hit.byTitle) await verify(target, entry.paperTitle || '')
          // Revalidate this match on every click, including after a folder
          // is disconnected. Don't make it an automatic assistant source.
          check()
          save('library-source:' + target.id, true)
          return target
        }
      } catch {
        check()
      }
    }
    const titles = stored<Record<string, string>>('titles', {})
    const id = saved || localTitleMatch(entry, titles, book.id)
    const autoLibrary = id && id !== chosen && stored('library-source:' + id, false)
    if (id && id !== book.id && !autoLibrary) {
      try {
        onStatus?.({ message: 'Checking a saved copy…' })
        const cached = books.get(id) ?? (native ? await open(await load(id)) : undefined)
        // A guessed title match might be a previously rejected PDF with
        // misleading metadata. Require its heading to pass the same check.
        if (cached) {
          if (!saved) await verify(cached, entry.paperTitle || titles[id])
          return remember(cached)
        }
      } catch {
        // An unavailable file should not prevent finding another open copy.
        check()
      }
    }
    if (!native) throw Error('Automatic downloads are available in the desktop app.')

    let failure: unknown
    let limit: IndexLimit | undefined
    if (entry.publication || entry.doi) {
      try {
        const source = onStatus
          ? await native.publication(entry.publication?.url, entry.doi, token)
          : await native.publication(entry.publication?.url, entry.doi)
        const paper = await open(source)
        // A proposed identifier is just a shortcut to a public PDF. If it
        // points to a different work, discard it and search by title.
        if (entry.key?.startsWith('background:')) await verify(paper, entry.paperTitle || '')
        return remember(paper)
      } catch (error) {
        check()
        failure = error
      }
    }

    // A link on an early page can fail before the bibliography is ready.
    if (!book.ready && !waitForEntry) {
      onStatus?.({ message: 'Finding the entry in the bibliography…' })
      await indexed(book)
      check()
      entry = bibliographyEntry(book, to)
    }
    const match = citationMatch(entry)
    if (!match)
      throw (
        failure ?? Error('This reference has no supported link or reliable title for a public lookup.')
      )
    const { title, ...hint } = match
    // A lookup plan can recognise a citation whose bibliography entry
    // has a title but no link. Check the actual PDF before saving a match.
    if (!entry.publication && arxivHint && /^\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}$/.test(arxivHint)) {
      const proposed = publication('https://arxiv.org/abs/' + arxivHint)
      if (proposed) {
        check()
        onStatus?.({ message: 'Checking a possible arXiv copy…' })
        try {
          const target = await open(await native.publication(proposed.url, undefined, token))
          await verify(target, title)
          return remember(target)
        } catch {
          check()
        }
      }
    }
    // A DOI may describe the proceedings entry with no available PDF,
    // even when a preprint with its own identifier is available by title.
    if (!entry.publication && !entry.key?.startsWith('background:') && native.lookupTitle) {
      onProgress?.('title')
      check()
      searching = true
      try {
        const source = await native.lookupTitle(title, token, hint)
        check()
        if (!('id' in source)) {
          limit = source.limit
          if (!entry.doi && source.publisherDOI) onPublisher?.(source.publisherDOI)
        } else {
          const target = await open(source)
          await verify(target, title)
          return remember(target)
        }
      } catch {
        check()
      } finally {
        searching = false
      }
    }
    check()
    if (native.account && (await native.account.state()).status !== 'signedIn') {
      check()
      if (limit && limit.retryAt > Date.now()) {
        const time = new Date(limit.retryAt).toLocaleString(undefined, {
          dateStyle: 'short',
          timeStyle: 'medium',
        })
        throw Error(
          limit.service +
            ' has temporarily limited searches. Retry after ' +
            time +
            ', sign in to search with ChatGPT or choose a PDF.',
        )
      }
      throw Error('No verified open copy found. Sign in to search with ChatGPT or choose a PDF.')
    }
    check()
    onProgress?.('agent')
    onStatus?.({ message: modelName(modelId) + ' is looking for an open copy…' })
    check()
    searching = true
    const source = await native.findPaper(
      title,
      token,
      entry.key?.startsWith('background:') ? undefined : entry.publication?.site,
      modelId,
    )
    searching = false
    const target = await open(source)
    await verify(target, title)
    return remember(target)
  }

  signal?.throwIfAborted()
  const unsubscribe =
    onStatus &&
    native?.onLookupProgress?.((event) => {
      if (event.token === token && !signal?.aborted && (!active || active())) onStatus(event)
    })
  if (!signal) return resolve().finally(() => unsubscribe?.())
  // Stop waiting for a slow publisher immediately. The underlying fetch may
  // finish later, but check() also guards registration and every cache write.
  let cancel: () => void
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => {
      if (searching) void native?.cancelLookup(token).catch(() => {})
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([resolve(), stopped])
  } finally {
    signal.removeEventListener('abort', cancel!)
    unsubscribe?.()
  }
}

export function libraryIdentity(entry: Place) {
  return {
    title: entry.paperTitle,
    doi: entry.doi,
    url: entry.publication?.url || entry.landing,
    arxiv: entry.arxiv,
    ...citationMatch(entry),
  }
}
