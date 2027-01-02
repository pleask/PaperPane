import type { Place } from './core.ts'
import { currentModel, modelName, providerFor, modelReady, readyForRequests } from './model.ts'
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
    modelId: requestedModel,
    arxivHint,
    signal,
    active,
    file,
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
    return books.get(src.id) ?? obtain(src)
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

  const initialModel = requestedModel ?? (readyForRequests() ? currentModel() : undefined)
  let searching = false
  async function resolve() {
    check()
    // A local attachment is an explicit choice. Never search when it fails.
    if (file) return remember(await open(await file))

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
    const titles = stored<Record<string, string>>('titles', {})
    const id = saved || localTitleMatch(entry, titles, book.id)
    if (id && id !== book.id) {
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

    if (!initialModel) await modelReady
    check()
    const modelId = initialModel ?? currentModel()
    const provider = providerFor(modelId)
    if (!readyForRequests() || (modelId.startsWith('provider:') && !provider))
      throw Error('Check AI providers or choose a PDF.')
    if (provider && !provider.online)
      throw Error('Online lookups are off for this provider. Choose a PDF or change providers.')
    // Older desktop bridges and browser fixtures take only the original arguments.
    const pin: [] | [string] = native.providers ? [modelId] : []
    let failure: unknown
    let limit: IndexLimit | undefined
    if (entry.publication || entry.doi) {
      try {
        const source =
          onStatus || pin.length
            ? await native.publication(
                entry.publication?.url,
                entry.doi,
                onStatus ? token : undefined,
                ...pin,
              )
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
          const target = await open(await native.publication(proposed.url, undefined, token, ...pin))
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
        const source = await native.lookupTitle(title, token, hint, ...pin)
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
    if (provider && (provider.locked || provider.search === 'none'))
      throw Error('No verified open copy found. Check search settings in AI providers or choose a PDF.')
    if (!provider && native.account && (await native.account.state()).status !== 'signedIn') {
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
