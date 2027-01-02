import { useEffect, useState } from 'react'
import { ArrowUpRight, LoaderCircle, MessageCircleQuestion } from 'lucide-react'
import { device, native, type AccountState } from './platform.ts'
import { Modal } from './widgets.tsx'

export function useAccount() {
  const service = native?.account
  // Developer builds and browser fixtures already handle authentication
  // outside PaperPane. Only a bundled reader manages a separate account.
  const [state, set] = useState<AccountState>({ status: service ? 'checking' : 'signedIn' })
  useEffect(() => {
    if (!service) return
    let stale = false
    const off = service.onChange((s) => {
      stale = true
      set(s)
    })
    void service
      .state()
      .then((s) => {
        if (!stale) set(s)
      })
      .catch(() => {
        if (!stale) set({ status: 'signedOut', error: 'Couldn’t check your ChatGPT sign-in.' })
      })
    return () => {
      stale = true
      off()
    }
  }, [service])
  return state
}

export function ConnectButton({ state, show }: { state: AccountState; show: () => void }) {
  const busy = state.status === 'checking' || state.status === 'signingOut'
  const pending = state.status === 'pending'
  return (
    <button type="button" className="connect-chat" onClick={show} disabled={busy}>
      {busy || pending ? (
        <LoaderCircle className="spinner" size={20} />
      ) : (
        <MessageCircleQuestion size={21} />
      )}
      <span>
        <strong>
          {busy ? 'Checking your account…' : pending ? 'Finish signing in' : 'Sign in with ChatGPT'}
        </strong>
        <small>
          {state.error ? 'Check your account or try again' : 'Ask questions and explain selected text'}
        </small>
      </span>
      <ArrowUpRight size={16} />
    </button>
  )
}

type Props = {
  state: AccountState
  close: () => void
  providers?: () => void
  auto: boolean
  setAuto: (value: boolean) => void
}
export function AccountDialog({ state, close, auto, setAuto, providers }: Props) {
  const service = native?.account
  const [error, setError] = useState('')
  if (!service) return null
  const pending = state.status === 'pending'
  const connected = state.status === 'signedIn' || state.status === 'signingOut'
  const invoke = (action: () => Promise<AccountState>) => {
    setError('')
    void action().catch(() => setError('Please reopen PaperPane and try again.'))
  }
  function dismiss() {
    if (pending && service) invoke(service.cancel)
    close()
  }
  return (
    <Modal
      title={connected ? 'Your ChatGPT account' : pending ? 'Finish signing in' : 'Ask about your paper'}
      onClose={dismiss}
    >
      <div className="account-dialog">
        {pending ? (
          <p role="status">
            Complete sign-in in your browser, then come back to PaperPane. You can cancel here if the
            browser didn’t open.
          </p>
        ) : connected ? (
          <>
            <p>
              PaperPane is connected to ChatGPT on this {device}. Signing out stops active questions.
              Your saved answers stay with the papers you’ve read.
            </p>
          </>
        ) : (
          <>
            <p>
              Sign in through your browser to ask questions, explain a passage or compare papers. You can
              read and collect excerpts without an account.
            </p>
            <p>
              PaperPane includes Codex and uses your ChatGPT plan. OpenAI receives your question or
              selection, relevant text and images and, for follow-ups, earlier answers. PaperPane can
              look up papers by title and search the web for unfamiliar terms. Selecting an author can
              send their name and field to web search. Turn off web lookup in the document title menu to
              keep explanations within papers.
            </p>
          </>
        )}
        {!pending && (
          <label>
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            Explain text automatically when I select it
          </label>
        )}
        {(error || state.error) && (
          <p className="error" role="alert">
            {error || state.error}
          </p>
        )}
        <footer>
          {pending ? (
            <button onClick={dismiss}>Cancel sign-in</button>
          ) : connected ? (
            <>
              <button disabled={state.status === 'signingOut'} onClick={() => invoke(service.logout)}>
                Sign out
              </button>
              <button className="primary" onClick={dismiss}>
                Done
              </button>
            </>
          ) : (
            <>
              <button onClick={dismiss}>Keep reading</button>
              {providers && <button onClick={providers}>AI providers…</button>}
              <button
                className="primary"
                onClick={() => invoke(service.login)}
                disabled={state.status === 'checking'}
              >
                Sign in with ChatGPT <ArrowUpRight size={15} />
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  )
}
