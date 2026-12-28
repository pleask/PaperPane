import type { KeyboardEvent, RefObject } from 'react'
import { Bold, Italic, List, ListChecks, Code, Heading2, Eye, PencilLine } from 'lucide-react'
import { Icon } from './widgets.tsx'
import { shorten } from './core.ts'
import { checkTask, taskPattern } from './notes.ts'
import { mod } from './platform.ts'

// Markdown is data. Never insert markup or load remote links or images
// pasted into a private note.
function inline(value: string) {
  return value
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g)
    .map((word, i) =>
      i % 2 === 0 ? (
        word
      ) : word.startsWith('**') ? (
        <strong key={i}>{word.slice(2, -2)}</strong>
      ) : word.startsWith('`') ? (
        <code key={i}>{word.slice(1, -1)}</code>
      ) : (
        <em key={i}>{word.slice(1, -1)}</em>
      ),
    )
}
export function NoteText({
  value,
  change,
  compact,
}: {
  value: string
  change?: (value: string) => void
  compact?: boolean
}) {
  // Shorten only the displayed preview. Toggle tasks in the complete original,
  // preserving every character beyond the last visible line.
  const lines = (compact ? shorten(value, 950) : value).split('\n')
  return (
    <div className="note-text">
      {lines.map((line, i) => {
        const task = taskPattern.exec(line)
        if (task)
          return (
            <label key={i} className="note-task">
              <input
                type="checkbox"
                checked={task[2] !== ' '}
                disabled={!change}
                onChange={() => change?.(checkTask(value, i))}
              />
              <span>{inline(task[3])}</span>
            </label>
          )
        const heading = /^#{1,4}\s+(.+)$/.exec(line)
        if (heading) return <h4 key={i}>{inline(heading[1])}</h4>
        if (/^[-*]\s+/.test(line))
          return (
            <div className="note-bullet" key={i}>
              {inline(line.slice(2))}
            </div>
          )
        if (/^>\s/.test(line)) return <blockquote key={i}>{inline(line.slice(2))}</blockquote>
        return <div key={i}>{line ? inline(line) : <br />}</div>
      })}
    </div>
  )
}

export function NoteField({
  area,
  value,
  change,
  done,
  preview,
  toggle,
}: {
  value: string
  change: (text: string) => void
  done: () => void
  preview: boolean
  toggle: () => void
  area: RefObject<HTMLTextAreaElement | null>
}) {
  function insert(start: number, end: number, text: string, from: number, to = from) {
    const input = area.current
    if (!input) return
    input.focus()
    input.setSelectionRange(start, end)
    // insertText preserves the system editor's undo/redo history.
    if (!document.execCommand('insertText', false, text)) {
      input.setRangeText(text, start, end)
      change(input.value)
    }
    input.setSelectionRange(from, to)
  }
  function wrap(token: string) {
    const input = area.current!
    const { selectionStart: start, selectionEnd: end } = input
    const phrase = value.slice(start, end)
    const n = token.length
    const undo =
      start >= n && value.slice(start - n, start) === token && value.slice(end, end + n) === token
    if (undo) insert(start - n, end + n, phrase, start - n, end - n)
    else insert(start, end, token + phrase + token, start + n, end + n)
  }
  function prefix(marker: string) {
    const input = area.current!
    const { selectionStart: start, selectionEnd: end } = input
    const begin = value.slice(0, start).lastIndexOf('\n') + 1
    const selected = value.slice(begin, end).split('\n')
    const remove = selected.every((line) => line.startsWith(marker))
    const text = selected
      .map((line) =>
        remove
          ? line.slice(marker.length)
          : marker + line.replace(/^(?:[-*] (?:\[[xX ]\] )?|#{1,4} )/, ''),
      )
      .join('\n')
    insert(begin, end, text, begin + text.length)
  }
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return
    const key = e.key.toLowerCase()
    if (e.metaKey || e.ctrlKey) {
      if (!['b', 'i', 'enter', 's'].includes(key)) return
      e.preventDefault()
      if (key === 'enter' || key === 's') done()
      else wrap(key === 'b' ? '**' : '*')
    } else if (key === 'enter' && !e.shiftKey) {
      const { selectionStart: start, selectionEnd: end } = e.currentTarget
      const line = value.slice(0, start).split('\n').at(-1) || ''
      const bullet = /^(\s*[-*]\s+(?:\[[ xX]\]\s+)?)(.*)$/.exec(line)
      if (!bullet || end !== start) return
      e.preventDefault()
      if (!bullet[2].trim()) insert(start - line.length, start, '', start - line.length)
      else {
        const text = '\n' + bullet[1].replace(/\[[xX]\]/, '[ ]')
        insert(start, start, text, start + text.length)
      }
    }
  }
  return (
    <>
      <div
        className="note-format"
        role="group"
        aria-label="Format note"
        onMouseDown={(e) => e.preventDefault()}
      >
        {!preview && (
          <>
            <Icon icon={Heading2} size={15} label="Heading" onClick={() => prefix('## ')} />
            <Icon icon={Bold} size={14} label={'Bold (' + mod + 'B)'} onClick={() => wrap('**')} />
            <Icon icon={Italic} size={14} label={'Italic (' + mod + 'I)'} onClick={() => wrap('*')} />
            <Icon icon={Code} size={15} label="Inline code" onClick={() => wrap('`')} />
            <span className="note-divider" />
            <Icon icon={List} size={16} label="Bulleted list" onClick={() => prefix('- ')} />
            <Icon icon={ListChecks} size={16} label="Checklist" onClick={() => prefix('- [ ] ')} />
          </>
        )}
        <button className="note-mode" onClick={toggle}>
          {preview ? (
            <>
              <PencilLine size={13} />
              Edit
            </>
          ) : (
            <>
              <Eye size={14} />
              Preview
            </>
          )}
        </button>
      </div>
      {preview ? (
        <div className="note-preview">
          {value.trim() ? (
            <NoteText value={value} change={change} />
          ) : (
            <p>Add a thought or keep the highlight on its own.</p>
          )}
        </div>
      ) : (
        <textarea
          className="note-entry"
          ref={area}
          value={value}
          autoFocus
          aria-label="Note text"
          onChange={(e) => change(e.target.value)}
          onKeyDown={key}
          placeholder="Write a note…  Use #tags to organise it."
        />
      )}
    </>
  )
}
