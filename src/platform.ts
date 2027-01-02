import type { PlanInput, Plan, AnswerInput, Answer, AuthorLookup, WebSource } from './researchTypes.ts'
import type { FolderNotes } from './folderNotes.ts'
import type { Source } from './paper.ts'
import type { OpenRequest } from './noteJump.ts'
export type LookupUpdate = { message: string; received?: number; total?: number }
export type IndexLimit = { service: 'OpenAlex' | 'arXiv'; retryAt: number }
export type Recent = { id: string; name: string }
export type LibraryIdentity = {
  title?: string
  doi?: string
  url?: string
  arxiv?: string
  author?: string
  year?: number
}
export type LibraryStatus = { available: boolean; connected: boolean; library?: string }
export type LibraryMatch = { id: string; title: string; library: string; reason: string }
export type AccountState = {
  status: 'checking' | 'signedOut' | 'pending' | 'signedIn' | 'signingOut'
  error?: string
}
interface Bridge {
  ledge?: {
    status: (id: string) => Promise<LibraryStatus | undefined>
    resolve: (
      hint: LibraryIdentity,
      from: string,
      noteIds?: string[],
    ) => Promise<{ source: Source; byTitle: boolean } | undefined>
    send: (
      id: string,
      payload: LibraryIdentity & {
        mode: 'reading' | 'save'
        sha256: string
        source?: { id: string; title: string; quote: string; page?: number; sha256?: string }
      },
    ) => Promise<'reading' | 'save'>
    related: (id: string, title: string, citations: LibraryIdentity[]) => Promise<LibraryMatch[]>
    open: (id: string) => Promise<Recent>
  }
  model?: {
    get: () => Promise<string>
    set: (id: string) => Promise<string>
  }
  account?: {
    state: () => Promise<AccountState>
    onChange: (fn: (state: AccountState) => void) => () => void
    login: () => Promise<AccountState>
    cancel: () => Promise<AccountState>
    logout: () => Promise<AccountState>
  }
  mac: boolean
  initial: () => Promise<OpenRequest | OpenRequest[] | null>
  exportNotes?: (title: string, markdown: string) => Promise<boolean>
  exportAnnotations?: (title: string, data: Uint8Array) => Promise<boolean>
  open: () => Promise<Source | null>
  openTabs?: () => Promise<Recent[]>
  closeWindow?: () => Promise<void>
  publication: (url: string | undefined, doi?: string, token?: string) => Promise<Source>
  onLookupProgress?: (fn: (update: LookupUpdate & { token: string }) => void) => () => void
  searchConcept?: (concept: string, token: string, modelId?: string) => Promise<WebSource[]>
  searchAuthor?: (
    author: AuthorLookup,
    token: string,
    publications?: boolean,
    modelId?: string,
  ) => Promise<WebSource[]>
  findPaper: (title: string, token: string, skipSite?: string, modelId?: string) => Promise<Source>
  cancelLookup: (token: string) => Promise<void>
  lookupTitle: (
    title: string,
    token: string,
    hint: { author?: string; coauthor?: string; year?: number },
  ) => Promise<Source | { publisherDOI?: string; limit?: IndexLimit }>
  folderNotes?: (id: string, hash: string) => Promise<Pick<FolderNotes, 'notes' | 'skipped'>>
  saveFolderNote?: (id: string, hash: string, change: unknown) => Promise<void>
  recent: () => Promise<Recent[]>
  read: (id: string) => Promise<Source>
  dropped: (f: File) => Promise<Source>
  registerFile?: (f: File) => Promise<Recent>
  onOpen: (f: (request: OpenRequest) => void) => () => void
  changed: (f: (id: string) => void) => () => void
  watch: (id: string, stamp: number) => Promise<void>
  unwatch?: (id: string) => Promise<void>
  command: (f: (command: string) => void) => () => void
  external: (url: string) => Promise<void>
  clear: (ids?: string[]) => Promise<void>
  planResearch: (request: PlanInput, token: string, modelId?: string) => Promise<Plan>
  answerResearch: (request: AnswerInput, token: string, modelId?: string) => Promise<Answer>
  onExplanationText?: (fn: (event: { token: string; text: string }) => void) => () => void
  prepareReader?: () => Promise<void>
  cancelResearch: (token: string) => Promise<void>
}
declare global {
  interface Window {
    paperPane?: Bridge
  }
}
export const native = window.paperPane
export const errText = (e: unknown) =>
  e instanceof Error
    ? e.message.replace(/^Error invoking remote method .*?: Error: /, '')
    : 'Could not open this document.'
export function stored<T>(k: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function save(k: string, data: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(data))
  } catch {
    console.warn('Could not save the reading position.')
  }
}
export async function load(id: string): Promise<Source> {
  if (id === 'guide') {
    const response = await fetch('./guide.pdf')
    if (!response.ok) throw Error('The interactive guide could not be loaded.')
    return { id: 'guide', name: 'Guide.pdf', data: new Uint8Array(await response.arrayBuffer()) }
  }
  if (!native) throw Error('Reopen this file from your computer.')
  return native.read(id)
}
export async function fromFile(file: File): Promise<Source> {
  if (native && /\.(pdf|html?)$/i.test(file.name)) return native.dropped(file)
  if (!file.name.toLowerCase().endsWith('.pdf')) throw Error('Choose a PDF or saved webpage.')
  const data = new Uint8Array(await file.arrayBuffer())
  const key = await crypto.subtle.digest('SHA-256', data)
  return {
    data,
    id: Array.from(new Uint8Array(key), (x) => x.toString(16).padStart(2, '0')).join(''),
    name: file.name,
  }
}
export function explain(e: unknown) {
  const err = errText(e)
  if (err.includes('ENOENT'))
    return 'That document moved or is unavailable. Open it again from your computer.'
  if (err.includes('EPERM') || err.includes('EACCES'))
    return 'PaperPane can’t read this document. Check the file permissions and try again.'
  return err
}
export const platformMac = native?.mac || /Mac/.test(navigator.platform)
export const mod = platformMac ? '⌘' : 'Ctrl+'
export const shiftMod = platformMac ? '⇧⌘' : 'Ctrl+Shift+'
export const device = platformMac ? 'Mac' : 'computer'
