import { memo, useCallback, type MouseEvent } from 'react'
import type { SnapshotNode } from './webDocument.ts'
import './web.css'

const tags = new Set(
  'div span main article section header p br wbr h1 h2 h3 h4 h5 h6 hr strong b i em u s small sub sup mark kbd abbr q time cite del ins var bdi bdo blockquote code pre samp ruby rt rp ol ul li dl dt dd figure figcaption address table caption colgroup col thead tbody tfoot tr th td a img'.split(
    ' ',
  ),
)
const math = new Set(
  'math mrow mfrac mi mn mo ms mtext mspace msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mfenced mmultiscripts mpadded mstyle menclose mprescripts none'.split(
    ' ',
  ),
)
const allowed = new Set(
  'data-pp-row data-pp-anchor data-pp-marks lang dir colspan rowspan start type reversed value display alt width'.split(
    ' ',
  ),
)

// Only materialise the passive elements understood by this reader. In particular,
// source IDs never become document IDs and an archived name never becomes a
// JavaScript property on a live React component.
function append(parent: ParentNode, item: SnapshotNode) {
  if (typeof item === 'string') {
    parent.append(document.createTextNode(item))
    return
  }
  const { tag, attrs, children } = item
  if (!tags.has(tag) && !math.has(tag)) return
  const node = math.has(tag)
    ? document.createElementNS('http://www.w3.org/1998/Math/MathML', tag)
    : document.createElement(tag === 'main' ? 'div' : tag)
  if (tag === 'table' || tag === 'pre' || (tag === 'math' && attrs.display === 'block'))
    node.setAttribute('data-scroll', '')
  for (const [key, value] of Object.entries(attrs)) {
    if (allowed.has(key)) node.setAttribute(key, value)
    if (key === 'class' && value === 'byline') node.classList.add('byline')
    if (
      tag === 'img' &&
      key === 'src' &&
      /^data:image\/(?:png|jpe?g|gif|webp|avif)(?:;charset=utf-8)?(?:;base64)?,/i.test(value)
    )
      node.setAttribute('src', value)
    if (tag === 'a' && key === 'href' && /^(?:#|https?:\/\/)/i.test(value)) {
      node.setAttribute('href', value)
      node.setAttribute('draggable', 'false')
      if (!value.startsWith('#')) node.setAttribute('title', value)
    }
    if (key === 'style' && node instanceof HTMLElement) {
      for (const rule of value.split(';')) {
        const match =
          /^(text-align|font-style|font-weight|text-decoration-line|vertical-align|white-space):([a-z0-9-]+)$/.exec(
            rule,
          )
        if (match) node.style.setProperty(match[1], match[2])
      }
    }
  }
  for (const child of children) append(node, child)
  parent.append(node)
}

type Props = {
  nodes: SnapshotNode[]
  className?: string
  onLink?: (href: string, event: MouseEvent<HTMLElement>) => void
  onHover?: (href?: string, bounds?: DOMRect) => void
}
function link(event: MouseEvent<HTMLElement>) {
  const anchor = event.target instanceof Element && event.target.closest('a[href]')
  return anchor && event.currentTarget.contains(anchor) ? anchor : undefined
}

export const WebContent = memo(function WebContent({ nodes, className, onLink, onHover }: Props) {
  // Preserve live selections and focused links through scroll and notebook updates.
  const mount = useCallback(
    (article: HTMLElement | null) => {
      if (!article) return
      const content = document.createDocumentFragment()
      for (const node of nodes) append(content, node)
      article.replaceChildren(content)
    },
    [nodes],
  )

  function follow(event: MouseEvent<HTMLElement>) {
    const href = link(event)?.getAttribute('href')
    if (!href) return
    event.preventDefault()
    event.stopPropagation()
    if (!window.getSelection()?.toString().trim() && event.button < 2) onLink?.(href, event)
  }
  return (
    <article
      ref={mount}
      className={'web-content' + (className ? ' ' + className : '')}
      onClick={follow}
      onAuxClick={follow}
      onMouseOver={(e) => {
        const a = link(e)
        if (a && !(e.relatedTarget instanceof Node && a.contains(e.relatedTarget)))
          onHover?.(a.getAttribute('href')!, a.getBoundingClientRect())
      }}
      onMouseOut={(e) => {
        const a = link(e)
        if (a && !(e.relatedTarget instanceof Node && a.contains(e.relatedTarget))) onHover?.()
      }}
    />
  )
})
