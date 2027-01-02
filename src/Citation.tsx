import { ExternalLink, FolderOpen, LoaderCircle, RotateCw } from 'lucide-react'
import type { Target } from './Viewer'
import { native, type LookupUpdate } from './platform'
import type { VersionCheck } from './resolveCitation.ts'
import { approveLookup } from './references.ts'
import { currentModel, modelName } from './model.ts'
import { useRef, useState, useEffect } from 'react'

export type CitationRequest = Target
export type Progress = {
  request: CitationRequest
  error?: string
  started?: number
  status?: LookupUpdate
  agent?: boolean
  titleLookup?: boolean
  publisherDOI?: string
  review?: VersionCheck & { decide: (use: boolean) => void }
}

function elapsed(since: number) {
  return Math.max(0, Math.floor((Date.now() - since) / 1000))
}
function bytes(n: number) {
  return n < 1e6 ? Math.ceil(n / 1000) + ' KB' : (n / 1e6).toFixed(1) + ' MB'
}
function Activity({ started, status }: Pick<Progress, 'started' | 'status'>) {
  const [seconds, setSeconds] = useState(() => (started ? elapsed(started) : 0))
  useEffect(() => {
    if (!started) return
    setSeconds(elapsed(started))
    const timer = window.setInterval(() => setSeconds(elapsed(started)), 1000)
    return () => window.clearInterval(timer)
  }, [started])
  const { received, total } = status ?? {}
  const text = received ? bytes(received) + (total ? ' of ' + bytes(total) : '') : ''
  return (
    <>
      {text && <small>{text}</small>}
      {seconds >= 3 && <small aria-hidden="true">{seconds}s</small>}
      {!!total && <progress aria-label="PDF download" max={total} value={received ?? 0} />}
    </>
  )
}
function LookupReview({ to, retry }: { to: CitationRequest['to']; retry: () => void }) {
  const [draft, setDraft] = useState(to.paperTitle || '')
  const [info, setInfo] = useState('')
  const [busy, working] = useState(false)
  const current = useRef('')
  function stop() {
    if (current.current) void native?.cancelResearch(current.current)
    current.current = ''
  }
  useEffect(() => () => stop(), [])
  async function identify() {
    if (busy) {
      stop()
      working(false)
      return
    }
    const token = crypto.randomUUID()
    current.current = token
    working(true)
    setInfo('')
    try {
      const data = await native!.identifyReference!({ entry: to.detail! }, token, currentModel())
      if (token !== current.current) return
      setDraft(data.title)
      setInfo(
        [data.uncertain ? 'Uncertain match' : '', data.author, data.year, data.venue]
          .filter(Boolean)
          .join(' · '),
      )
    } catch (error) {
      if (current.current === token)
        setInfo(error instanceof Error ? error.message : 'Couldn’t identify the reference.')
    } finally {
      if (token === current.current) {
        working(false)
        current.current = ''
      }
    }
  }
  return (
    <details className="lookup-review">
      <summary>Review the title for a public search</summary>
      <blockquote>{to.detail}</blockquote>
      <button className="tlink" onClick={identify}>
        {busy ? 'Stop checking' : 'Identify with ' + modelName()}
      </button>
      <p>Only this entry goes to the reader. Check the title below before searching public sources.</p>
      {info && <p role="status">{info}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!approveLookup(to, draft)) {
            setInfo('This entry or title may be private. Choose a local PDF instead.')
            return
          }
          retry()
        }}
      >
        <input
          aria-label="Public lookup title"
          value={draft}
          maxLength={300}
          disabled={busy}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
        <button className="primary" disabled={!draft.trim() || busy}>
          Search for this title
        </button>
      </form>
    </details>
  )
}
export function CitationStatus({
  progress,
  retry,
  attach,
  external,
  stop,
}: {
  progress: Progress
  retry: () => void
  attach: () => void
  stop: () => void
  external: (url: string) => void
}) {
  const {
    request: { to },
    error,
  } = progress
  const publisher = to.publication?.site
  const doi = to.doi || progress.publisherDOI
  const landing = to.landing || (doi ? 'https://doi.org/' + doi : to.publication?.url)
  const status = progress.agent
    ? modelName() + ' is looking for an open copy…'
    : progress.titleLookup
      ? 'Searching OpenAlex by title…'
      : publisher
        ? 'Opening ' + publisher + '…'
        : to.doi
          ? 'Looking up the DOI…'
          : 'Finding the paper…'
  if (!error && progress.review) {
    const { title, url, heading, reason, decide } = progress.review
    const host = URL.canParse(url) ? new URL(url).hostname : 'Source'
    return (
      <section className="citation-status">
        <strong>Is this the version you want?</strong>
        {title !== to.paperTitle && <p>{title}</p>}
        <p role="status">{reason}</p>
        {heading && heading.toLowerCase() !== title.toLowerCase() && <blockquote>{heading}</blockquote>}
        <div className="lookup-links">
          <button className="primary" onClick={() => decide(true)}>
            Use this version
          </button>
          <button className="tlink" onClick={() => external(url)}>
            <ExternalLink size={13} />
            {host}
          </button>
          <button className="tlink" onClick={() => decide(false)}>
            Skip this copy
          </button>
          <button className="tlink" onClick={stop}>
            Cancel
          </button>
        </div>
      </section>
    )
  }
  if (!error)
    return (
      <div className="citation-status loading">
        <LoaderCircle size={17} className="spinner" />
        <div className="lookup-activity">
          <span role="status">{progress.status?.message || status}</span>
          <Activity started={progress.started} status={progress.status} />
        </div>
        <button className="tlink" onClick={stop}>
          Cancel
        </button>
      </div>
    )
  return (
    <section className="citation-status">
      <p role="status">{error}</p>
      {native?.identifyReference && to.detail && (
        <LookupReview key={to.key || to.detail} to={to} retry={retry} />
      )}
      {!native && to.detail && <blockquote>{to.detail}</blockquote>}
      <div className="lookup-links">
        <button className="primary" onClick={attach}>
          <FolderOpen size={14} />
          Choose a PDF…
        </button>
        {landing && (
          <button className="tlink" onClick={() => external(landing)}>
            <ExternalLink size={13} />
            Publisher
          </button>
        )}
        {native && (publisher || to.doi || progress.agent || to.paperTitle) && (
          <button className="tlink" onClick={retry}>
            <RotateCw size={13} />
            Retry
          </button>
        )}
      </div>
    </section>
  )
}
