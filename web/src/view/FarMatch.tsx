import { useEffect, useState } from 'react'
import type { RowPage } from '../../../shared/types.ts'

/** 搜尋到的內容在右邊看不到的欄位時，說出是哪一欄，按一下就移過去；否則看不出為什麼找到這幾筆。 */
export function FarMatch({ page, terms }: { page: RowPage; terms: string[] }) {
  const [far, setFar] = useState<string[]>([])
  const key = terms.join(' ')
  useEffect(() => {
    // 等表格畫好，欄位的位置才準。
    const frame = requestAnimationFrame(() => {
      const grid = document.querySelector('.grid')
      const marks = key && grid ? [...grid.querySelectorAll<HTMLElement>('tbody mark')] : []
      const right = grid?.getBoundingClientRect().right ?? 0
      const heads = [...(grid?.querySelectorAll<HTMLElement>('thead th[data-field]') ?? [])]
      const seen = marks.some((m) => m.getBoundingClientRect().left < right)
      setFar(seen ? [] : [...new Set(marks.flatMap((m) => heads[Number(m.closest<HTMLElement>('[data-cell]')?.dataset.cell?.split('-')[1])]?.dataset.field ?? []))])
    })
    return () => cancelAnimationFrame(frame)
  }, [page, key])
  if (!far.length) return null
  const show = () => {
    const box = document.querySelector('.grid'), head = box?.querySelector<HTMLElement>(`th[data-field="${CSS.escape(far[0]!)}"]`)
    if (box && head) box.scrollLeft += head.getBoundingClientRect().right - box.getBoundingClientRect().right + 40
    setFar([])
  }
  return <p className="tip" role="status">「{key}」在右邊的{far.map((f) => `「${f}」`).join('、')}。<button className="link" onClick={show}>移過去看</button></p>
}
