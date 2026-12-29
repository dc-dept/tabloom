import { useEffect, useSyncExternalStore } from 'react'
import type { Other } from '../../shared/types.ts'

/** 自己在哪一格，以及同事在哪一格。送出與讀回來都由 fresh.ts 順便做，不另外連線。 */
export interface Place { row: string; field: string; editing?: boolean }

/** 這個分頁的代號，只用來分辨同一個人開的好幾個分頁。 */
export const TAB = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8)).join('-')

const EMPTY: Other[] = []
let others = EMPTY
const places = new Map<string, Place>()
const watchers = new Set<() => void>(), movers = new Set<() => void>()

export const setOthers = (next: Other[]) => {
  if (JSON.stringify(next) === JSON.stringify(others)) return
  others = next.length ? next : EMPTY
  for (const w of watchers) w()
}
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }
export const useOthers = () => useSyncExternalStore(watch, () => others)

/** 打開著的那一筆蓋在表格上面，所以先看它。 */
export const placeNow = () => places.get('panel') ?? places.get('grid')
export const onMove = (run: () => void) => { movers.add(run); return () => { movers.delete(run) } }

/** 說自己在哪一格；不能修改的人不說，只看的人在哪裡對別人沒有用。 */
export function usePlace(from: 'grid' | 'panel', place: Place | null) {
  const key = place && JSON.stringify([place.row, place.field, !!place.editing])
  useEffect(() => {
    if (place) places.set(from, place); else places.delete(from)
    for (const m of movers) m()
  }, [from, key])
  useEffect(() => () => { places.delete(from); for (const m of movers) m() }, [from])
}

/** Email 只說 @ 前面；同時在場的人有同名的才說全部。 */
export const callName = (who: string, all: Other[]) => {
  const short = (e: string) => e.split('@')[0]!
  return all.some((o) => o.who !== who && short(o.who) === short(who)) ? who : short(who)
}
/** 同一個人不管在哪張表、哪一天，都是同一個顏色。 */
export const hueOf = (who: string) => [...who].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7) % 8

/** 每一個人只算一次；開好幾個分頁時，留正在編輯的那一個。 */
export const eachPerson = (all: Other[]) => all.filter((o, i) => all.findIndex((x) => x.who === o.who) === i)
