import { useEffect, useState } from 'react'

/** 把畫面上的內容印在紙上：先換成紙的寬度，等 waiting 說的東西都讀完、圖重畫好了再打開列印視窗。Ctrl+P 也一樣。 */
export function usePrinting(enabled: boolean, waiting: () => boolean) {
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const done = () => setPrinting(false)
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'p' || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return
      e.preventDefault()
      setPrinting(true)
    }
    addEventListener('afterprint', done)
    addEventListener('keydown', key)
    return () => { removeEventListener('afterprint', done); removeEventListener('keydown', key) }
  }, [enabled])
  useEffect(() => {
    if (!printing) return
    let waited = 0
    const timer = setInterval(() => {
      waited += 150
      if (waited < 600 || (waiting() && waited < 8000)) return
      clearInterval(timer)
      window.print()
    }, 150)
    return () => clearInterval(timer)
  }, [printing])
  return [printing, () => setPrinting(true)] as const
}
