'use strict'
// Saved pages are untrusted data. Parse the original in an inert document
// inside an offline, sandboxed renderer with no Electron bridge. The reader
// only gets text and an allowlisted node tree, never the captured markup.
const { BrowserWindow, session } = require('electron')
let offline
function isolated() {
  if (offline) return offline
  offline = session.fromPartition('paperpane-snapshot', { cache: false })
  offline.setPermissionCheckHandler(() => false)
  offline.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  offline.on('will-download', (e) => e.preventDefault())
  offline.webRequest.onBeforeRequest((req, reply) => reply({ cancel: !req.url.startsWith('data:') }))
  return offline
}

const shell =
  "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'\"><title>Saved page</title>"

// Runs in the throwaway window. Do not attach any of the parsed nodes to
// its document, even temporarily, or copy arbitrary attributes or CSS.
async function extract({ html, title, url, marks }) {
  const page = new DOMParser().parseFromString(html, 'text/html')
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  function safeURL(href, base) {
    if (!href || href.length > 4096) return ''
    try {
      const link = new URL(href, base || undefined)
      if (
        !['http:', 'https:'].includes(link.protocol) ||
        link.username ||
        link.password ||
        link.hostname === 'paperpane.invalid' ||
        link.href.length > 4096
      )
        return ''
      return link.href
    } catch {
      return ''
    }
  }
  const web =
    safeURL(page.querySelector('meta[name="paperledge-source"]')?.content) ||
    safeURL(url) ||
    safeURL(page.querySelector('link[rel="canonical"]')?.getAttribute('href'))
  const date = page.querySelector('meta[name="paperledge-captured"]')?.content
  const captured =
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(date || '') &&
    Number.isFinite(Date.parse(date))
      ? date
      : undefined
  const current = web.split('#')[0]
  function destination(node) {
    const raw = node.getAttribute('href')?.trim()
    if (!raw || raw.length > 4096) return ''
    if (raw.startsWith('#')) return raw
    const href = safeURL(raw, web)
    // Some archivers expand fragment-only links to absolute URLs.
    return current && href.startsWith(current + '#') ? href.slice(current.length) : href
  }

  // Resolve Zotero selectors before pruning any nodes. Even a hidden
  // sibling may be significant to a selector using nth-child().
  const targets = new Map()
  for (const { key, selector } of marks) {
    try {
      const matches = page.querySelectorAll(selector)
      if (matches.length !== 1) continue
      const node = matches[0]
      if (!targets.has(node)) targets.set(node, new Set())
      targets.get(node).add(key)
    } catch {}
  }
  const preserve = new Set()
  function retain(node) {
    for (let n = node; n && !preserve.has(n); n = n.parentElement) preserve.add(n)
  }
  for (const node of targets.keys()) retain(node)
  const omit = new Set(
    'script style link meta base template noscript iframe embed object video audio source track form input select button textarea option canvas applet frame frameset annotation annotation-xml'.split(
      ' ',
    ),
  )
  const hidden =
    '[hidden],[inert],[aria-hidden=true],.cookie-banner,.share-buttons,.social-share,.advertisement'
  // The shell's CSP suppresses inline styles, even on detached documents.
  // Parse the declaration on a detached element to read safe properties.
  const declaration = document.createElement('span').style
  function inlineStyle(node) {
    const value = node.getAttribute('style')
    if (!value) return
    declaration.cssText = value
    return declaration
  }
  function excluded(node) {
    if (omit.has(node.localName) || node.matches(hidden)) return true
    if (
      !preserve.has(node) &&
      node.matches('nav,aside,footer,[role=navigation],[role=button],[role=dialog],.sidebar')
    )
      return true
    const style = inlineStyle(node)
    return style?.display === 'none' || style?.visibility === 'hidden'
  }
  const candidates = [
    ...page.querySelectorAll(
      'article, main, [role="main"], #main-content, .post-content, .entry-content, .article-body',
    ),
  ].filter((candidate) => {
    // Starting at an article must never bypass a hidden or excluded parent.
    for (let n = candidate; n; n = n.parentElement) if (excluded(n)) return false
    for (const t of targets.keys()) if (!candidate.contains(t)) return false
    return true
  })
  // A page can contain many article cards alongside the actual story.
  const size = (el) => clean(el.textContent).length
  const largest = (selector) => {
    let best,
      length = -1
    for (const n of candidates) {
      if (!n.matches(selector)) continue
      const count = size(n)
      if (count > length) {
        best = n
        length = count
      }
    }
    return best
  }
  const primary = largest('main,[role="main"],#main-content')
  const story = largest('article,.entry-content,.post-content,.article-body')
  let root =
    story && size(story) >= (primary ? size(primary) * 0.55 : 250) ? story : primary || page.body
  // A footnote can live outside the article, for example in an aside.
  // Keep the enclosing section and its fragment destination in that case.
  const named = new Map()
  for (const node of page.querySelectorAll('a[name]')) {
    if (!named.has(node.name)) named.set(node.name, node)
  }
  for (const node of root.querySelectorAll('a[href]')) {
    let fragment = destination(node)
    if (!fragment.startsWith('#') || fragment.length < 2) continue
    fragment = fragment.slice(1)
    try {
      fragment = decodeURIComponent(fragment)
    } catch {}
    const target = page.getElementById(fragment) || named.get(fragment)
    if (!target || !page.body.contains(target)) continue
    retain(target)
    while (!root.contains(target)) root = root.parentElement
  }

  const allow = new Set(
    'div span main article section header p br wbr h1 h2 h3 h4 h5 h6 hr strong b i em u s small sub sup mark kbd abbr q time cite del ins var bdi bdo blockquote code pre samp ruby rt rp ol ul li dl dt dd figure figcaption address table caption colgroup col thead tbody tfoot tr th td a math mrow mfrac mi mn mo ms mtext mspace msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mfenced mmultiscripts mpadded mstyle menclose mprescripts none'.split(
      ' ',
    ),
  )
  const styles = {
    'text-align': /^(?:center|right|left|justify|start|end)$/,
    'font-style': /^(?:italic|oblique)$/,
    'font-weight': /^(?:bold|[5-9]00)$/,
    'text-decoration-line': /^(?:underline|line-through)$/,
    'vertical-align': /^(?:top|bottom|middle|sub|super)$/,
    'white-space': /^(?:pre|pre-wrap|pre-line|break-spaces)$/,
  }
  function attributes(node, tag, attrs, style) {
    const keep = (name, allowed) => {
      const value = node.getAttribute(name)
      if (value && allowed.test(value)) attrs[name] = value
    }
    if (tag === 'a') {
      const href = destination(node)
      if (href) attrs.href = href
    }
    keep('dir', /^(ltr|rtl|auto)$/i)
    keep('lang', /^[a-z]{2,8}(?:-[a-z\d]{1,8}){0,5}$/i)
    if (tag === 'th' || tag === 'td') {
      keep('colspan', /^[1-9]\d{0,2}$/)
      keep('rowspan', /^\d{1,3}$/)
    }
    if (tag === 'ol') {
      keep('start', /^-?\d{1,9}$/)
      keep('type', /^[1aAiI]$/)
      if (node.hasAttribute('reversed')) attrs.reversed = ''
    }
    if (tag === 'li') keep('value', /^-?\d{1,9}$/)
    if (tag === 'math') keep('display', /^(block|inline)$/)
    if (style) {
      const rules = []
      for (const [prop, allowed] of Object.entries(styles)) {
        const value = style.getPropertyValue(prop)
        if (value && allowed.test(value)) rules.push(prop + ':' + value)
      }
      if (rules.length) attrs.style = rules.join(';')
    }
  }

  // Keep only embedded images. Rasterise vector graphics here so the
  // reader never receives SVG markup, links, scripts or event handlers.
  let pixels = 0
  async function image(node, alt) {
    let src = node.getAttribute('src') || ''
    if (node.localName === 'svg') {
      if (node.querySelector('script,foreignObject,animate,set') || node.outerHTML.length > 2000000)
        return
      src =
        'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(new XMLSerializer().serializeToString(node))
    }
    if (
      src.length > 20000000 ||
      !/^data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)(?:;charset=utf-8)?(?:;base64)?,/i.test(src)
    )
      return
    const img = new Image()
    img.src = src
    try {
      await img.decode()
      const w = img.naturalWidth,
        h = img.naturalHeight
      if (!w || !h || w * h > 32000000) return
      if (/^data:image\/svg\+xml/i.test(src)) {
        const canvas = document.createElement('canvas')
        const scale = Math.min(3, 2048 / Math.max(w, h))
        canvas.width = Math.ceil(w * scale)
        canvas.height = Math.ceil(h * scale)
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        src = canvas.toDataURL('image/png')
        if (src.length > 20000000) return
      }
      pixels += w * h
      if (pixels > 100000000) return
      const width = Number(node.getAttribute('width'))
      const attrs = { src, alt }
      if (Number.isInteger(width) && width > 0 && width <= 4096) attrs.width = String(width)
      return attrs
    } catch {
      // Broken images retain their alt text and any annotation anchor.
    }
  }

  let count = 0,
    imageCount = 0,
    readable = false,
    firstHeading = '',
    budget = 72 * 1024 * 1024
  function add(parent, tag, attrs, children) {
    const node = { tag }
    const values = Object.values(attrs)
    if (values.length) node.attrs = attrs
    if (children?.length) node.children = children
    for (const value of values) budget -= value.length
    if (budget < 0) throw Error('Page too large')
    parent.push(node)
  }
  async function walk(node, parent, depth) {
    if (depth > 200 || ++count > 200000) throw Error('Page too complex')
    if (node.nodeType === 3) {
      parent.push(node.data)
      if (!readable && /\S/.test(node.data)) readable = true
      return
    }
    if (node.nodeType !== 1 || excluded(node)) return
    const tag = node.localName
    const attrs = {}
    const keys = targets.get(node)
    if (keys) attrs['data-pp-marks'] = [...keys].join(' ')
    const anchors = new Set([node.id, tag === 'a' && node.getAttribute('name')])
    for (const id of anchors) {
      if (!id || id.length > 4096) continue
      if (attrs['data-pp-anchor']) add(parent, 'span', { 'data-pp-anchor': id })
      else attrs['data-pp-anchor'] = id
    }
    if (tag === 'img' || tag === 'svg') {
      const alt = clean(
        node.getAttribute('alt') ||
          node.getAttribute('aria-label') ||
          (tag === 'svg' ? node.querySelector('title')?.textContent : ''),
      ).slice(0, 4096)
      const width = Number(node.getAttribute('width'))
      const height = Number(node.getAttribute('height'))
      const tiny = (width > 0 && width < 3) || (height > 0 && height < 3)
      const media = !tiny && imageCount < 256 && (await image(node, alt))
      if (media) {
        imageCount++
        add(parent, 'img', { ...attrs, ...media })
      } else if (Object.keys(attrs).length || (alt && !tiny)) {
        if (alt && !tiny) readable = true
        add(parent, 'span', attrs, tiny ? [] : [alt])
      }
      return
    }
    if (!allow.has(tag)) {
      if (Object.keys(attrs).length) add(parent, 'span', attrs)
      for (const child of node.childNodes) await walk(child, parent, depth + 1)
      return
    }
    attributes(node, tag, attrs, inlineStyle(node))
    const children = []
    for (const child of node.childNodes) await walk(child, children, depth + 1)
    add(parent, tag, attrs, children)
    if (tag === 'h1' && !firstHeading) {
      const text = (list) =>
        list.map((n) => (typeof n === 'string' ? n : text(n.children || []))).join('')
      firstHeading = clean(text(children))
    }
  }
  const nodes = []
  await walk(root, nodes, 0)
  if (!readable && !imageCount) throw Error('Empty page')
  const heading = clean(
    title ||
      page.querySelector('meta[property="og:title"]')?.content ||
      page.title ||
      firstHeading ||
      'Saved page',
  ).slice(0, 500)
  if (!firstHeading) nodes.unshift({ tag: 'h1', children: [heading] })
  if (web || captured) {
    const source = ['Saved page', web && new URL(web).hostname, captured?.slice(0, 10)]
      .filter(Boolean)
      .join('  ·  ')
    nodes.unshift({ tag: 'div', attrs: { class: 'byline' }, children: [source] })
  }
  return {
    title: heading,
    json: JSON.stringify({ nodes, url: web || undefined, captured }),
  }
}

async function prepareSnapshot(data, meta) {
  if (meta?.restricted || meta?.empty) throw Error('This snapshot is unavailable.')
  if (data.length > 48 * 1024 * 1024) throw Error('Choose a webpage smaller than 48 MB.')
  const win = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: {
      session: isolated(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      disableDialogs: true,
      backgroundThrottling: false,
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  let timer
  try {
    const work = async () => {
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(shell))
      const payload = {
        html: data.toString('utf8'),
        title: meta?.title,
        url: meta?.url,
        marks: (meta?.marks || [])
          .filter(
            ({ key, selector }) =>
              typeof selector === 'string' && selector.length <= 2048 && /^[A-Z0-9]{8}$/.test(key),
          )
          .map(({ selector, key }) => ({ key, selector })),
      }
      const { title, json } = await wc.executeJavaScript(
        '(' + extract.toString() + ')(' + JSON.stringify(payload) + ')',
      )
      if (Buffer.byteLength(json) > 96 * 1024 * 1024) throw Error('Page too large')
      return { title, bytes: Buffer.from(json, 'utf8') }
    }
    return await Promise.race([
      work(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timeout')), 30000)
      }),
    ])
  } catch {
    throw Error(
      'Couldn’t prepare a readable copy of this snapshot. The original is still in the library.',
    )
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
  }
}
module.exports = { prepareSnapshot }
