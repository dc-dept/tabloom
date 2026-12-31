import { useSyncExternalStore } from 'react'
import { readVersion, VERSION_META, type Version } from '../../../shared/platform/version.ts'

/** 這一頁是哪一版；開發時沒有打包，就不知道。 */
export const mine = readVersion(document.querySelector<HTMLMetaElement>(`meta[name="${VERSION_META}"]`)?.content)

const EVERY = 60_000
/** 換版本的那幾秒，新舊兩份可能輪流回答；隔這麼久再問一次還是不一樣才算。 */
const AGAIN = 10_000

/** 伺服器現在是哪一版；和這一頁不一樣時才放進來。 */
let newer: Version | null = null
let server: Version | null = mine
const listeners = new Set<() => void>()
const tell = (next: Version | null) => { if (next?.id !== newer?.id) { newer = next; listeners.forEach((f) => f()) } }

/** 問不到時是 undefined。 */
const ask = (): Promise<Version | null | undefined> => fetch('api/version', { cache: 'no-store' }).then(async (r) => (r.ok ? ((await r.json()) as { version: Version | null }).version : undefined)).catch(() => undefined)
const differs = (now: Version | null | undefined): now is Version => !!mine && !!now && now.id !== mine.id

let timer = 0
async function look(suspect: string | null = null) {
  clearTimeout(timer)
  const now = await ask()
  if (now) server = now
  const again = differs(now) && now.id !== suspect && now.id !== newer?.id
  if (now && !again) tell(differs(now) ? now : null)
  clearTimeout(timer)
  timer = window.setTimeout(() => { if (!document.hidden) void look(again ? now.id : null) }, again ? AGAIN : EVERY)
}
if (mine) {
  void look()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void look() })
}

/** 伺服器看不懂送來的內容時，多半是這一頁太舊；馬上問，不等下一次。 */
export async function isOld(): Promise<boolean> {
  const now = await ask()
  if (differs(now)) tell(now)
  return differs(now)
}

export const useNewer = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => newer)

const when = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
/** 例如「2026/12/31 09:30（4f944c2）」。只換了伺服器時，畫面一樣是最新的，寫伺服器的。 */
export const versionText = () => {
  const now = newer ? mine : server
  return now ? when.format(new Date(now.at)) + (now.commit && `（${now.commit}）`) : ''
}
