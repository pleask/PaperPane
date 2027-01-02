'use strict'
const fs = require('node:fs/promises')
const { version } = require('../package.json')
const { join } = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { publicURL, publicRequest } = require('./public-source.cjs')
const { rankCopies } = require('./find-paper.cjs')
const { publication, doiId, titleKey, safeTitle } = require('./publications.mjs')
const max = 64 * 1024 * 1024
const inflight = new Map()
let last = 0
const valid = (id) =>
  typeof id === 'string' && /^\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d{0,3})?$/.test(id)
async function fetchPaper(id, cache, request = publicRequest) {
  if (!valid(id)) throw Error('Invalid arXiv identifier.')
  return fetchSource('https://arxiv.org/pdf/' + id, cache, request)
}
// Only accept endpoints we can independently reconstruct. The URL in a PDF is never fetched verbatim.
async function fetchSource(url, cache, request = publicRequest, status) {
  const item = publication(url)
  if (!item || item.url !== url) throw Error('Unsupported paper link.')
  return fetchCopy(item, cache, request, status)
}

// General URLs are only admitted by a catalogue or the isolated public
// search. The renderer cannot pass a URL here through the publication IPC.
async function fetchCopy(item, cache, request, status) {
  const { site, id, url } = item
  const name =
    site === 'arXiv' && valid(id)
      ? 'arXiv-' + id
      : (item.generic ? 'Source' : site.replace(' ', '-')) +
        '-' +
        createHash('sha256').update(url).digest('hex').slice(0, 24)
  const target = join(cache, name + '.pdf')
  // Readers of the same pending file share its transfer and its byte counts.
  const pending = inflight.get(target)
  if (pending) {
    if (status) pending.listeners.add(status)
    if (pending.latest) status?.(...pending.latest)
    return pending.task
  }
  const job = { listeners: new Set(status ? [status] : []) }
  function report(...event) {
    job.latest = event
    for (const update of job.listeners) update(...event)
  }
  job.task = download(item, target, cache, request, report).finally(() => inflight.delete(target))
  inflight.set(target, job)
  return job.task
}
async function download({ url, site, generic }, target, cache, request, status) {
  if (
    await fs.stat(target).then(
      (f) => f.isFile(),
      () => false,
    )
  ) {
    status('Opening the saved PDF from ' + site + '…')
    return target
  }
  if (site === 'arXiv') {
    const start = Math.max(Date.now(), last + 3100)
    last = start
    if (start > Date.now()) {
      status('Waiting for the next arXiv download slot…')
      await new Promise((resolve) => setTimeout(resolve, start - Date.now()))
    }
  }
  status('Requesting the PDF from ' + site + '…')
  const data = await readPDF(url, site, request, status, generic)
  status('Checking the PDF from ' + site + '…')
  if (!data.subarray(0, 16).includes('%PDF-') || !data.subarray(-4096).includes('%%EOF'))
    throw Error(site + ' did not return a complete PDF.')
  await fs.mkdir(cache, { recursive: true, mode: 0o700 })
  const temp = join(cache, randomUUID() + '.part')
  try {
    await fs.writeFile(temp, data, { mode: 0o600, flag: 'wx' })
    await fs.rename(temp, target)
  } finally {
    await fs.rm(temp, { force: true })
  }
  return target
}
// Large papers can take longer than 30 seconds on a slow connection.
// Stop stalled requests, but let an active transfer keep making progress.
// Only follow metadata links expressly identifying the full PDF. Never
// execute document code, render a page or load unrelated page resources.
function linkedPDF(html, base) {
  const head = html
    .slice(0, 512 * 1024)
    .replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  for (const [tag] of head.matchAll(/<(?:meta|link)\b[^>]{1,4096}>/gi)) {
    const attrs = Object.fromEntries(
      [...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)].map(
        ([, key, a, b, c]) => [key.toLowerCase(), (a ?? b ?? c).replace(/&amp;/gi, '&')],
      ),
    )
    const value = /^citation_pdf_url$/i.test(attrs.name)
      ? attrs.content
      : /^application\/pdf$/i.test(attrs.type) && /^(?:alternate|enclosure)$/i.test(attrs.rel)
        ? attrs.href
        : undefined
    const url = publicURL(value, base)
    if (url && url !== base) return url
  }
}

async function readPDF(url, site, request, status, generic = false) {
  const idle = new AbortController()
  const signal = AbortSignal.any([idle.signal, AbortSignal.timeout(5 * 60 * 1000)])
  let timer
  const progress = () => {
    clearTimeout(timer)
    timer = setTimeout(() => idle.abort(), 30000)
  }
  const seen = new Set()
  let landing = false
  try {
    while (url && seen.size < 6 && !seen.has(url)) {
      signal.throwIfAborted()
      seen.add(url)
      progress()
      let response
      try {
        response = await request(url, {
          redirect: generic ? 'manual' : 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal,
          headers: {
            Accept:
              'application/pdf, application/octet-stream' +
              (generic ? ', text/html, application/xhtml+xml' : ''),
            'User-Agent': 'PaperPane/' + version + ' (user-initiated PDF request)',
          },
        })
      } catch (error) {
        if (error.name === 'AbortError') throw error
        throw Error('Could not reach ' + site + '.')
      }
      const discard = async () => response.body?.cancel?.().catch(() => {})
      if (response.redirected || (response.url && publicURL(response.url) !== url)) {
        await discard()
        throw Error('Unexpected redirect from ' + site + '.')
      }
      if (generic && [301, 302, 303, 307, 308].includes(response.status)) {
        await discard()
        url = publicURL(response.headers.get('location'), url)
        continue
      }
      if (!response.ok || !response.body) {
        await discard()
        throw Error(site + ' did not provide a PDF (HTTP ' + response.status + ').')
      }
      const mime = (response.headers?.get('content-type') || '').split(';')[0].trim().toLowerCase()
      const html = /^(?:text\/html|application\/xhtml\+xml)$/.test(mime)
      if (
        (html && (!generic || landing)) ||
        (generic && mime === 'text/plain') ||
        (mime &&
          !html &&
          ![
            'application/pdf',
            'application/octet-stream',
            'binary/octet-stream',
            'application/x-pdf',
            'text/plain',
          ].includes(mime))
      ) {
        await discard()
        throw Error(site + ' did not return a complete PDF.')
      }
      const limit = html ? 4 * 1024 * 1024 : max
      const size = Number(response.headers?.get('content-length'))
      if (size > limit) {
        await discard()
        throw Error(html ? 'The landing page is too large.' : 'This download exceeds 64 MB.')
      }
      const total = !response.headers?.get('content-encoding') && size > 0 ? size : undefined
      const message =
        (html ? 'Checking the landing page on ' : 'Downloading from ') +
        (generic ? new URL(url).hostname : site) +
        '…'
      status(message, 0, total)
      const pieces = []
      let length = 0,
        lastUpdate = 0
      for await (const piece of response.body) {
        signal.throwIfAborted()
        if (!piece.length) continue
        progress()
        length += piece.length
        if (length > limit)
          throw Error(html ? 'The landing page is too large.' : 'This download exceeds 64 MB.')
        if (Date.now() - lastUpdate >= 250 || length === total) {
          status(message, length, total && length <= total ? total : undefined)
          lastUpdate = Date.now()
        }
        pieces.push(piece)
      }
      signal.throwIfAborted()
      const data = Buffer.concat(pieces)
      if (!html) return data
      landing = true
      url = linkedPDF(data.toString('utf8'), url)
    }
    throw Error('No safe PDF was linked from ' + site + '.')
  } catch (error) {
    if (signal.aborted) throw Error('The download from ' + site + ' timed out. Please retry.')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

// Respect the index's Retry-After for this session, including concurrent
// lookups in a multi-paper answer. PDF links and the other index still work.
const pausedUntil = new Map()
class IndexLimit extends Error {
  constructor(service, retryAt) {
    super(service + ' has temporarily limited searches.')
    this.limit = { service, retryAt }
  }
}

async function metadata(url, accept, request) {
  const service = new URL(url).hostname === 'api.openalex.org' ? 'OpenAlex' : 'arXiv'
  const until = pausedUntil.get(service)
  if (until > Date.now()) throw new IndexLimit(service, until)
  const response = await request(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(10000),
    headers: { Accept: accept, 'User-Agent': `PaperPane/${version} (user-initiated lookup)` },
  })
  const retry = response.headers?.get('retry-after')
  if (response.status === 429 || (response.status === 503 && retry)) {
    const now = Date.now()
    const at = /^\d+$/.test(retry ?? '') ? now + Number(retry) * 1000 : Date.parse(retry || '')
    const retryAt = Math.max(
      pausedUntil.get(service) || 0,
      Number.isFinite(at) && at <= 8.64e15 ? at : now + 60000,
    )
    pausedUntil.set(service, retryAt)
    await response.body?.cancel().catch(() => {})
    throw new IndexLimit(service, retryAt)
  }
  if (!response.ok || !response.body) throw Error('No record')
  const pieces = []
  let size = 0
  for await (const piece of response.body) {
    size += piece.length
    if (size > 2 * 1024 * 1024) throw Error('Record too large')
    pieces.push(piece)
  }
  return Buffer.concat(pieces).toString('utf8')
}

async function openAlex(path, request) {
  return JSON.parse(await metadata('https://api.openalex.org/works' + path, 'application/json', request))
}

const versions = {
  publishedVersion: 'published',
  acceptedVersion: 'accepted',
  submittedVersion: 'preprint',
}
function locationCopies(records, original) {
  const candidates = new Map()
  for (const row of records) {
    for (const location of Array.isArray(row?.locations) ? row.locations.slice(0, 30) : []) {
      for (const address of [location?.pdf_url, location?.landing_page_url]) {
        const safe = publicURL(address)
        if (!safe) continue
        const url = publication(safe)?.url || safe
        if (url === original || candidates.has(url)) continue
        // Without a verifiable title, limit a DOI-only lookup to a
        // reconstructed identifier. An arbitrary URL alone is insufficient.
        if (!publication(url) && !titleKey(row.title)) continue
        candidates.set(url, {
          url,
          title: typeof row.title === 'string' ? row.title.slice(0, 300) : undefined,
          version: Object.hasOwn(versions, location.version) ? versions[location.version] : 'unknown',
          catalogue: true,
          doi: doiId(row.doi),
          year: row.publication_year,
        })
      }
    }
  }
  return [...candidates.values()].slice(0, 12)
}
async function tryCopies(copies, cache, request = publicRequest, status, context = {}, failed) {
  const attempts = copies.slice(0, 6)
  while (attempts.length) {
    context.signal?.throwIfAborted()
    const lead = attempts.shift()
    const url = publicURL(lead.url)
    if (!url) continue
    try {
      const item = publication(url) || { url, site: new URL(url).hostname, generic: true }
      if (item.generic && !titleKey(lead.title)) continue
      const file = await fetchCopy(item, cache, request, status)
      context.signal?.throwIfAborted()
      context.resolved?.({ ...lead, url, verify: !!lead.title }, attempts)
      return file
    } catch (error) {
      context.signal?.throwIfAborted()
      if (error.name === 'AbortError') throw error
      failed = error
    }
  }
  throw failed || Error('No verifiable open copy for this paper.')
}
async function tryLocations(records, cache, request, original, failed, status, context = {}, hint) {
  const candidates = locationCopies(records, original)
  const ranked = await rankCopies(candidates, hint, context.rank, context.signal)
  return tryCopies(ranked, cache, request, status, context, failed)
}
async function resolvePaper(url, doi, cache, request = publicRequest, status, context = {}) {
  if (url !== undefined && (!url || publication(url)?.url !== url))
    throw Error('Unsupported paper link.')
  if (doi !== undefined && (!doi || doiId(doi) !== doi)) throw Error('Invalid DOI.')
  let failed
  if (url) {
    try {
      const file = await fetchSource(url, cache, request, status)
      context.resolved?.({ url, doi }, [])
      return file
    } catch (e) {
      context.signal?.throwIfAborted()
      if (e.name === 'AbortError') throw e
      failed = e
    }
  }
  if (!doi) throw failed || Error('Missing paper identifier.')
  status?.('Checking the DOI on OpenAlex…')
  const record = await openAlex(
    '/https://doi.org/' + doi + '?select=doi,locations,title',
    request,
  ).catch(() => null)
  context.signal?.throwIfAborted()
  if (doiId(record?.doi)?.toLowerCase() !== doi.toLowerCase())
    throw failed || Error('OpenAlex couldn’t identify this DOI.')
  return tryLocations([record], cache, request, url, failed, status, context, { doi })
}

class AmbiguousTitle extends Error {}

// Resolve a unique exact title. Confidence in the top search result alone is insufficient.
async function lookupTitle(
  title,
  cache,
  request = publicRequest,
  hint,
  onPublisher,
  status,
  context = {},
) {
  if (!safeTitle(title, title)) throw Error('Enter the full title of the paper.')
  const params = new URLSearchParams({
    search: title.trim(),
    select: 'doi,locations,title,authorships,publication_year',
    per_page: '5',
  })
  status?.('Searching OpenAlex by title…')
  const response = await openAlex('?' + params, request)
  if (!Array.isArray(response?.results)) throw Error('Couldn’t search OpenAlex.')
  const exact = response.results.filter((row) => titleKey(row?.title) === titleKey(title))
  if (!exact.length) throw Error('No exact title match on OpenAlex.')
  const matched = matchRecords(exact, hint)
  const ids = new Set(matched.map((row) => doiId(row.doi)).filter(Boolean))
  if (ids.size === 1) onPublisher?.([...ids][0])
  return tryLocations(matched, cache, request, undefined, undefined, status, context, hint)
}

// The query contains the title alone. Compare names and dates locally to
// distinguish unrelated papers with the same title from publication versions.
function matchesCitation(firstAuthor, date, hint) {
  const expected = titleKey(hint?.author)
  const name = titleKey(firstAuthor)
  if (expected && name && !(' ' + name + ' ').includes(' ' + expected + ' ')) return false
  if (Number.isInteger(hint?.year) && Number.isInteger(date) && Math.abs(date - hint.year) > 2)
    return false
  return true
}

function matchRecords(exact, hint) {
  const byline = (row) =>
    Array.isArray(row.authorships) ? row.authorships.map((a) => titleKey(a?.author?.display_name)) : []
  const compatible = exact.filter((row) => matchesCitation(byline(row)[0], row.publication_year, hint))
  if (!compatible.length) throw Error('No matching authors or year.')
  if (exact.length === 1) return compatible
  // Require positive evidence to break a tie. Missing metadata must never
  // outweigh a known mismatch, or turn unrelated titles into a single work.
  const supported = compatible.filter(
    (row) =>
      hint?.author &&
      byline(row)[0] &&
      Number.isInteger(hint.year) &&
      Number.isInteger(row.publication_year),
  )
  if (supported.length === 1) return supported
  if (supported.length > 1) {
    // Distinct records may describe the same work. A shared, specific
    // persistent identifier or attachment is evidence across repositories.
    const identities = supported.map((row) => {
      const ids = new Set()
      const doi = doiId(row.doi)
      if (doi) ids.add('doi:' + doi.toLowerCase())
      for (const location of Array.isArray(row.locations) ? row.locations : []) {
        for (const address of [location?.landing_page_url, location?.pdf_url]) {
          const safe = publicURL(address)
          if (!safe) continue
          const item = publication(safe)
          if (item)
            ids.add(item.site + ':' + (item.site === 'arXiv' ? item.id.replace(/v\d+$/i, '') : item.id))
          else if (address === location?.pdf_url && new URL(safe).pathname !== '/') ids.add(safe)
        }
      }
      return ids
    })
    if ([...identities[0]].some((id) => identities.every((set) => set.has(id)))) return supported
    // A sparse catalogue entry may contain only the first surname.
    // Prefer records positively confirmed by a second named author.
    const second = titleKey(hint?.coauthor)
    const confirmed =
      second &&
      supported.filter((row) => (' ' + (byline(row)[1] || '') + ' ').includes(' ' + second + ' '))
    if (confirmed?.length === 1) return confirmed
    const signature = (row) => byline(row).slice(0, 2).join('|')
    const first = signature(supported[0])
    const years = supported.map((row) => row.publication_year)
    if (
      first.includes('|') &&
      !first.endsWith('|') &&
      supported.every((row) => signature(row) === first) &&
      Math.max(...years) - Math.min(...years) <= 2
    )
      return supported
  }
  throw new AmbiguousTitle('Several papers share this title.')
}

// Atom responses have a small fixed vocabulary. Interpret only the text
// of entry titles and arXiv IDs. No XML declarations, links or HTML from
// metadata are used to construct a download.
function arxivMatch(feed, title, hint) {
  const matches = new Set()
  for (const [, entry] of feed.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const name = entry.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1]
    const id = entry.match(/<id>\s*([^<\s]+)\s*<\/id>/i)?.[1]
    if (!name || !id) continue
    const decoded = name.replace(
      /&(amp|lt|gt|quot|apos);/g,
      (_, key) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[key],
    )
    const paper = publication(id)
    if (paper?.site !== 'arXiv' || titleKey(decoded) !== titleKey(title)) continue
    const author = entry.match(/<author\b[^>]*>\s*<name>([^<]*)<\/name>/i)?.[1]
    const date = Number(entry.match(/<published>\s*(\d{4})-/i)?.[1])
    if (!matchesCitation(author, date, hint)) continue
    matches.add(paper.id.replace(/v\d+$/i, ''))
  }
  if (matches.size !== 1) throw Error('Couldn’t identify a unique paper on arXiv.')
  return publication('https://arxiv.org/abs/' + [...matches][0])?.url
}

// Use one connection at a time for the arXiv API and space calls even
// when the user opens several references in quick succession.
let queue = Promise.resolve()
let nextQuery = 0
async function resolveTitle(title, cache, request = publicRequest, hint, status, context = {}) {
  if (!safeTitle(title, title)) throw Error('Enter the full title of the paper.')
  let publisherDOI, limit
  try {
    return await lookupTitle(
      title,
      cache,
      request,
      hint,
      (id) => {
        publisherDOI = id
      },
      status,
      context,
    )
  } catch (error) {
    context.signal?.throwIfAborted()
    if (error instanceof AmbiguousTitle || error.name === 'AbortError') throw error
    if (error instanceof IndexLimit) limit = error.limit
  }
  // Connected readers choose the next public source. The direct feed
  // remains available for a signed-out user without a web search service.
  if (context.web) {
    if (publisherDOI || limit) return { publisherDOI, limit }
    throw Error('No matching open copy in the catalogue.')
  }
  status?.(limit ? 'OpenAlex is busy. Waiting to try arXiv…' : 'Waiting to check arXiv…')
  const query = queue.then(async () => {
    const wait = nextQuery - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    const params = new URLSearchParams({
      search_query: 'ti:"' + title.trim().replaceAll('"', ' ') + '"',
      max_results: '5',
    })
    nextQuery = Date.now() + 3100
    status?.(limit ? 'OpenAlex is busy. Searching arXiv…' : 'Searching arXiv by title…')
    const feed = await metadata(
      'https://export.arxiv.org/api/query?' + params,
      'application/atom+xml',
      request,
    )
    return arxivMatch(feed, title, hint)
  })
  queue = query.then(
    () => {},
    () => {},
  )
  try {
    const url = await query
    const file = await fetchSource(url, cache, request, status)
    context.resolved?.({ url, title, version: 'preprint' }, [])
    return file
  } catch (error) {
    if (error.name === 'AbortError') throw error
    if (error instanceof IndexLimit && (!limit || error.limit.retryAt < limit.retryAt))
      limit = error.limit
    if (limit) return { publisherDOI, limit }
    if (publisherDOI) return { publisherDOI }
    throw error
  }
}
module.exports = {
  tryCopies,
  locationCopies,
  fetchSource,
  fetchPaper,
  valid,
  resolvePaper,
  lookupTitle,
  resolveTitle,
  arxivMatch,
}
