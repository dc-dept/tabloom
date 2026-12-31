import { useSyncExternalStore } from 'react'
import { accentsOf, NO_BRAND, PLAIN, SIDE, SIZES, THEMES, type Brand, type Display } from '../../../shared/account/theme.ts'

/** 沒有設定公司名稱時用的。 */
const NAME = 'tabloom'
const KEY = 'tabloom:look'
const listeners = new Set<() => void>()
let now: { display: Display; brand: Brand } = { display: PLAIN, brand: NO_BRAND }

const far = matchMedia('(min-width: 2200px)')
far.addEventListener('change', () => paint())

function paint() {
  const { display, brand } = now, root = document.documentElement
  if (display.mode === 'auto') delete root.dataset.mode
  else root.dataset.mode = display.mode
  root.dataset.density = display.density
  root.style.setProperty('--side', `${display.side ?? SIDE.usual}px`)
  root.toggleAttribute('data-side-shut', !!display.sideShut)
  // 很寬的螢幕離眼睛比較遠，同樣的大小看起來小，所以放大一點。
  root.style.setProperty('--fs', String((SIZES.find((s) => s === display.size) ?? 100) / 100 * (far.matches ? 1.15 : 1)))
  const color = (display.theme !== null && THEMES[display.theme]?.color) || brand.color
  const all = color ? accentsOf(color) : null
  for (const mode of ['light', 'dark'] as const) {
    for (const [name, value] of [['accent', all?.[mode].accent], ['on-accent', all?.[mode].on], ['accent-soft', all?.[mode].soft]] as const) {
      if (value) root.style.setProperty(`--${name}-${mode}`, value)
      else root.style.removeProperty(`--${name}-${mode}`)
    }
  }
  document.title = brand.name || NAME
  const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]')!
  icon.dataset.own ??= icon.href
  icon.href = brand.logo ?? icon.dataset.own
}

/** 換成這個人的顯示方式或公司的風格，畫面馬上跟著變。 */
export function show(next: { display?: Display; brand?: Brand }) {
  now = { ...now, ...next }
  paint()
  // 下次打開時，確認身分之前就先用，才不會閃一下別的顏色。圖片不留，太大。
  localStorage.setItem(KEY, JSON.stringify({ display: now.display, brand: { ...now.brand, logo: null } }))
  for (const listener of listeners) listener()
}

try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as typeof now | null
  if (kept) { now = { display: { ...PLAIN, ...kept.display }, brand: { ...NO_BRAND, ...kept.brand } }; paint() }
} catch { /* 內容壞掉就用原本的 */ }

paint()

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const useLook = () => useSyncExternalStore(subscribe, () => now)
export const brandName = (brand: Brand) => brand.name || NAME
