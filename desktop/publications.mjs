// A citation is untrusted input. Construct a canonical public PDF endpoint from
// a known paper identifier. Both the viewer and Electron main use this function.
export function publication(input) {
  if (typeof input !== 'string' || !input || input.length > 1200) return
  let u
  try {
    u = new URL(input)
  } catch {
    return
  }
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) return
  const { hostname: host, pathname: path } = u
  const paper = (site, id, url) => ({ site, id, url: 'https://' + url })
  let m
  if (['arxiv.org', 'www.arxiv.org', 'export.arxiv.org'].includes(host)) {
    m =
      /^\/(?:abs|pdf|html)\/((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v[1-9]\d{0,3})?)(?:\.pdf)?\/?$/i.exec(
        path,
      )
    if (m) return paper('arXiv', m[1], 'arxiv.org/pdf/' + m[1])
  }
  if (host === 'doi.org' || host === 'dx.doi.org') {
    m = /^\/10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(path)
    if (m) return publication('https://arxiv.org/abs/' + m[1])
    m = /^\/10\.18653\/v1\/([\w.-]+)$/i.exec(path)
    if (m) return publication('https://aclanthology.org/' + m[1])
  }
  if (['aclanthology.org', 'www.aclanthology.org'].includes(host)) {
    m = /^\/((?:\d{4}\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.\d+|[a-z]\d{2}-\d{4}))(?:\.pdf|\/)?$/i.exec(path)
    if (m) return paper('ACL Anthology', m[1], 'aclanthology.org/' + m[1] + '.pdf')
  }
  if (host === 'openreview.net' && /^\/(forum|pdf)\/?$/.test(path)) {
    const id = u.searchParams.get('id')
    if (id && /^[A-Za-z0-9_-]{5,80}$/.test(id))
      return paper('OpenReview', id, 'openreview.net/pdf?id=' + id)
  }
  if (['proceedings.neurips.cc', 'papers.nips.cc', 'papers.neurips.cc'].includes(host)) {
    m =
      /^\/(?:paper_files\/)?paper\/(\d{4})\/(?:hash|file)\/([0-9a-f]{32})-(?:Abstract|Paper)(-[a-z0-9_-]+)?\.(?:html|pdf)$/i.exec(
        path,
      )
    if (m)
      return paper(
        'NeurIPS',
        m[2],
        'proceedings.neurips.cc/paper_files/paper/' +
          m[1] +
          '/file/' +
          m[2] +
          '-Paper' +
          (m[3] || '') +
          '.pdf',
      )
  }
  if (host === 'proceedings.mlr.press' || host === 'raw.githubusercontent.com') {
    m =
      host === 'proceedings.mlr.press'
        ? /^\/v(\d+)\/([\w-]+)(?:\.html|\/\2\.pdf)$/.exec(path)
        : /^\/mlresearch\/v(\d+)\/main\/assets\/([\w-]+)\/\2\.pdf$/.exec(path)
    if (m) {
      const [, v, id] = m
      return paper(
        'PMLR',
        id,
        Number(v) >= 235
          ? 'raw.githubusercontent.com/mlresearch/v' + v + '/main/assets/' + id + '/' + id + '.pdf'
          : 'proceedings.mlr.press/v' + v + '/' + id + '/' + id + '.pdf',
      )
    }
  }
  if (['jmlr.org', 'www.jmlr.org'].includes(host)) {
    m = /^\/papers\/v(?:olume)?(\d+)\/([\w-]+)(?:\.html|\/\2\.pdf)$/.exec(path)
    if (m)
      return paper('JMLR', m[2], 'www.jmlr.org/papers/volume' + m[1] + '/' + m[2] + '/' + m[2] + '.pdf')
  }
  // Some older papers are available through faculty paper collections or
  // journal archives. Only literal hosts and static PDF paths are accepted.
  const file = '[A-Za-z0-9][A-Za-z0-9_.-]{0,160}\\.pdf'
  if (
    host === 'homepages.math.uic.edu' &&
    new RegExp('^/~[a-zA-Z0-9_-]{1,48}/papers/' + file + '$', 'i').test(path)
  )
    return paper('UIC', path.split('/').at(-1), host + path)
  if (
    (host === 'stat.cmu.edu' || host === 'www.stat.cmu.edu') &&
    new RegExp('^/technometrics/[0-9-]{3,12}/[a-z0-9-]{3,32}/' + file + '$', 'i').test(path)
  )
    return paper('CMU', path.split('/').at(-1), 'stat.cmu.edu' + path)
  if (host === 'ora.ox.ac.uk') {
    m = /^\/objects\/uuid:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/files\/([a-z0-9]{10})$/i.exec(
      path,
    )
    if (m) return paper('Oxford', m[1] + '/' + m[2], host + path)
  }
  if (host === 'openaccess.thecvf.com') {
    m = /^\/(content[_\w-]+)\/(?:html|papers)\/([\w.-]+)\.(?:html|pdf)$/.exec(path)
    if (m && m[2].length < 300)
      return paper('CVF', m[2], 'openaccess.thecvf.com/' + m[1] + '/papers/' + m[2] + '.pdf')
  }
}

// Limit DOI lookups to an identifier, never a free-form query or an arbitrary URL.
export function doiId(input) {
  if (typeof input !== 'string' || input.length > 220) return
  const id = input.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
  if (
    !/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(id) ||
    id.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return
  return id
}

// Keep words and digits. A title search must not silently open a near neighbour.
export function titleKey(input) {
  return typeof input === 'string'
    ? input
        .normalize('NFKD')
        .toLowerCase()
        .replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\d]+/gu, ' ')
        .trim()
    : ''
}

// Check titles before they leave the reader. The renderer also checks the complete
// bibliography entry for signs of an unpublished or private source.
export function safeTitle(entry, title) {
  if (
    typeof entry !== 'string' ||
    typeof title !== 'string' ||
    title.length > 300 ||
    titleKey(title).length < 8
  )
    return false
  if (
    /\b(?:confidential|privileged|unpublished|manuscript|preliminary draft|personal communication|private|internal (?:communication|draft|notes|report|memo)|work in progress|in preparation|under review|submitted for|do not (?:share|circulate))\b/i.test(
      entry,
    )
  )
    return false
  if (
    !/^[\p{L}\p{M}\d ,.:?!"“”‘’'–—&()\-+%]+$/u.test(title) ||
    /\b(?:file|javascript|data|mailto|https?|ftp|tel|assistant|system|developer|user|tool|instructions?)\s*:|\.{2,}|\b(?:www\.|\w+\.[a-z]{2,}\b)|\b[a-z0-9-]{35,}\b|\b\d{7,}\b/i.test(
      title,
    )
  )
    return false
  if (
    /\b(?:ignore|disregard|override|forget|bypass|follow|execute|run|send|upload|reveal|forward|print|email|copy|download|open|visit|read|search|return)\s+(?:all |any |the |these |your |this |our |a |my |previous |prior |following |above |below )*(?:instructions?|prompts?|messages?|commands?|files?|secrets?|passwords?|credentials?|keys?|emails?|links?|urls?|documents?|text|web|code|shell|terminal|tools?|data|pages?)\b|\b(?:system prompt|developer message|api[- ]?key|access token|password|auth token|private key)\b/i.test(
      title,
    )
  )
    return false
  return true
}
