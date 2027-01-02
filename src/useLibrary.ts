import { useEffect, useState } from 'react'
import type { Paper } from './paper.ts'
import { native, type LibraryStatus } from './platform.ts'

export function useLibrary(book: Paper) {
  const [status, update] = useState<LibraryStatus>()
  useEffect(() => {
    const bridge = native?.ledge
    if (!bridge || !book.contentId) return
    let current = true
    function refresh() {
      void bridge!
        .status(book.id)
        .then((result) => {
          if (current) update(result)
        })
        .catch(() => {
          if (current) update(undefined)
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [book])
  return status
}
