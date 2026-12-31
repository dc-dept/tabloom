import { useSyncExternalStore } from 'react'

const narrow = matchMedia('(max-width: 760px)')
const KEY = 'tabloom:phone-table'
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  narrow.addEventListener('change', listener)
  return () => { listeners.delete(listener); narrow.removeEventListener('change', listener) }
}

/** 是不是手機大小的畫面，和 style.css 的寬度一致。 */
export const usePhone = () => useSyncExternalStore(subscribe, () => narrow.matches)

/** 浮在畫面上的小卡片最低能放到哪裡；手機上動手練習在最下面，不能蓋住。 */
export const floorOf = () => (narrow.matches && document.querySelector('.practice')?.getBoundingClientRect().top) || innerHeight

/** 提醒、表格清單在哪裡：手機上平常收著，沒有「左邊」。 */
export const useSide = () => (usePhone() ? '「所有表格」裡' : '左邊')

/** 手機上一筆顯示成一張卡片；要調整欄位時可以改看表格，記在這支手機上。 */
export const useCards = () => useSyncExternalStore(subscribe, () => narrow.matches && localStorage.getItem(KEY) === null)

export function showCards(cards: boolean) {
  if (cards) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, '1')
  for (const listener of listeners) listener()
}
