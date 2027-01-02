import { useEffect, useState } from 'react'
import { ArrowUpRight, Library, LibraryBig, BookPlus } from 'lucide-react'
import type { CitationRequest } from './Citation.tsx'
import { discoverySource } from './discovery.ts'
import { useLibrary } from './useLibrary.ts'
import type { Paper } from './paper.ts'
import { native, errText, type LibraryMatch, type LibraryStatus, type Recent } from './platform.ts'
import { directPaper } from './references.ts'
import { libraryIdentity } from './resolveCitation.ts'
import { Modal } from './widgets.tsx'
import './ledge.css'

type ActionProps = {
  status?: LibraryStatus
  book: Paper
  origin?: CitationRequest
  tell: (message: string) => void
  close?: () => void
}

export function LibraryAction({ status, book, origin, tell, close }: ActionProps) {
  const [pending, setPending] = useState(false)
  const sha256 = book.contentId
  const bridge = native?.ledge
  if (!sha256 || !bridge || !status?.available || book.web) return null
  const saved = !!status.library
  async function send() {
    setPending(true)
    close?.()
    try {
      const mode = await bridge!.send(book.id, {
        ...(origin && libraryIdentity(origin.to)),
        mode: saved ? 'reading' : 'save',
        sha256: sha256!,
        title: book.title,
        source: origin && discoverySource(origin),
      })
      tell(mode === 'save' ? 'Review this PDF in PaperLedge.' : 'Opening reading details in PaperLedge.')
    } catch (error) {
      tell(errText(error))
    } finally {
      setPending(false)
    }
  }
  return (
    <button
      disabled={pending}
      onClick={() => void send()}
      title={origin ? 'Include the citing sentence in your private reading details' : undefined}
    >
      {saved ? <Library size={14} /> : <BookPlus size={14} />}
      {pending
        ? 'Opening PaperLedge…'
        : saved
          ? origin
            ? 'In PaperLedge · ' + status.library
            : 'Reading in PaperLedge'
          : 'Save to PaperLedge…'}
      {saved && <ArrowUpRight size={13} />}
    </button>
  )
}

export function CitationLibrary({ book, origin, tell }: Pick<ActionProps, 'book' | 'origin' | 'tell'>) {
  const status = useLibrary(book)
  if (!status?.available) return null
  return (
    <div className="citation-library">
      <LibraryAction {...{ status, book, origin, tell }} />
    </div>
  )
}

export function LibrarySuggestions({
  book,
  open,
  close,
  choose,
  automatic,
  show,
}: {
  book: Paper
  open: boolean
  close: () => void
  choose: (doc: Recent) => void
  automatic: boolean
  show: () => void
}) {
  const [items, set] = useState<LibraryMatch[]>()
  const [error, fail] = useState('')
  const active = open || automatic
  useEffect(() => {
    if (!active || !native?.ledge) return
    let current = true
    const refresh = () => {
      const refs = book.places.filter((p) => p.kind === 'citation').map(libraryIdentity)
      for (const sheet of book.sheets) {
        if (refs.length >= 250) break
        for (const link of sheet.links) {
          const ref = link.url && directPaper(link.url)
          if (ref) refs.push(libraryIdentity(ref))
        }
      }
      void native!
        .ledge!.related(book.id, book.title, refs)
        .then((result) => {
          if (current) {
            set(result)
            fail('')
          }
        })
        .catch((e) => {
          if (current) fail(errText(e))
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [book, book.ready, active])
  async function select(id: string) {
    try {
      const doc = await native!.ledge!.open(id)
      close()
      choose(doc)
    } catch (e) {
      fail(errText(e))
    }
  }
  if (!open)
    return automatic && !!items?.length ? (
      <button className="related-library" onClick={show}>
        <LibraryBig size={14} /> Related in PaperLedge · {items.length}
      </button>
    ) : null
  return (
    <Modal title="Related papers in PaperLedge" onClose={close}>
      {!!error && <p role="alert">{error}</p>}
      {!error && !items && <p role="status">Checking connected libraries…</p>}
      {!error && !items?.length && items && (
        <p>No related papers found. Matches use citations, shared tags and title words.</p>
      )}
      <div className="library-results">
        {items?.map((item) => (
          <button key={item.id} onClick={() => void select(item.id)}>
            <span>
              {item.title}
              <small>
                {item.reason} · {item.library}
              </small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
    </Modal>
  )
}
