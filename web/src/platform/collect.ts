import { useSyncExternalStore } from 'react'
import { MAX_MARKS, MAX_SCREENS } from '../../../shared/platform/feedback.ts'
import { preparePicture, toBlob, base64 } from '../row/pictures.tsx'
import { copyScreen, partAt, type Part } from './capture.ts'
import { currentScreen, recentSteps } from './usage.ts'

/** 圈出來或塗掉的一塊，位置是佔整張圖的比例。 */
export interface Mark { hide: boolean; x: number; y: number; w: number; h: number; /** 圈到的是哪一個按鈕或欄位；認不出來是 null。 */ part: string | null; note: string }
interface Picture { url: string; data: Blob }
/** 一個畫面，送出後是一則意見。自己放的圖沒有 covered；只寫字的沒有圖。 */
export interface Item { key: number; open: Picture | null; covered: Picture | null; cover: boolean; parts: Part[]; marks: Mark[]; text: string; screen: string; steps: string[] }

/** 還沒送出的，換頁也留著；只在這一頁的記憶體裡，重新整理就沒有了。going 是正在逛別頁、等著再截。 */
interface State { items: Item[]; /** 正在寫的願望：想完成的事、現在怎麼做。 */ wish: { goal: string; today: string }; at: number; going: boolean; busy: boolean; problem: string }
const NONE: State = { items: [], wish: { goal: '', today: '' }, at: 0, going: false, busy: false, problem: '' }
let state = NONE, made = 0
const listeners = new Set<() => void>()
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((f) => f()) }
export const useCollected = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => state)
/** 換新版重新整理前要先問，不然會不見。 */
export const uncollected = () => state.items.some((i) => i.text.trim() || i.marks.length > 0) || !!state.wish.goal.trim() || state.going

const keep = (data: Blob): Picture => ({ data, url: URL.createObjectURL(data) })
const free = (i: Item) => { for (const p of [i.open, i.covered]) if (p) URL.revokeObjectURL(p.url) }
const add = (item: Partial<Item>) => {
  const screen = item.screen ?? (currentScreen() || 'grid')
  const added: Item = { key: made++, open: null, covered: null, cover: false, parts: [], marks: [], text: '', screen, steps: recentSteps(screen), ...item }
  set({ items: [...state.items, added], at: state.items.length })
  return added
}
const full = () => state.items.length >= MAX_SCREENS && (set({ problem: `一次最多 ${MAX_SCREENS} 個畫面，請先送出。` }), true)

/** 截現在的畫面；copied 是按下去的那一刻先抄好的，選單還開著。截不了時還是能只寫字。 */
export async function shoot(copied?: ReturnType<typeof copyScreen>) {
  if (state.busy || full()) return
  const draw = copied ?? copyScreen()
  // 先有這一個，圖慢一點才到；打開就能打字。
  const { key } = add({})
  set({ busy: true, problem: '' })
  try {
    const { open, covered, parts } = await draw()
    // 送出時會縮小，先縮好，看到的就是送出的。
    const [a, b] = await Promise.all([preparePicture(open), preparePicture(covered)])
    if (state.items.some((i) => i.key === key && !i.open)) change(key, { open: keep(a.data), covered: keep(b.data), cover: true, parts })
    set({ busy: false })
  } catch (e) {
    console.error(e)
    set({ busy: false, problem: '這個畫面沒有截到。可以自己放截圖，或直接寫。' })
  }
}
export async function addPictures(files: Blob[]) {
  set({ problem: '' })
  for (const file of files) {
    try {
      const { data } = await preparePicture(file), now = state.items[state.at]
      // 這一個還沒有圖，就放在這裡；已經有圖的另外算一個畫面。
      if (now && !now.open) { change(now.key, { open: keep(data) }); continue }
      if (full()) return
      add({ open: keep(data) })
    } catch (e) { set({ problem: (e as Error).message }) }
  }
  if (!state.items.length) add({})
}
export const change = (key: number, by: Partial<Item>) => set({ problem: '', items: state.items.map((i) => (i.key === key ? { ...i, ...by } : i)) })
export const wishFor = (by: Partial<State['wish']>) => set({ wish: { ...state.wish, ...by } })
export const turnTo = (at: number, problem = '') => set({ at, problem })
export const go = () => set({ going: true, problem: '' })
export const back = () => set({ going: false, problem: '' })
export function drop(key: number) {
  const at = state.items.findIndex((i) => i.key === key), items = state.items.filter((i) => i.key !== key)
  if (at < 0) return
  free(state.items[at]!)
  set({ items, at: Math.max(0, Math.min(state.at, items.length - 1)), problem: '' })
}
/** 只拿掉圖，寫好的字留著。 */
export function dropPicture(item: Item) { free(item); change(item.key, { open: null, covered: null, parts: [], marks: [] }) }
export function reset() { state.items.forEach(free); state = NONE; listeners.forEach((f) => f()) }

export const blank = (i: Item) => !i.text.trim() && !i.marks.some((m) => !m.hide && m.note.trim())
export const circled = (i: Item) => i.marks.filter((m) => !m.hide)
export function mark(item: Item, m: Omit<Mark, 'part' | 'note'>) {
  if (!m.hide && circled(item).length >= MAX_MARKS) return set({ problem: `一個畫面最多圈 ${MAX_MARKS} 處。` })
  change(item.key, { marks: [...item.marks, { ...m, part: m.hide ? null : partAt(item.parts, m), note: '' }] })
}
export const shown = (i: Item) => (i.cover && i.covered) || i.open

const RED = '#e5342a', BLACK = '#111'
/** 圈的與塗的直接畫進圖裡再送出，塗掉的地方不會留下原本的內容。 */
export async function bake(item: Item): Promise<string | null> {
  const from = shown(item)
  if (!from) return null
  const image = await createImageBitmap(from.data), canvas = document.createElement('canvas')
  canvas.width = image.width; canvas.height = image.height
  const pen = canvas.getContext('2d')!
  pen.drawImage(image, 0, 0)
  image.close()
  const at = (m: Mark) => [m.x * canvas.width, m.y * canvas.height, m.w * canvas.width, m.h * canvas.height] as const
  const size = Math.max(11, canvas.width / 90)
  pen.lineWidth = Math.max(3, canvas.width / 400); pen.strokeStyle = RED
  for (const m of circled(item)) pen.strokeRect(...at(m))
  // 塗的最後畫，圈的線才不會蓋不住要塗掉的；編號再放在最上面。
  pen.fillStyle = BLACK
  for (const m of item.marks) if (m.hide) pen.fillRect(...at(m))
  pen.font = `600 ${size * 1.3}px sans-serif`; pen.textAlign = 'center'; pen.textBaseline = 'middle'
  for (const [i, m] of circled(item).entries()) {
    const x = Math.max(size, m.x * canvas.width), y = Math.max(size, m.y * canvas.height)
    pen.fillStyle = RED; pen.beginPath(); pen.arc(x, y, size, 0, 7); pen.fill()
    pen.fillStyle = '#fff'; pen.fillText(String(i + 1), x, y)
  }
  return base64((await preparePicture(await toBlob(canvas, .9))).data)
}
