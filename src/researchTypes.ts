import type { Place } from './core.ts'

export type AuthorLookup = { name: string; field: string; mononym?: boolean }
export type WebSource = { url: string; title: string; host: string; text: string }
export type EvidenceItem = {
  web?: string
  id: string
  bookId: string
  source: string
  title: string
  to: Place
  text: string
  section?: Place
}
export type Finding = { heading: string; answer: string; evidence: string[] }
export type ResearchSource = {
  from?: string // the PDF containing this reference
  ref: Place
  status: 'queued' | 'searching' | 'ready' | 'unavailable'
  error?: string
  bookId?: string
  topic: string
}
export type Research = {
  question: string
  explain?: boolean
  anchor?: Place
  selected?: string
  mainId: string
  anchorBookId?: string
  follow: boolean
  web?: boolean
  status: 'working' | 'complete' | 'failed' | 'stopped'
  progress: string
  preview?: string
  summary?: string
  findings: Finding[]
  evidence: EvidenceItem[]
  sources: ResearchSource[]
  limitation?: string
}

export type AskInput = {
  anchorBookId?: string
  question: string
  selected?: string
  follow: boolean
  anchor?: Place
  explain?: boolean
}
export type ResearchText = {
  id: string // application assigned excerpt ID
  source: string // main, an open document (d) or a bibliography entry (r)
  page: number
  label: string
  section: string
  text: string
  refs: string[]
}
export type PlanSource = { id: string; name: string; title: string; context: string; from?: string }
export type OpenDocument = {
  id: string
  name: string
  title: string
  searchable: boolean
  web?: boolean
}
export type SidebarItem = {
  kind: string
  label: string
  question?: string
  answer?: string
  evidence: string[]
}
export type ReadingContext = {
  selectedFrom?: string
  documents?: OpenDocument[]
  sidebar?: SidebarItem[]
}
export type PlanInput = ReadingContext & {
  definition?: boolean
  allowWeb?: boolean
  gap?: string
  question: string
  selected?: string
  title: string
  outline: string[]
  evidence: ResearchText[]
  references: PlanSource[]
}
export type TargetQuery = { id: string; topic: string; query: string }
export type Plan = {
  query: string
  targets: TargetQuery[]
  backgroundTitle?: string
  webConcept?: string
}
export type AnswerInput = ReadingContext & {
  refine?: boolean
  allowAuthor?: boolean
  author?: AuthorLookup
  nearby?: PlanSource[]
  explain?: boolean
  question: string
  selected?: string
  title: string
  evidence: ResearchText[]
  sources: { id: string; name: string; title: string; topic: string; available: boolean }[]
  visuals: { id: string; data: Uint8Array }[]
}
export type Answer = {
  localQuery?: string
  needsSource?: boolean
  // An explicit null is an unresolved author. Other explanations omit this field.
  author?: AuthorLookup | null
  // A profile lacked evidence. Explicitly ambiguous names never request another search.
  retryAuthor?: boolean
  summary: string
  findings: Finding[]
  limitation: string
  lookup?: { id: string; query: string }
}
