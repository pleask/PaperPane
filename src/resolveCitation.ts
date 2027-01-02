import type { Place } from './core.ts'
import { currentModel, modelName, modelReady } from './model.ts'
import { titleKey } from '../desktop/publications.mjs'
import type { Paper, Source } from './paper.ts'
import { confirmsTitle } from './identity.ts'
import { load, native, save, stored, type IndexLimit, type LookupUpdate } from './platform.ts'
import { localTitleMatch, citationMatch } from './references.ts'

export type VersionCheck = { title: string; url: string; reason: string; heading: string }
export type CitationOptions = {
  reviewVersion?: (copy: VersionCheck) => Promise<boolean>
  modelId?: string
  books: Map<string, Paper>
  obtain: (source: Source) => Promise<Paper>
  indexed: (book: Paper) => Promise<void>
  token?: string
  signal?: AbortSignal
  active?: () => boolean
  file?: Promise<Source>
  localOnly?: boolean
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
    signal,
    active,
    file,
    localOnly = false,
    onProgress,
    onStatus,
    onPublisher,
    reviewVersion,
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
  async function verify(target: Paper, title: string, requireHeading = false) {
    check()
    onStatus?.({ message: 'Checking the title on the first page…' })
    await target.firstPageIndexed
    check()
    if (!confirmsTitle(title, requireHeading ? '' : target.title, target.sheets[0].rows))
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
          const accepted = stored('verified-copy:' + id, '')
          if (accepted && cached.contentId !== accepted) throw Error('This PDF has changed.')
          if (!saved) await verify(cached, entry.paperTitle || titles[id], true)
          return remember(cached)
        }
      } catch {
        // An unavailable file should not prevent finding another open copy.
        check()
      }
    }
    if (localOnly) throw Error('The cited paper isn’t available locally. Web lookup is off.')
    if (!native) throw Error('Automatic downloads are available in the desktop app.')

    await modelReady
    check()
    const modelId = requestedModel ?? currentModel()
    const api = native
    async function checkedCopy(source: Source, expected?: string): Promise<Paper> {
      for (let attempt = 0; attempt < 6; attempt++) {
        check()
        try {
          const paper = await open(source)
          const copy = source.publicCopy
          const title = expected || (copy?.verify ? entry.paperTitle || copy.title : undefined)
          if (copy?.verify && !title) throw Error('Missing publication title.')
          if (title) await verify(paper, title, !!copy?.verify)
          if (copy && (title || entry.doi || copy.doi)) {
            if (!title) {
              await paper.firstPageIndexed
              check()
            }
            const hint = citationMatch(entry)
            const rows = paper.sheets[0].rows
            const heading = rows
              .filter((r) => r.y <= 0.45)
              .sort((a, b) => a.y - b.y)
              .map((r) => r.text)
              .join(' ')
              .slice(0, 3500)
            const printed = [
              ...new Set(
                (heading.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi) || []).map((id) =>
                  id.replace(/[.;]+$/, '').toLowerCase(),
                ),
              ),
            ]
            const doi = entry.doi?.toLowerCase()
            const observed = copy.doi?.toLowerCase()
            if (printed.length === 1 && (doi || observed) && !printed.includes((doi || observed)!))
              throw Error('The DOI printed on this PDF does not match the record.')
            if (doi && observed && doi !== observed)
              throw Error('This catalogue record has a different DOI.')
            const reasons = []
            const byline = ' ' + titleKey(heading) + ' '
            if (hint?.author && !byline.includes(' ' + titleKey(hint.author) + ' '))
              reasons.push('I couldn’t confirm the author ' + hint.author + ' on the first page.')
            if (hint?.year && copy.year && copy.year !== hint.year)
              reasons.push(
                'The catalogue or search gives ' +
                  copy.year +
                  ', and the citation gives ' +
                  hint.year +
                  '.',
              )
            if (copy.version === 'preprint' && !entry.arxiv)
              reasons.push('The source identifies this as a preprint.')
            if (copy.version === 'accepted') reasons.push('This is an accepted manuscript.')
            if (doi && copy.claimedDoi && copy.claimedDoi.toLowerCase() !== doi)
              reasons.push('The search returned a different identifier.')
            if (reasons.length) {
              const reason = reasons.join(' ')
              if (
                !reviewVersion ||
                !(await reviewVersion({
                  title: title || entry.paperTitle || entry.label,
                  url: copy.url,
                  reason,
                  heading: heading.slice(0, 420),
                }))
              )
                throw Error(reason)
              check()
            }
          }
          if (source.approval) {
            if (!api.acceptPaper || !source.contentId) throw Error('Couldn’t verify this PDF preview.')
            check()
            await api.acceptPaper(source.approval, source.id, source.contentId)
            check()
            save('verified-copy:' + source.id, source.contentId)
            if (title) save('titles', { ...stored('titles', {}), [paper.id]: title })
          }
          return remember(paper)
        } catch (error) {
          check()
          if (!source.nextLead || !api.nextPaper) throw error
          onStatus?.({ message: 'Checking another source…' })
          searching = true
          source = await api.nextPaper(source.nextLead, token, modelId)
        }
      }
      throw Error('Could not verify an exact copy of this work.')
    }
    let failure: unknown
    let limit: IndexLimit | undefined
    if (entry.publication || entry.doi) {
      try {
        searching = true
        const source = await native.publication(entry.publication?.url, entry.doi, token, modelId)
        return await checkedCopy(
          source,
          entry.key?.startsWith('background:') ? entry.paperTitle : undefined,
        )
      } catch (error) {
        check()
        failure = error
      } finally {
        searching = false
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
    // A DOI may describe the proceedings entry with no available PDF,
    // even when a preprint with its own identifier is available by title.
    if (!entry.publication && !entry.key?.startsWith('background:') && native.lookupTitle) {
      onProgress?.('title')
      check()
      searching = true
      try {
        const source = await native.lookupTitle(title, token, hint, modelId)
        check()
        if (!('id' in source)) {
          limit = source.limit
          if (!entry.doi && source.publisherDOI) onPublisher?.(source.publisherDOI)
        } else {
          return await checkedCopy(source, title)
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
      hint,
    )
    return checkedCopy(source, title)
  }

  signal?.throwIfAborted()
  const unsubscribe =
    onStatus &&
    native?.onLookupProgress?.((event) => {
      if (event.token === token && !signal?.aborted && (!active || active())) onStatus(event)
    })
  if (!signal) return resolve().finally(() => unsubscribe?.())
  // Stop the transfer too. A result already in flight must not be registered.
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
