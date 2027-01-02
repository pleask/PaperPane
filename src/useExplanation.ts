import { useEffect, useRef, useState } from 'react'
import { shorten } from './core.ts'
import type { CitationOptions } from './resolveCitation.ts'
import type { Selected } from './Viewer.tsx'
import type { Research } from './researchTypes.ts'
import { explain, native } from './platform.ts'
import { investigate } from './research.ts'
import { currentModel } from './model.ts'

export type PublicReview = {
  kind: 'name' | 'title' | 'term'
  suggestion: string
  finish: (value: string) => void
}
type Library = Pick<CitationOptions, 'books' | 'obtain' | 'indexed'>
// A text highlight starts a transient reading task. Only pinning copies its
// complete answer into the persistent sidebar. Closing never starts a retry.
export function useExplanation(
  selection: Selected | undefined,
  auto: boolean,
  follow: boolean,
  web: boolean,
  library: Library,
) {
  const [state, set] = useState<{ at: Selected; study: Research }>()
  const [pending, review] = useState<{ at: Selected; draft: PublicReview }>()
  const [manual, request] = useState<{ at: Selected }>()
  const engine = useRef(library)
  engine.current = library
  const cache = useRef(new Map<string, Research>())
  useEffect(() => {
    if (auto) void native?.prepareReader?.().catch(() => {})
  }, [auto])
  useEffect(() => {
    if (!native || !selection || (!auto && manual?.at !== selection)) return
    const { book, quote, at } = selection
    const modelId = currentModel()
    const key = JSON.stringify([
      modelId,
      book.id,
      book.stamp,
      at.page,
      at.y,
      at.boxes?.[0]?.x,
      at.key ?? at.regions,
      quote,
      follow,
      web,
    ])
    const cached = cache.current.get(key)
    if (cached) {
      set({ at: selection, study: cached })
      return
    }
    const controller = new AbortController()
    const base: Research = {
      question: quote
        ? 'What does “' + shorten(quote, 86) + '” mean here?'
        : 'What does the selected part of the page show, and what does it mean here?',
      selected: quote.slice(0, 2400),
      explain: true,
      anchor: at,
      follow,
      web,
      status: 'working',
      progress: quote ? 'Reading this passage…' : 'Reading the selected area…',
      mainId: book.id,
      findings: [],
      evidence: [],
      sources: [],
    }
    const report = (study: Research) => {
      if (controller.signal.aborted) return
      if (study.status === 'complete' && study.findings.length && !study.limitation) {
        if (cache.current.size >= 18) cache.current.delete(cache.current.keys().next().value!)
        cache.current.set(key, study)
      }
      set({ at: selection, study })
    }
    // Brief selections are usually definitions. For longer passages, leave
    // extra time to copy or pin before sending any text to the model.
    const delay = quote.length <= 120 ? 230 : 550
    const timer = window.setTimeout(
      () => {
        report(base)
        void investigate(book, base, {
          ...engine.current,
          modelId,
          signal: controller.signal,
          reviewPublic: (kind, suggestion) =>
            new Promise((resolve) => {
              const stop = () => finish('')
              function finish(value: string) {
                controller.signal.removeEventListener('abort', stop)
                review((old) => (old?.draft.finish === finish ? undefined : old))
                resolve(value)
              }
              controller.signal.addEventListener('abort', stop, { once: true })
              review({ at: selection, draft: { kind, suggestion, finish } })
            }),
          report,
        }).catch((error) => report({ ...base, status: 'failed', progress: explain(error) }))
      },
      manual?.at === selection ? 0 : delay,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [selection, auto, follow, web, manual])
  return {
    review: selection && pending?.at === selection ? pending.draft : undefined,
    study: selection && state?.at === selection ? state.study : undefined,
    run: () => {
      if (selection) request({ at: selection })
    },
  }
}
