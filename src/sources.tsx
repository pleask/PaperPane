import { useId, useState, type ReactNode, type RefObject } from 'react'
import { ArrowUp, ChevronDown, Cpu, X } from 'lucide-react'
import type { Paper } from './paper.ts'
import type { Selected } from './Viewer.tsx'
import type { AskInput } from './researchTypes.ts'
import { mod, native, stored } from './platform.ts'
import { chooseModel, useModel } from './model.ts'
import models from '../desktop/models.json' with { type: 'json' }

export function ModelPicker({ menu, tell }: { menu?: boolean; tell: (message: string) => void }) {
  const model = useModel()
  if (!native?.model) return menu ? null : <span>{model.name}</span>
  const fullName = model.name + ' ' + model.version
  return (
    <span className="model-picker">
      {menu && (
        <>
          <Cpu size={15} aria-hidden="true" />
          <span aria-hidden="true">AI model</span>
        </>
      )}
      <span className="model-name" aria-hidden="true">
        {menu ? fullName : model.name} <ChevronDown size={13} />
      </span>
      <select
        aria-label="AI model"
        title={fullName + ' · Choose the AI model for all tabs'}
        value={model.id}
        onChange={(event) => chooseModel(event.currentTarget.value, tell)}
      >
        {models.map(({ id, name, version }) => (
          <option key={id} value={id}>
            {name} {version}
          </option>
        ))}
      </select>
    </span>
  )
}

export function AskComposer({
  book,
  suggestions,
  hasConversation,
  area,
  draft,
  updateDraft,
  context,
  tell,
  clear,
  submit,
}: {
  book: Paper
  suggestions: ReactNode
  hasConversation: boolean
  area: RefObject<HTMLTextAreaElement | null>
  context?: Pick<Selected, 'at' | 'book' | 'quote'>
  draft?: { text: string; follow: boolean }
  updateDraft: (text: string, follow: boolean) => void
  tell: (message: string) => void
  clear: () => void
  submit: (p: Paper, input: AskInput) => void
}) {
  const [question, setQuestion] = useState(draft?.text || '')
  const [follow, setFollow] = useState(draft?.follow ?? true)
  const note = useId()
  const selected = context?.quote.slice(0, 2400)
  const caption = selected || context?.at.label
  const source = context?.book ?? book
  const localOnly = !stored('lookUpWeb', true)
  const hint =
    'PaperPane uses your ChatGPT plan. OpenAI receives your question, earlier answers and relevant excerpts or images from the main PDF and sidebar. ' +
    (follow
      ? localOnly
        ? 'Only locally available cited papers are used.'
        : 'PaperPane can open cited papers and look up their titles online.'
      : 'Only the main paper and the material in your sidebar will be searched.')
  function ask() {
    const text = question.trim()
    if (!text) return
    submit(source, { question: text, follow, selected, anchor: context?.at })
    setQuestion('')
    updateDraft('', follow)
    clear()
    area.current?.focus({ preventScroll: true })
  }
  return (
    <form
      className="ask-form"
      aria-label="Ask about this paper"
      onSubmit={(e) => {
        e.preventDefault()
        ask()
      }}
    >
      <div className="ask-compose">
        {context && (
          <div className="ask-selection">
            <div>
              <strong>
                {context.book === book ? 'Selection' : source.title} · p. {context.at.page + 1}
              </strong>
              <blockquote title={caption}>{caption}</blockquote>
            </div>
            <button
              type="button"
              className="icon"
              aria-label="Remove selected text"
              title="Remove selected text"
              onClick={() => {
                clear()
                area.current?.focus({ preventScroll: true })
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="ask-input">
          <textarea
            ref={area}
            aria-label="Question"
            aria-describedby={note}
            aria-keyshortcuts="Meta+K Control+K"
            placeholder={
              context
                ? selected
                  ? 'Ask about this passage…'
                  : 'Ask about this selection…'
                : hasConversation
                  ? 'Ask a follow-up or a new question…'
                  : 'Ask about this paper…'
            }
            rows={1}
            maxLength={1400}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              updateDraft(e.target.value, follow)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (!e.repeat) ask()
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                e.currentTarget.blur()
              }
            }}
          />
          <button
            className="ask-send"
            aria-label="Ask"
            title="Ask (Enter) · Shift+Enter for a new line"
            type="submit"
            disabled={!question.trim()}
          >
            <ArrowUp size={17} />
          </button>
        </div>
        <div className="ask-actions">
          {suggestions}
          <label
            title={
              localOnly
                ? 'Look for locally available cited papers only'
                : 'Also look up cited papers by identifier or title online'
            }
          >
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => {
                setFollow(e.target.checked)
                updateDraft(question, e.target.checked)
              }}
            />
            Follow citations
          </label>
          <span className="ask-model" title={hint}>
            <ModelPicker tell={tell} />
            <kbd>{mod}K</kbd>
          </span>
          <span id={note} hidden>
            {hint}
          </span>
        </div>
      </div>
    </form>
  )
}
