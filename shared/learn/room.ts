// 絨絨獸的小房間：用陽光換家具，自己擺；房間可以愈換愈大。畫布高 460，牆壁到 316 為止，下面是地板。
import type { Sprout } from './sprout.ts'

/** w、h 是在房間裡佔多大，at 是剛換到時放哪裡（左上角）；wall 掛在牆上，flat 鋪在地上、別的都在它上面。 */
export interface Furniture { id: string; name: string; price: number; since: string; w: number; h: number; at: [number, number]; wall?: true; flat?: true }
const season = (since: string, ...items: Omit<Furniture, 'since'>[]) => items.map((f) => ({ ...f, since }))
/** 要推出新家具：加一組 season，再到 furniture.ts 畫同一個代號，到了那一天就自己出現。代號不能改，已經有人換過。 */
export const FURNITURE: Furniture[] = [
  ...season('2027-04-01',
    { id: 'room-plant', name: '盆栽', price: 40, w: 86, h: 122, at: [262, 212] },
    { id: 'room-frame', name: '畫框', price: 30, w: 80, h: 64, at: [272, 70], wall: true },
    { id: 'room-yarn', name: '毛線籃', price: 30, w: 82, h: 68, at: [20, 372] },
    { id: 'room-clock', name: '時鐘', price: 40, w: 60, h: 60, at: [196, 72], wall: true },
    { id: 'room-rug', name: '地毯', price: 50, w: 330, h: 74, at: [15, 372], flat: true },
    { id: 'room-lights', name: '小燈串', price: 50, w: 340, h: 26, at: [10, 14], wall: true },
    { id: 'room-window', name: '窗戶', price: 60, w: 150, h: 120, at: [24, 60], wall: true },
    { id: 'room-lamp', name: '落地燈', price: 60, w: 70, h: 196, at: [380, 138] },
    { id: 'room-bed', name: '毛線窩', price: 80, w: 176, h: 84, at: [370, 356] },
    { id: 'room-shelf', name: '書架', price: 90, w: 110, h: 190, at: [440, 134] },
    { id: 'room-desk', name: '書桌', price: 100, w: 160, h: 136, at: [600, 194] },
    { id: 'room-loom', name: '織布機', price: 120, w: 150, h: 196, at: [780, 134] }),
]
/** 房間的寬度，與換到這麼大要幾點。 */
export const ROOMS = [{ w: 360, price: 0 }, { w: 560, price: 500 }, { w: 800, price: 1000 }, { w: 1176, price: 1500 }] as const
export const ROOM = { h: 460, floor: 316, bottom: 456 }
/** 房間從這一天開始有；在那之前就有家具的人（例如測試）也看得到。 */
export const ROOM_FROM = FURNITURE[0]!.since
/** 絨絨獸自己也能換位置。 */
export const ME = { id: 'me', name: '絨絨獸', w: 230, h: 230 }

/** 每一件擺在哪裡，沒寫的是收起來了；me 沒寫就站在中間。 */
export type Spots = Record<string, [number, number]>
/** 換過幾次更大的：owned 裡的 room-size-1、2、3。 */
export const sizeOf = (owned: string[]) => { let n = 0; while (owned.includes(`room-size-${n + 1}`)) n++; return n }
export const roomOpen = (s: Pick<Sprout, 'owned'>, day: string) => day >= ROOM_FROM || s.owned.some((id) => id.startsWith('room-'))

/** 擺得進去的位置：不超出房間，牆上的不掉到地上，地上的腳要踩在地板上。 */
export function fit(item: { w: number; h: number; wall?: true }, [x, y]: [number, number], width: number): [number, number] {
  const top = item.wall ? 0 : ROOM.floor - item.h, end = (item.wall ? ROOM.floor : ROOM.bottom) - item.h
  return [Math.round(Math.max(0, Math.min(x, width - item.w))), Math.round(Math.max(top, Math.min(y, end)))]
}
export const spotOfMe = (at: Spots, width: number) => fit(ME, at.me ?? [(width - ME.w) / 2, 200], width)
