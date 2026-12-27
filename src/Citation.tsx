import { ExternalLink, FolderOpen, LoaderCircle, RotateCw } from 'lucide-react'
import type { Target } from './Viewer'
import { native } from './platform'

export type CitationRequest = Target
export type Progress = {
  request: CitationRequest
  error?: string
  agent?: boolean
  titleLookup?: boolean
  publisherDOI?: string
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
    ? 'Terra is looking for an open copy…'
    : progress.titleLookup
      ? 'Looking up the paper by title…'
      : publisher
        ? 'Opening ' + publisher + '…'
        : to.doi
          ? 'Looking up the DOI…'
          : 'Finding the paper…'
  if (!error)
    return (
      <div className="citation-status loading" role="status">
        <LoaderCircle size={17} className="spinner" />
        <span>{status}</span>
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
