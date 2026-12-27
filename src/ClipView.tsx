import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { Check, Copy, X } from 'lucide-react'
import { clipBounds, clipContinuations } from './clips.ts'
import type { Place, Rect } from './core.ts'
import type { Paper } from './paper.ts'
import './clip.css'

type Props = { book: Paper; to: Place; excerpt: string }
type Crop = { page: PDFPageProxy; box: Rect; aspect: number }

function cropOf(page: PDFPageProxy, box: Rect): Crop {
  const view = page.getViewport({ scale: 1 })
  const aspect = (view.width * box.w) / (view.height * box.h)
  if (!(aspect > 0 && Number.isFinite(aspect) && box.w > 0 && Number.isFinite(box.x + box.y)))
    throw Error('Invalid crop')
  return { page, box, aspect }
}

export function ClipView({ book, to, excerpt }: Props) {
  // Search hits carry the matched words in snippet. Their excerpt can be the original query.
  const text = 'snippet' in to && typeof to.snippet === 'string' ? to.snippet : excerpt
  return (
    <div className="clip-view">
      {to.kind === 'passage' ? (
        <Passage key={text} text={text} />
      ) : (
        <Picture
          key={[book.id, to.page, to.key, to.kind, to.x, to.y, JSON.stringify(to.regions)].join('/')}
          book={book}
          to={to}
        />
      )}
    </div>
  )
}

function Passage({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const quote = useRef<HTMLQuoteElement>(null)
  useEffect(() => {
    if (status === 'idle') return
    const timer = window.setTimeout(() => setStatus('idle'), 2000)
    return () => clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('copied')
    } catch {
      if (quote.current) window.getSelection()?.selectAllChildren(quote.current)
      setStatus('failed')
    }
  }
  if (!text) return <div className="clip-status">No text available for this selection.</div>
  const label = status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy manually' : 'Copy passage'
  return (
    <div className="clip-quote">
      <blockquote className="clip-passage" dir="auto" ref={quote}>
        {text}
      </blockquote>
      <button type="button" className="icon" aria-label={label} title={label} onClick={copy}>
        {status === 'copied' ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  )
}

function Picture({ book, to }: Pick<Props, 'book' | 'to'>) {
  const [crops, setCrops] = useState<Crop[]>([])
  const [failed, setFailed] = useState(false)
  // The parent may recreate the printed label on every scroll. The component key
  // identifies the target, so only new page text needs another geometry pass.
  const indexed = book.sheets[to.page]?.indexed
  useEffect(() => {
    let live = true
    async function locate() {
      if (to.kind === 'region') {
        if (!to.regions?.length) throw Error('Missing page coordinates')
        const segments = await Promise.all(
          to.regions.map(async ({ page, rect }) => cropOf(await book.pdf.getPage(page + 1), rect)),
        )
        if (live && !book.stopped) {
          setCrops(segments)
          setFailed(false)
        }
        return
      }
      const [page, box] = await Promise.all([book.pdf.getPage(to.page + 1), clipBounds(book, to)])
      if (!live || book.stopped) return
      const first = cropOf(page, box)
      setFailed(false)
      if (to.kind !== 'table') return setCrops([first])
      // Show the first page while checking for continuation marks on subsequent pages.
      setCrops((previous) => (previous.length ? previous : [first]))
      const more = await clipContinuations(book, to, box)
      if (!live || book.stopped) return
      const rest = await Promise.all(
        more.map(async ({ page, rect }) => cropOf(await book.pdf.getPage(page + 1), rect)),
      )
      if (live && !book.stopped) setCrops([first, ...rest])
    }
    void locate().catch(() => {
      if (live && !book.stopped) setFailed(true)
    })
    return () => {
      live = false
    }
  }, [book, indexed, book.ready])
  if (!crops.length)
    return (
      <div className="clip-status" role="status">
        {failed ? 'Couldn’t display this ' + to.kind + '.' : 'Loading…'}
      </div>
    )
  return (
    <>
      {crops.map((crop, i) => {
        const title = i ? to.label + ' continued, page ' + crop.page.pageNumber : to.label
        return (
          <Frame
            key={crop.page.pageNumber}
            crop={crop}
            title={title}
            description={i ? title : to.detail || title}
          />
        )
      })}
      {failed && to.kind === 'table' && (
        <div className="clip-status" role="status">
          Couldn’t load the rest of this table.
        </div>
      )}
    </>
  )
}

function Frame({ crop, title, description }: { crop: Crop; title: string; description: string }) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    element.showModal()
    return () => element.close()
  }, [open])
  function close() {
    // Let the browser restore focus to the trigger before React removes the dialog.
    dialog.current?.close()
    setOpen(false)
  }
  const label = 'Enlarge ' + title
  return (
    <>
      <button
        type="button"
        className="clip-image"
        aria-label={label}
        aria-description={description}
        title={label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Bitmap crop={crop} description={description} />
      </button>
      {open && (
        <dialog
          className="clip-dialog"
          ref={dialog}
          aria-label={title}
          onCancel={(e) => {
            e.preventDefault()
            close()
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close()
          }}
        >
          <button
            type="button"
            className="icon"
            aria-label="Close enlarged view"
            title="Close enlarged view"
            onClick={close}
          >
            <X size={18} />
          </button>
          <div
            className="clip-large"
            style={{ width: 'min(100%, (100dvh - 88px) * ' + crop.aspect + ' + 24px)' }}
          >
            <Bitmap crop={crop} description={description} />
          </div>
        </dialog>
      )}
    </>
  )
}

function Bitmap({ crop, description }: { crop: Crop; description: string }) {
  const root = useRef<HTMLSpanElement>(null)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const host = root.current!
    const { box, page, aspect } = crop
    const view = page.getViewport({ scale: 1 })
    let task: RenderTask | undefined,
      timer: number | undefined,
      lastWidth = 0

    async function draw(pixels: number) {
      const canvas = document.createElement('canvas')
      canvas.width = pixels
      canvas.height = Math.max(1, Math.round(pixels / aspect))
      const viewport = page.getViewport({ scale: canvas.width / (view.width * box.w) })
      // Translate the page into a crop-sized canvas. Correct for rounding at its bottom edge.
      const sy = canvas.height / (viewport.height * box.h)
      task = page.render({
        canvas,
        viewport,
        transform: [1, 0, 0, sy, -box.x * viewport.width, -box.y * viewport.height * sy],
      })
      await task.promise
      return canvas
    }

    let generation = 0
    function cancel() {
      generation++
      clearTimeout(timer)
      task?.cancel()
      task = undefined
    }

    function resize() {
      const width = host.getBoundingClientRect().width
      if (!width) return
      const pixels = Math.round(
        Math.min(
          width * Math.max(2, window.devicePixelRatio),
          8192,
          8192 * aspect,
          Math.sqrt(12e6 * aspect),
        ),
      )
      if (pixels === lastWidth) return
      lastWidth = pixels
      cancel()
      const current = generation
      // Keep the last complete image visible while the pane is being resized.
      timer = window.setTimeout(
        async () => {
          try {
            const canvas = await draw(pixels)
            if (current !== generation) return
            host.replaceChildren(canvas)
            setFailed(false)
          } catch {
            if (current === generation && !host.firstChild) setFailed(true)
          } finally {
            if (current === generation) task = undefined
          }
        },
        host.firstChild ? 85 : 0,
      )
    }

    const observer = new ResizeObserver(resize)
    // WebKit only accepts the CSS content box. resize() also measures
    // devicePixelRatio directly, so the same canvas stays sharp there.
    if ('devicePixelContentBoxSize' in ResizeObserverEntry.prototype)
      observer.observe(host, { box: 'device-pixel-content-box' })
    else observer.observe(host)
    window.addEventListener('resize', resize)
    resize()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
      cancel()
    }
  }, [crop])
  return (
    <span
      className="clip-bitmap"
      role="img"
      aria-label={description}
      style={{ aspectRatio: crop.aspect }}
    >
      <span ref={root} />
      {failed && <span className="clip-status">Couldn’t render this clip.</span>}
    </span>
  )
}
