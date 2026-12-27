'use strict'
const fs = require('node:fs/promises')
const { version } = require('../package.json')
const { join } = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { publication, doiId, titleKey, safeTitle } = require('./publications.mjs')
const max = 64 * 1024 * 1024
const inflight = new Map()
let last = 0
const valid = (id) =>
  typeof id === 'string' && /^\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d{0,3})?$/.test(id)
async function fetchPaper(id, cache, request = fetch) {
  if (!valid(id)) throw Error('Invalid arXiv identifier.')
  return fetchSource('https://arxiv.org/pdf/' + id, cache, request)
}
// Only accept endpoints we can independently reconstruct. The URL in a PDF is never fetched verbatim.
async function fetchSource(url, cache, request = fetch, status) {
  const item = publication(url)
  if (!item || item.url !== url) throw Error('Unsupported paper link.')
  const { site, id } = item
  const name =
    site === 'arXiv' && valid(id)
      ? 'arXiv-' + id
      : site.replace(' ', '-') + '-' + createHash('sha256').update(url).digest('hex').slice(0, 24)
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
async function download({ url, site }, target, cache, request, status) {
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
  const data = await readPDF(url, site, request, status)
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
async function readPDF(url, site, request, status) {
  const idle = new AbortController()
  const deadline = AbortSignal.timeout(5 * 60 * 1000)
  const signal = AbortSignal.any([idle.signal, deadline])
  let timer
  function progress() {
    clearTimeout(timer)
    timer = setTimeout(() => idle.abort(), 30000)
  }
  progress()
  try {
    let response
    try {
      response = await request(url, {
        redirect: 'error',
        credentials: 'omit',
        signal,
        headers: {
          Accept: 'application/pdf, application/octet-stream',
          'User-Agent': `PaperPane/${version} (user-initiated PDF request)`,
        },
      })
    } catch {
      throw Error('Could not reach ' + site + '.')
    }
    if (!response.ok || !response.body)
      throw Error(site + ' did not provide a PDF (HTTP ' + response.status + ').')
    const pieces = []
    let length = 0,
      lastUpdate = 0
    const size = Number(response.headers?.get('content-length'))
    // Fetch may decode compression. Its content-length then counts different bytes.
    const total =
      !response.headers?.get('content-encoding') && size > 0 && size <= max ? size : undefined
    const message = 'Downloading from ' + site + '…'
    status(message, 0, total)
    progress()
    for await (const piece of response.body) {
      signal.throwIfAborted()
      if (!piece.length) continue
      progress()
      length += piece.length
      if (length > max) throw Error('This download exceeds 64 MB.')
      if (Date.now() - lastUpdate >= 250 || length === total) {
        status(message, length, total && length <= total ? total : undefined)
        lastUpdate = Date.now()
      }
      pieces.push(piece)
    }
    signal.throwIfAborted()
    return Buffer.concat(pieces)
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

// OpenAlex supplies candidate links only. Each still has to pass the same
// endpoint checks as a publisher link embedded in the original PDF.
async function tryLocations(records, cache, request, original, failed, status) {
  const candidates = new Set()
  for (const record of records) {
    if (!Array.isArray(record?.locations)) continue
    for (const location of record.locations) {
      for (const link of [location?.pdf_url, location?.landing_page_url]) {
        const item = publication(link)
        if (item && item.url !== original) candidates.add(item.url)
      }
    }
  }
  for (const candidate of [...candidates].slice(0, 2)) {
    try {
      return await fetchSource(candidate, cache, request, status)
    } catch (e) {
      failed = e
    }
  }
  throw failed || Error('OpenAlex has no supported open copy for this paper.')
}
async function resolvePaper(url, doi, cache, request = fetch, status) {
  if (url !== undefined && (!url || publication(url)?.url !== url))
    throw Error('Unsupported paper link.')
  if (doi !== undefined && (!doi || doiId(doi) !== doi)) throw Error('Invalid DOI.')
  let failed
  if (url) {
    try {
      return await fetchSource(url, cache, request, status)
    } catch (e) {
      failed = e
    }
  }
  if (!doi) throw failed || Error('Missing paper identifier.')
  status?.('Checking the DOI on OpenAlex…')
  const record = await openAlex(
    '/https://doi.org/' + doi + '?select=doi,locations,title',
    request,
  ).catch(() => null)
  if (doiId(record?.doi)?.toLowerCase() !== doi.toLowerCase())
    throw failed || Error('OpenAlex couldn’t identify this DOI.')
  return tryLocations([record], cache, request, url, failed, status)
}

class AmbiguousTitle extends Error {}

// Resolve a unique exact title. Confidence in the top search result alone is insufficient.
async function lookupTitle(title, cache, request = fetch, hint, onPublisher, status) {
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
  // A proceedings page and an arXiv copy may be distinct database records.
  // Prefer the open preprint, retaining the other locations as fallbacks.
  const locations = matched.flatMap((row) => (Array.isArray(row.locations) ? row.locations : []))
  const onArxiv = (l) => [l?.pdf_url, l?.landing_page_url].some((u) => publication(u)?.site === 'arXiv')
  locations.sort((a, b) => Number(onArxiv(b)) - Number(onArxiv(a)))
  return tryLocations([{ locations }], cache, request, undefined, undefined, status)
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
    // A preprint and proceedings entry sometimes abbreviate the names
    // differently but point to the very same arXiv record.
    const preprints = supported.map(
      (row) =>
        new Set(
          (Array.isArray(row.locations) ? row.locations : [])
            .flatMap((loc) => [loc?.landing_page_url, loc?.pdf_url])
            .map(publication)
            .filter((item) => item?.site === 'arXiv')
            .map((item) => item.id.replace(/v\d+$/i, '')),
        ),
    )
    if (preprints.every((ids) => ids.size === 1 && ids.has([...preprints[0]][0]))) return supported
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
async function resolveTitle(title, cache, request = fetch, hint, status) {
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
    )
  } catch (error) {
    if (error instanceof AmbiguousTitle || error.name === 'AbortError') throw error
    if (error instanceof IndexLimit) limit = error.limit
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
    return await fetchSource(await query, cache, request, status)
  } catch (error) {
    if (error.name === 'AbortError') throw error
    if (error instanceof IndexLimit && (!limit || error.limit.retryAt < limit.retryAt))
      limit = error.limit
    if (limit) return { publisherDOI, limit }
    if (publisherDOI) return { publisherDOI }
    throw error
  }
}
module.exports = { fetchSource, fetchPaper, valid, resolvePaper, lookupTitle, resolveTitle, arxivMatch }
