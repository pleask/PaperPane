// Follow only the new reply. Once it fills the available space leave the
// opening lines in view, including when a late PDF crop loads underneath.
export function followReply(rail: HTMLElement, reply: HTMLElement) {
  let offset = rail.scrollTop
  const observer = new ResizeObserver(reveal)
  function stop() {
    observer.disconnect()
    rail.removeEventListener('wheel', stop, true)
    rail.removeEventListener('pointerdown', stop, true)
    rail.removeEventListener('keydown', stop, true)
    rail.removeEventListener('scroll', scroll)
  }
  function scroll() {
    if (Math.abs(rail.scrollTop - offset) > 1) stop()
  }
  function reveal() {
    if (!reply.isConnected || !rail.clientHeight) return stop()
    const item = reply.getBoundingClientRect()
    const top = item.top - rail.getBoundingClientRect().top + rail.scrollTop
    rail.scrollTop = Math.max(0, top + Math.min(0, item.height - rail.clientHeight))
    offset = rail.scrollTop
  }
  rail.addEventListener('wheel', stop, { capture: true, passive: true })
  rail.addEventListener('pointerdown', stop, true)
  rail.addEventListener('keydown', stop, true)
  rail.addEventListener('scroll', scroll, { passive: true })
  // A slower answer submitted earlier may still grow above this one.
  for (const card of rail.children) observer.observe(card)
  observer.observe(rail)
  reveal()
  return stop
}
