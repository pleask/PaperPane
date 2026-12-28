'use strict'
// Saved pages are data. Parse the original in an inert document and typeset
// fresh elements in an isolated, offline renderer with no Electron bridge.
// The resulting in-memory PDF gets the same selection, sidebar and notebook
// behaviour as a paper. Nothing is written alongside the original on open.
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
  "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'\"><title>Saved page</title><body></body>"

// This function runs only in the throwaway window. Never insert raw HTML,
// load remote assets, reuse attributes wholesale, or execute archived code.
async function typeset({ html, title, url, marks }) {
  const page = new DOMParser().parseFromString(html, 'text/html')
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const origin =
    page.querySelector('meta[name="paperledge-source"]')?.content ||
    url ||
    page.querySelector('link[rel="canonical"]')?.getAttribute('href')
  function safeURL(href) {
    if (!href || href.length > 4000) return ''
    try {
      const link = new URL(href, origin || undefined)
      if (
        !['http:', 'https:'].includes(link.protocol) ||
        link.username ||
        link.password ||
        link.hostname === 'paperpane.invalid'
      )
        return ''
      return link.href
    } catch {
      return ''
    }
  }
  const web = safeURL(origin)
  const heading = clean(
    title ||
      page.querySelector('meta[property="og:title"]')?.content ||
      page.title ||
      page.querySelector('h1')?.textContent ||
      'Saved page',
  ).slice(0, 500)
  document.title = heading
  const style = document.createElement('style')
  style.textContent = [
    '@page{size:letter;margin:17mm 20mm 19mm}',
    'body{margin:0;color:#28202c;font:12pt/1.5 Georgia,serif;overflow-wrap:anywhere}',
    'h1,h2,h3,h4,h5,h6{break-after:avoid;line-height:1.22;margin:1.2em 0 .52em;color:#392b42}',
    'h1{font-size:23pt;margin-top:8pt}h2{font-size:17pt}h3{font-size:14pt}',
    'p{margin:0 0 .8em}ul,ol{padding-inline-start:1.6em}li+li{margin-top:.3em}',
    'figure{margin:1em 0}figure, tr, img,pre,blockquote{break-inside:avoid}',
    'img{max-width:100%;max-height:8.8in;height:auto;object-fit:contain;vertical-align:middle}',
    'figure img{display:block;margin:0 auto}figcaption,small,caption{font-size:10pt;color:#554761}',
    'blockquote{padding-left:1em;border-left:2px solid #c1b1cc;margin:1em 0;color:#40364b}',
    'a{color:#694b86;text-decoration:underline;text-underline-offset:2px}',
    'pre,code{white-space:pre-wrap;font:10pt/1.5 Menlo,monospace}pre{background:#f6f4f7;padding:10pt}',
    'table{border-collapse:collapse;width:100%;font:9.8pt/1.4 -apple-system,sans-serif;margin:.8em 0}',
    'th,td{border:1px solid #dad2df;padding:4pt;text-align:left;vertical-align:top}',
    'hr{border:none;border-top:1px solid #ded7e1;margin:1em 0}',
    '.byline{font:10pt -apple-system,sans-serif;letter-spacing:.03em;color:#6b5677;margin-bottom:15pt}',
    '.marker{display:inline-block;height:2px;width:1px;margin-right:-1px;vertical-align:middle;overflow:hidden}',
  ].join('\n')
  document.head.append(style)
  // Resolve selectors against the untouched capture, before removing any
  // navigation or empty siblings that affect nth-child().
  const targets = new Map()
  for (const { key, selector } of marks) {
    try {
      const matches = page.querySelectorAll(selector)
      if (matches.length !== 1) continue
      const node = matches[0]
      if (!targets.has(node)) targets.set(node, [])
      targets.get(node).push(key)
    } catch {}
  }
  const containsMark = (el) => [...targets.keys()].some((t) => el.contains(t))
  const size = (el) => clean(el.textContent).length
  const candidates = [
    ...page.querySelectorAll(
      'article, main, [role="main"], #main-content, .post-content, .entry-content, .article-body',
    ),
  ].filter(
    (n) =>
      !n.closest('aside,nav,footer,template,[hidden]') &&
      [...targets.keys()].every((t) => n.contains(t)),
  )
  // A news page can contain many tiny article cards and one full story.
  // Do not reduce a paper or an entire thread to a single small card.
  const primary = candidates
    .filter((n) => n.matches('main,[role="main"],#main-content'))
    .sort((a, b) => size(b) - size(a))[0]
  const story = candidates
    .filter((n) => n.matches('article,.entry-content,.post-content,.article-body'))
    .sort((a, b) => size(b) - size(a))[0]
  const root =
    story && size(story) >= (primary ? size(primary) * 0.55 : 250) ? story : primary || page.body
  const top = root.querySelector('h1')
  const header = document.createElement('header')
  const date = page.querySelector('meta[name="paperledge-captured"]')?.content
  if (web || date) {
    const byline = document.createElement('div')
    byline.className = 'byline'
    byline.textContent = [
      'Saved page',
      web && new URL(web).hostname,
      /^\d{4}-\d\d-\d\dT/.test(date || '') && date.slice(0, 10),
    ]
      .filter(Boolean)
      .join('  ·  ')
    header.append(byline)
  }
  if (!top || !clean(top.textContent) || clean(root.textContent).indexOf(clean(top.textContent)) > 500) {
    const h = document.createElement('h1')
    h.textContent = heading
    header.append(h)
  }
  document.body.append(header)
  const omit = new Set(
    'script style link meta base template noscript iframe embed object video audio source track form input select button textarea option canvas applet frame frameset'.split(
      ' ',
    ),
  )
  const allow = new Set(
    'div span main article section header p br wbr h1 h2 h3 h4 h5 h6 hr strong b i em u s small sub sup mark kbd abbr q time cite del ins var bdi bdo blockquote code pre samp ruby rt rp ol ul li dl dt dd figure figcaption address table caption thead tbody tfoot tr th td a'.split(
      ' ',
    ),
  )
  const math = new Set(
    'math mrow mfrac mi mn mo ms mtext mspace msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mfenced mmultiscripts mpadded mstyle'.split(
      ' ',
    ),
  )
  const markers = (node, out) => {
    for (const key of targets.get(node) || []) {
      const a = document.createElement('a')
      a.href = 'https://paperpane.invalid/mark/' + key
      a.className = 'marker'
      a.textContent = '\u00a0'
      out.append(a)
    }
  }
  let count = 0
  function add(node, parent, depth) {
    if (depth > 200 || ++count > 200000) throw Error('Page too complex')
    if (node.nodeType === 3) {
      parent.append(document.createTextNode(node.data))
      return
    }
    if (node.nodeType !== 1) return
    const tag = node.localName
    if (omit.has(tag) || tag === 'annotation' || tag === 'annotation-xml') return
    if (
      node.matches(
        'nav,aside,footer,[role=navigation],[role=button],[role=dialog],[hidden],[inert],[aria-hidden=true],.cookie-banner,.sidebar,.share-buttons,.social-share,.advertisement',
      ) &&
      !containsMark(node)
    )
      return
    if (node.style?.display === 'none' && !containsMark(node)) return
    if (tag === 'img' || tag === 'svg') {
      markers(node, parent)
      const alt = clean(node.getAttribute('alt'))
      const img = document.createElement('img')
      if (tag === 'svg') {
        // An image context disables SVG script, external resources and links.
        if (node.querySelector('script,foreignObject,animate,set') || node.outerHTML.length > 2000000)
          return
        if ((node.width?.baseVal?.value || 0) < 36 && !node.closest('figure')) return
        img.src =
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(new XMLSerializer().serializeToString(node))
      } else {
        const src = node.getAttribute('src') || ''
        if (
          !/^data:image\/(jpeg|jpg|png|gif|webp|avif|svg\+xml)(;|,)/i.test(src) ||
          src.length > 20000000
        ) {
          if (alt && alt.length > 20) parent.append(alt)
          return
        }
        if (+node.getAttribute('width') > 0 && +node.getAttribute('width') < 3) return
        img.src = src
      }
      img.alt = alt
      const w = Number(node.getAttribute('width'))
      if (w > 0 && w < 680) img.width = w
      parent.append(img)
      return
    }
    let out = parent
    if (math.has(tag)) out = document.createElementNS('http://www.w3.org/1998/Math/MathML', tag)
    else if (allow.has(tag)) out = document.createElement(tag)
    if (out !== parent) {
      if (tag === 'a') {
        const dest = safeURL(node.getAttribute('href'))
        if (dest) out.setAttribute('href', dest)
      }
      for (const attr of ['colspan', 'rowspan', 'start', 'dir', 'lang']) {
        const val = node.getAttribute(attr)
        if (val && /^(?:\d{1,3}|[a-z-]{2,20})$/i.test(val)) out.setAttribute(attr, val)
      }
      for (const prop of [
        'text-align',
        'font-style',
        'font-weight',
        'text-decoration-line',
        'vertical-align',
        'white-space',
      ]) {
        const value = node.style?.getPropertyValue(prop)
        if (
          value &&
          /^(?:center|right|left|justify|italic|bold|[5-9]00|underline|line-through|sub|super|pre-wrap|pre-line)$/.test(
            value,
          )
        )
          out.style.setProperty(prop, value)
      }
      parent.append(out)
    }
    markers(node, out)
    for (const child of node.childNodes) add(child, out, depth + 1)
  }
  const article = document.createElement('article')
  add(root, article, 0)
  document.body.append(article)
  await Promise.all(
    [...document.images].map(async (img) => {
      try {
        await img.decode()
      } catch {
        img.replaceWith(img.alt || '')
      }
    }),
  )
  await document.fonts.ready
  return {
    title: heading,
    length: clean(article.textContent).length,
    images: document.images.length,
    placed: document.querySelectorAll('a.marker').length,
  }
}
async function printSnapshot(data, meta) {
  const win = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: 816,
    height: 1056,
    webPreferences: {
      session: isolated(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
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
          .filter((m) => m.selector)
          .map(({ selector, key }) => ({ key, selector })),
      }
      const result = await wc.executeJavaScript(
        '(' + typeset.toString() + ')(' + JSON.stringify(payload) + ')',
      )
      if (!result.length && !result.images) throw Error('Empty page')
      const bytes = await wc.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        generateTaggedPDF: true,
        generateDocumentOutline: true,
      })
      if (bytes.length > 350 * 1024 * 1024) throw Error('Too large')
      return { ...result, bytes }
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
module.exports = { printSnapshot }
