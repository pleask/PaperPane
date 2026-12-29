import { ExternalLink, FolderOpen, LoaderCircle, RotateCw } from 'lucide-react'
import type { Target } from './Viewer'
import { native, type LookupUpdate } from './platform'
import { modelName } from './model.ts'
import { useState, useEffect } from 'react'

export type CitationRequest = Target
export type Progress = {
  request: CitationRequest
  error?: string
  started?: number
  status?: LookupUpdate
  agent?: boolean
  titleLookup?: boolean
  publisherDOI?: string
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
