import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Pencil, Search, X } from 'lucide-react'
import {
  citationCandidates,
  citationFindings,
  citationLocation,
  type Candidate,
  type CitationClick,
  type Finding,
} from './claimEvidence.ts'
import { currentModel, modelReady, useModel } from './model.ts'
import type { LinkedPlace } from './noteJump.ts'
import type { Paper } from './paper.ts'
import { native, save, stored } from './platform.ts'
import { Icon } from './widgets.tsx'
import './citation-evidence.css'

const preference = 'citationChecks'
const subscribed = (changed: () => void) => {
  window.addEventListener('storage', changed)
  window.addEventListener(preference, changed)
  return () => {
    window.removeEventListener('storage', changed)
    window.removeEventListener(preference, changed)
  }
}
export function automaticCitationModel() {
  const id = stored<string>(preference, '')
  return native?.checkCitation && id === currentModel() ? id : undefined
}
export function setAutomaticCitationModel(id = '') {
  save(preference, id)
  window.dispatchEvent(new Event(preference))
}
const consumed = new WeakSet<CitationClick>()

export type EvidenceContext = {
  click?: CitationClick
  connected: boolean
  visible: boolean
  indexed: (p: Paper) => Promise<void>
}
type SearchResult = {
  candidates: Candidate[]
  findings: Finding[]
  checked?: { id: string; model: string; count: number; mixed: boolean }
}
const labels = {
  supports: 'Possible support',
  qualifies: 'Qualification',
  conflicts: 'Possible conflict',
  inconclusive: 'Inconclusive',
}

export function CitationEvidence({
  book,
  reference,
  excerpt,
  preview,
  click,
  indexed,
  connected,
  visible,
}: EvidenceContext & {
  book: Paper
  reference: string
  excerpt: string
  preview: (to?: LinkedPlace) => void
}) {
  const model = useModel()
  const automatic = useSyncExternalStore(subscribed, automaticCitationModel)
  const [opened, open] = useState(false)
  const [claim, setClaim] = useState(click?.claim ?? excerpt.slice(0, 1200))
  const [draft, edit] = useState<string>()
  const [result, setResult] = useState<SearchResult>()
  const [index, select] = useState(0)
  const [notice, tell] = useState('')
  const [busy, progress] = useState('')
  const job = useRef<{ token?: string; model?: string; auto: boolean } | undefined>(undefined)
  const found = result?.findings[index]
  const location = useMemo(() => found && citationLocation(book, found), [book, found])
  const available = !!native?.checkCitation && connected

  function stop() {
    const token = job.current?.token
    job.current = undefined
    if (token) void native?.cancelResearch(token).catch(() => {})
  }
  function cancel() {
    stop()
    progress('')
    tell('Check stopped.')
  }
  function jump(to: number) {
    if (!result) return
    select(to)
    preview(citationLocation(book, result.findings[to]))
  }
  function display(next: SearchResult) {
    setResult(next)
    select(0)
    preview(next.findings.length ? citationLocation(book, next.findings[0]) : undefined)
  }
  async function search(value: string, action: 'local' | 'check' | 'auto') {
    stop()
    open(true)
    edit(undefined)
    setClaim(value)
    tell('')
    if (!value) {
      edit('')
      return
    }
    const modelId = action === 'local' ? undefined : model.id
    const request: NonNullable<typeof job.current> = { model: modelId, auto: action === 'auto' }
    job.current = request
    const active = () => job.current === request && !book.stopped
    progress('Searching this PDF…')
    try {
      if (!book.ready) await indexed(book)
      if (!active()) return
      const candidates = result && claim === value ? result.candidates : citationCandidates(book, value)
      const local = { candidates, findings: citationFindings(candidates, []) }
      if (!candidates.length) {
        display(local)
        tell(
          book.sheets.some((s) => s.rows.length)
            ? 'No matching passages. Try a more specific phrase.'
            : 'This PDF has no searchable text. Try a copy with a text layer.',
        )
        return
      }
      if (!modelId || !native?.checkCitation || !available) {
        display(local)
        return
      }
      if (!result) setResult(local)
      progress('Checking with ' + model.name + '…')
      await modelReady
      if (
        !active() ||
        currentModel() !== modelId ||
        (request.auto && automaticCitationModel() !== modelId)
      )
        return
      request.token = crypto.randomUUID()
      const matches = await native.checkCitation(
        {
          claim: value,
          reference: reference.slice(0, 100),
          passages: candidates.map((c) => c.sentences),
        },
        request.token,
        modelId,
      )
      if (!active()) return
      const relations = new Set(matches.map((m) => m.relation))
      const mixed =
        relations.has('supports') && (relations.has('qualifies') || relations.has('conflicts'))
      display({
        candidates,
        findings: citationFindings(candidates, matches),
        checked: { id: modelId, model: model.name, count: matches.length, mixed },
      })
    } catch {
      if (!active()) return
      tell(
        request.token
          ? 'Couldn’t check with ' + model.name + '. Local matches remain available.'
          : 'Couldn’t search this PDF.',
      )
    } finally {
      if (job.current === request) {
        job.current = undefined
        progress('')
      }
    }
  }

  useLayoutEffect(() => {
    if (click?.automatic && !consumed.has(click)) {
      consumed.add(click)
      if (visible && available && click.automatic === automatic) void search(click.claim, 'auto')
    }
    return () => {
      stop()
      preview()
    }
  }, [book, click])
  useLayoutEffect(() => {
    const pending = job.current
    if (
      pending &&
      (!visible ||
        (pending.model && (!available || pending.model !== model.id || (pending.auto && !automatic))))
    )
      cancel()
  }, [visible, available, model.id, automatic])

  if (!opened)
    return (
      <div className="citation-evidence">
        <button
          className="evidence-find"
          onClick={() => void search(claim, 'local')}
          title="Search the cited PDF locally"
        >
          <Search size={14} /> Find evidence
        </button>
        <span>{automatic && available ? 'Auto-check on · ' + model.name : 'Local search'}</span>
      </div>
    )
  const checked = result?.checked
  const hits = result?.findings.length ?? 0
  const count = result?.candidates.length ?? 0
  return (
    <div className="citation-evidence expanded" role="region" aria-label="Citation evidence">
      <div className="evidence-row">
        <strong>Citing text{click?.page != null && ' · p. ' + (click.page + 1)}</strong>
        <span className="flex" />
        {draft === undefined && (
          <Icon
            icon={Pencil}
            label="Edit claim"
            size={13}
            onClick={() => {
              stop()
              progress('')
              preview()
              edit(claim)
            }}
          />
        )}
        <Icon
          icon={X}
          label="Close evidence"
          size={15}
          onClick={() => {
            stop()
            open(false)
            progress('')
            preview()
            setResult(undefined)
          }}
        />
      </div>
      {draft !== undefined ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void search(draft.trim(), 'local')
          }}
        >
          <textarea
            aria-label="Claim to check"
            placeholder="Enter the claim from the citing paper"
            value={draft}
            maxLength={1200}
            onChange={(e) => edit(e.target.value)}
          />
          <button className="evidence-action" disabled={!draft.trim()}>
            Search locally
          </button>
        </form>
      ) : (
        <>
          <p className="evidence-claim" dir="auto">
            {claim}
          </p>
          {click?.grouped && <p>Grouped citation · This search covers only {reference}.</p>}
          <div role="status">
            {busy ||
              notice ||
              (checked &&
                (checked.count
                  ? checked.model +
                    ' checked ' +
                    count +
                    (count === 1 ? ' excerpt.' : ' excerpts.') +
                    (checked.mixed ? ' Evidence is mixed.' : '')
                  : 'Inconclusive · ' + checked.model + ' found no clear evidence in these passages.'))}
          </div>
          {found && !busy && (
            <div className="evidence-result" aria-live="polite" aria-atomic="true">
              <div className="evidence-row">
                <strong data-relation={found.relation}>
                  {found.relation ? labels[found.relation] : 'Local text match'}
                </strong>
                <button
                  className="evidence-page"
                  onClick={() => preview(location)}
                  title="Show in cited PDF"
                >
                  p. {found.page + 1}
                </button>
                <span className="flex" />
                {hits > 1 && (
                  <>
                    <Icon
                      label="Previous passage"
                      icon={ChevronLeft}
                      size={15}
                      onClick={() => jump((index + hits - 1) % hits)}
                    />
                    <span>
                      {index + 1} / {hits}
                    </span>
                    <Icon
                      label="Next passage"
                      icon={ChevronRight}
                      size={15}
                      onClick={() => jump((index + 1) % hits)}
                    />
                  </>
                )}
              </div>
              <p dir="auto" key={found.quote}>
                {found.quote}
              </p>
              {!location?.boxes && <span>Page only · No unique highlight for this text.</span>}
            </div>
          )}
          {busy ? (
            <button className="evidence-action" onClick={cancel}>
              Cancel check
            </button>
          ) : available && count > 0 && checked?.id !== model.id ? (
            <div className="evidence-row evidence-send">
              <button className="evidence-action" onClick={() => void search(claim, 'check')}>
                Check with {model.name}
              </button>
              <span>
                Sends the claim, citation label and {count === 1 ? '1 passage' : count + ' passages'}.
              </span>
            </div>
          ) : null}
        </>
      )}
      {native?.checkCitation && (available || automatic) && (
        <label title="On future clicks, send the claim, citation label and up to 12 passages from the cited PDF">
          <input
            type="checkbox"
            checked={!!automatic}
            onChange={(e) => setAutomaticCitationModel(e.target.checked ? model.id : '')}
          />
          <span>
            On citation clicks, send the claim, citation label and up to 12 passages to {model.name}.
          </span>
        </label>
      )}
    </div>
  )
}
