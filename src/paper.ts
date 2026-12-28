import { generalNote, importedNote, type FolderNotes, type Imported } from './folderNotes.ts'
import { WebDocument } from './webDocument.ts'
import type { Note } from './notes.ts'
import { sectionHeadings } from './sections.ts'
import { clipBounds } from './clips.ts'
import { printedLabel } from './clipGeometry.ts'
import { locateFootnotes } from './footnotes.ts'
import { recoverAnchors } from './anchors.ts'
import { identifyCitations } from './references.ts'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  claim,
  citationLabel,
  clamp,
  footnoteKey,
  inOrder,
  makeRows,
  named,
  normal,
  pagePlace,
  PassageIndex,
  shorten,
  surrounding,
  type Sheet,
  type Place,
  type Rect,
  type Row,
} from './core.ts'
GlobalWorkerOptions.workerSrc = worker

export type Source = {
  id: string
  name: string
  data: Uint8Array
  contentId?: string
  stamp?: number
  localCopy?: boolean
  snapshot?: boolean
  title?: string
  folder?: FolderNotes
  imported?: Imported
  notice?: string
}
const base = (dir: string) => new URL('./' + dir + '/', document.baseURI).href
type RawDest = string | any[] | null
type Bookmarks = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>
function rect(view: ReturnType<PDFPageProxy['getViewport']>, bounds: number[]): Rect {
  const [a, b] = view.convertToViewportPoint(bounds[0], bounds[1]),
    [c, d] = view.convertToViewportPoint(bounds[2], bounds[3])
  return {
    x: Math.min(a, c) / view.width,
    y: Math.min(b, d) / view.height,
    w: Math.abs(c - a) / view.width,
    h: Math.abs(d - b) / view.height,
  }
}
const near = (a: Rect, b: Rect) =>
  a.x < b.x + b.w + 0.005 && b.x < a.x + a.w + 0.005 && a.y < b.y + b.h && b.y < a.y + a.h
const re = /\b(fig(?:ure)?\.?|tab(?:le)?\.?|appendix|section)\s+\(?([A-Z](?:\.\d+)*|\d+(?:\.\d+)*)\b/gi
const tag = (word: string, num: string) => word.slice(0, 2).toLowerCase() + ':' + num.toUpperCase()
const clean = (s: string) => normal(s).replace(/[\u0000-\u001f]/g, '')
const canOpen = (url: string) => /^https?:\/\//i.test(url)
export class Paper {
  id: string
  name: string
  title: string
  stamp: number
  contentId?: string
  localCopy: boolean
  snapshot: boolean
  folder?: FolderNotes
  notice?: string
  imported: Note[] = []
  private sourceNotes?: Imported
  web?: WebDocument
  private document?: PDFDocumentProxy
  get pdf() {
    if (!this.document) throw Error('This saved webpage has no PDF pages.')
    return this.document
  }
  sheets: Sheet[] = []
  outline: Place[] = []
  places: Place[] = []
  destinations = new Map<string, Place>()
  index?: PassageIndex
  private textReady!: () => void
  readonly firstPageIndexed = new Promise<void>((done) => {
    this.textReady = done
  })
  stopped = false
  ready = false
  private constructor(file: Source, pdf?: PDFDocumentProxy) {
    this.document = pdf
    this.id = file.id
    this.name = file.name
    this.title = file.title || file.name.replace(/\.(pdf|html?)$/i, '')
    this.snapshot = !!file.snapshot
    this.sourceNotes = file.imported
    this.folder = file.folder
    this.notice = file.notice
    this.stamp = file.stamp || 0
    this.contentId = file.contentId
    this.localCopy = Boolean(file.localCopy)
  }
  static async open(file: Source) {
    if (file.snapshot) {
      const book = new Paper(file)
      const web = new WebDocument(file.data)
      book.web = web
      book.sheets = [web.sheet]
      book.outline = web.outline
      book.places = [...web.outline, ...web.citations].sort(inOrder)
      book.destinations = new Map(web.anchors)
      for (const heading of web.outline) if (heading.key) book.destinations.set(heading.key, heading)
      return book
    }
    const task = getDocument({
      data: file.data,
      standardFontDataUrl: base('standard_fonts'),
      cMapUrl: base('cmaps'),
      cMapPacked: true,
      wasmUrl: base('wasm'),
      iccUrl: base('iccs'),
      useWorkerFetch: true,
      verbosity: 0,
    })
    task.onPassword = () => {
      void task.destroy()
    }
    let pdf: PDFDocumentProxy
    try {
      pdf = await task.promise
    } catch (e) {
      if (task.destroyed) throw Error('Unlock this PDF before opening it in PaperPane.')
      throw e
    }
    const book = new Paper(file, pdf)
    const [first, meta, labels] = await Promise.all([
      pdf.getPage(1),
      pdf.getMetadata().catch(() => null),
      pdf.getPageLabels().catch(() => null),
    ])
    const title = (meta?.info as { Title?: string })?.Title
    if (typeof title === 'string' && title.trim() && !/untitled|^microsoft word/i.test(title))
      book.title = shorten(clean(title), 260)
    const { width, height } = first.getViewport({ scale: 1 })
    book.sheets = Array.from({ length: pdf.numPages }, (_, i) => ({
      width,
      height,
      rows: [],
      links: [],
      indexed: false,
      label: labels?.[i] || String(i + 1),
    }))
    return book
  }
  async close() {
    this.stopped = true
    this.textReady()
    await this.document?.loadingTask.destroy().catch(() => {})
  }
  async resolve(dest: RawDest): Promise<Place | undefined> {
    if (!dest) return
    if (typeof dest === 'string' && this.destinations.has(dest)) return this.destinations.get(dest)
    if (this.web) return
    const raw = typeof dest === 'string' ? await this.pdf.getDestination(dest) : dest
    if (!Array.isArray(raw) || !raw.length) return
    const page =
      typeof raw[0] === 'number'
        ? raw[0]
        : (this.pdf.cachedPageNumber(raw[0]) ?? (await this.pdf.getPageIndex(raw[0])) + 1) - 1
    if (!this.sheets[page] || this.stopped) return
    const v = (await this.pdf.getPage(page + 1)).getViewport({ scale: 1 })
    const mode = raw[1]?.name
    const top =
      mode === 'XYZ'
        ? raw[3]
        : mode === 'FitR'
          ? raw[5]
          : ['FitH', 'FitBH'].includes(mode)
            ? raw[2]
            : null
    const y = Number.isFinite(top)
      ? clamp(v.convertToViewportPoint(Number(raw[2]) || 0, top)[1] / v.height)
      : 0
    const place = typeof dest === 'string' ? named(dest, page, y) : pagePlace(page, y)
    if (mode === 'XYZ' && Number.isFinite(raw[2]))
      place.x = clamp(v.convertToViewportPoint(raw[2], top || 0)[0] / v.width)
    if (typeof dest === 'string') this.destinations.set(dest, place)
    return place
  }
  async scan(onUpdate: () => void) {
    try {
      if (this.stopped) return
      const general = generalNote(this, this.sourceNotes?.general)
      if (general) this.imported.push(general)
      if (this.web) {
        for (const mark of this.sourceNotes?.marks ?? []) {
          const boxes = this.web.locate(mark.quote, mark.key)
          if (!boxes) continue
          const note = importedNote(this, mark, 0, boxes)
          if (note) this.imported.push(note)
        }
      } else {
        await this.scanDocument(onUpdate)
        if (this.stopped) return
        this.enrich()
      }
      this.unplacedNotes()
      this.index = new PassageIndex(this.sheets)
      this.ready = true
      onUpdate()
    } finally {
      this.textReady()
    }
  }
  private async scanDocument(onUpdate: () => void) {
    const [dests, outline] = await Promise.all([
      this.pdf.getDestinations().catch(() => new Map()),
      this.pdf.getOutline().catch(() => null),
    ])
    if (this.stopped) return
    // Resolve only navigation anchors here. Many TeX PDFs also define thousands of irrelevant keys.
    const keys = [...dests.keys()]
      .filter(
        (k) =>
          footnoteKey.test(k) ||
          /^(?:fig|tab|section\.|chapter\.|(?:sub)+section\.|appendix\.|equation\.|cite\.|bib|ref-)/i.test(
            k,
          ),
      )
      .slice(0, 3500)
    for (let j = 0; j < keys.length; j += 48) {
      if (this.stopped) return
      await Promise.all(
        keys.slice(j, j + 48).map(async (key) => {
          const t = await this.resolve(dests.get(key)).catch(() => undefined)
          if (t) this.destinations.set(key, { ...named(key, t.page, t.y), x: t.x })
        }),
      )
    }
    const walk = async (nodes: Bookmarks, depth = 0) => {
      if (depth > 10 || this.stopped) return
      for (const node of nodes) {
        const to = await this.resolve(node.dest).catch(() => undefined)
        if (to) {
          if (to.kind === 'page') to.kind = 'section'
          to.depth = depth
          if (to.kind === 'appendix' || to.key?.startsWith('subsection.')) to.detail = clean(node.title)
          else to.label = clean(node.title) || to.label
          this.outline.push(to)
        }
        if (node.items?.length) await walk(node.items, depth + 1)
      }
    }
    if (outline) await walk(outline)
    this.places = [...new Set([...this.destinations.values(), ...this.outline])].sort(inOrder)
    for (let n = 0; n < this.sheets.length; n += 5) {
      if (this.stopped) return
      await Promise.all(
        this.sheets.slice(n, n + 5).map((sheet, i) =>
          this.pageIndex(n + i, sheet).catch(() => {
            sheet.indexed = true
          }),
        ),
      )
      locateFootnotes(this.sheets, this.sheets.slice(n, n + 5))
      if (n === 0) this.textReady()
      onUpdate()
      if (n % 20 === 0) await new Promise((res) => setTimeout(res, 0))
    }
    if (this.stopped) return
    if (
      !this.outline.length &&
      !this.places.some((t) => t.kind === 'section' || t.kind === 'appendix')
    ) {
      this.outline = sectionHeadings(this)
      this.places.push(...this.outline)
      for (const heading of this.outline) if (heading.key) this.destinations.set(heading.key, heading)
    }
    locateFootnotes(this.sheets)
    // A link with a footnote-like name but no identifiable note should
    // still open its original destination on scans and unusual layouts.
    for (const to of this.destinations.values()) {
      if (to.kind === 'footnote' && !to.regions) Object.assign(to, pagePlace(to.page, to.y))
    }
  }
  private unplacedNotes() {
    // Preserve comments whose selectors no longer resolve, without guessing
    // a page or placing an annotation beside the wrong paragraph.
    if (this.sourceNotes) {
      const ids = new Set(this.imported.map((note) => note.id))
      for (const mark of this.sourceNotes.marks) {
        const id = 'zotero/' + this.id + '/' + mark.key
        if (ids.has(id)) continue
        const note = generalNote(this, {
          author: mark.author,
          created: mark.created,
          text: mark.text || mark.quote || 'This marker has no comment.',
        })
        if (note) {
          note.id = id
          note.to.label = 'Original position unavailable'
          this.imported.push(note)
        }
      }
      this.sourceNotes = undefined
    }
  }
  private async pageIndex(n: number, sheet: Sheet) {
    const p = await this.pdf.getPage(n + 1),
      v = p.getViewport({ scale: 1 })
    sheet.width = v.width
    sheet.height = v.height
    const [content, ann] = await Promise.all([
      p.getTextContent().catch(() => ({ items: [] })),
      p.getAnnotations({ intent: 'display' }).catch(() => []),
    ])
    if (this.sourceNotes?.marks.length) {
      for (const mark of this.sourceNotes.marks) {
        const bounds = mark.page === n ? mark.rects : undefined
        if (!bounds?.length) continue
        const note = importedNote(
          this,
          mark,
          n,
          bounds.map((b) => rect(v, b)),
        )
        if (note && !this.imported.some((x) => x.id === note.id)) this.imported.push(note)
      }
    }
    const words: Row[] = []
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const [, , c, d, e, f] = item.transform
      const h = Math.hypot(c, d) || item.height || 10
      const r = rect(v, [e, f - h * 0.18, e + item.width, f + 0.83 * h])
      words.push({ ...r, text: item.str })
    }
    sheet.rows = makeRows(words)
    const links = await Promise.all(
      ann
        .filter(
          (a) => a.subtype === 'Link' && a.rect && !a.url?.startsWith('https://paperpane.invalid/mark/'),
        )
        .slice(0, 1800)
        .map(async (a) => {
          const r = rect(v, a.rect)
          const excerpt = surrounding(sheet.rows, r)
          const to = await this.resolve(a.dest).catch(() => undefined)
          if (to?.kind === 'citation' && to.label === 'Reference')
            to.label = citationLabel(to.key || '', excerpt) || to.label
          if (to)
            return { rect: r, to, excerpt: to.kind === 'citation' ? claim(excerpt, to.label) : excerpt }
          if (typeof a.url === 'string' && canOpen(a.url)) return { rect: r, url: a.url, excerpt }
        }),
    )
    for (const l of links) if (l) sheet.links.push(l)
    sheet.indexed = true
  }
  private enrich() {
    const targets = new Map<string, Place>()
    for (const t of this.places) {
      const sheet = this.sheets[t.page]
      if (!sheet || t.kind === 'footnote') continue
      const nearRows = sheet.rows.filter((r) => r.y >= t.y - 0.013 && r.y < t.y + 0.065)
      if (!t.detail) t.detail = shorten(nearRows.map((r) => r.text).join(' '), 164)
      if (t.kind === 'section' && !t.label.startsWith('Section ')) t.detail = ''
      if (t.kind === 'figure' || t.kind === 'table') {
        const pattern =
          t.kind === 'figure'
            ? /^fig(?:ure)?\.?\s+(?:[A-Z]\.?\d*|\d+)[.:]?\s*/i
            : /^table\s+(?:[A-Z]\.?\d*|\d+)[.:]?\s*/i
        const row = sheet.rows.find((r) => pattern.test(r.text) && Math.abs(r.y - t.y) < 0.038)
        if (row) t.detail = shorten(row.text.replace(pattern, ''), 140)
        else if (t.detail && t.detail.toUpperCase() === t.detail) t.detail = ''
      }
      if (
        t.kind === 'section' &&
        nearRows.length &&
        t.label.startsWith('Section ') &&
        t.detail?.includes(nearRows[0].text)
      )
        t.detail = nearRows[0].text.replace(/^[\d.]+\s+/, '')
      const clip = ['equation', 'figure', 'table'].includes(t.kind)
        ? printedLabel(sheet.rows, t)
        : undefined
      if (clip) {
        t.label = clip.label
        if (clip.detail) t.detail = clip.detail
      }
      const no = clip?.label.split(' ').at(-1) ?? t.key?.split('.').slice(1).join('.')
      if (no && t.kind !== 'citation') targets.set(tag(t.kind, no), t)
    }
    recoverAnchors(this.places, this.sheets)
    identifyCitations(this.places, this.sheets)
    // Fallback only for unambiguous, caption-like anchors in otherwise unlinked PDFs.
    const inferred = new Map<string, Place | null>()
    this.sheets.forEach((s, page) => {
      for (const r of s.rows) {
        const m =
          /^(Figure|Fig\.|Table|Appendix|Section)\s+([A-Z](?:\.\d+)*|\d+(?:\.\d+)*)(?=[:.](?:\s|$)|\s+[—–]|$)/i.exec(
            r.text,
          )
        if (!m) continue
        const k = tag(m[1], m[2])
        if (targets.has(k)) continue
        const t = named(m[1].toLowerCase().replace('.', '') + '.' + m[2], page, r.y)
        t.detail = shorten(r.text, 164)
        inferred.set(k, inferred.has(k) ? null : t)
      }
    })
    for (const [k, t] of inferred)
      if (t) {
        targets.set(k, t)
        this.places.push(t)
      }
    for (const [page, s] of this.sheets.entries()) {
      for (const r of s.rows) {
        for (const m of r.text.matchAll(re)) {
          const to = targets.get(tag(m[1], m[2]))
          if (!to || (to.page === page && Math.abs(to.y - r.y) < 0.025)) continue
          const candidate = {
            ...r,
            x: r.x + (r.w * m.index) / r.text.length,
            w: (r.w * m[0].length) / r.text.length,
          }
          if (
            s.links.some(
              (l) => near(l.rect, candidate) || (l.to === to && Math.abs(l.rect.y - r.y) < 0.009),
            )
          )
            continue
          s.links.push({ rect: candidate, to, excerpt: surrounding(s.rows, candidate), guessed: true })
        }
      }
    }
    this.places.sort(inOrder)
    if (!this.outline.length)
      this.outline = this.places.filter((t) => ['appendix', 'section'].includes(t.kind))
  }
  // In many LaTeX papers the figure destination lands on the caption below the artwork.
  async frame(to: Place): Promise<number> {
    if (this.web) return to.y
    if (['table', 'figure', 'equation'].includes(to.kind) && this.sheets[to.page]?.indexed) {
      const { y } = await clipBounds(this, to)
      return Math.max(0, y - 0.01)
    }
    return Math.max(0, to.y - 0.022)
  }
}
