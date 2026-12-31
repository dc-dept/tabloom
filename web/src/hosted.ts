// 放在公司的應用程式平台裡時，由伺服器寫在網頁上的設定；自己有網址時是 null。
interface Hosted { /** 一次性的票放在網址的哪個參數。 */ launch: string; /** 給同事打開的網址。 */ home: string; /** 負責人可以從畫面備份。 */ backup: boolean; /** 平台上回答問題的助手。 */ expert?: string; /** 平台的 AI 看得到的和本人一樣，不用選表格。 */ sameAccess?: boolean }
const about = document.querySelector<HTMLMetaElement>('meta[name="tabloom-platform"]')?.content
export const hosted = about ? JSON.parse(about) as Hosted : null

/** 平台上回答問題的助手叫什麼；有它的時候只留一個問的地方，畫面不放「問問看」。 */
export const EXPERT = hosted?.expert ?? null
/** AI 看得到的和本人一樣：只有一個開關，不勾表格。 */
export const SAME_ACCESS = !!hosted?.sameAccess

/** 給人打開的首頁。放在平台時，畫面自己的網址是平台內部用的，不能傳給別人。 */
export const HOME = hosted?.home ?? `${location.origin}${location.pathname}`

/**
 * 平台上的應用程式都在同一個網站，讀得到彼此的 cookie 與瀏覽器儲存空間。
 * 所以登入的代碼與還沒存的內容只留在記憶體，重新整理就沒有了；平台重新打開時會再給一張票。
 */
let session: string | null = null
export const sessionHeader = (): Record<string, string> => (session ? { 'x-tabloom-session': session } : {})
export const startSession = (token: string) => { session = token }

// 自己按「更新」時，登入與草稿跟著這一頁的 history.state 過去：別的應用程式讀不到，打開後馬上清掉。
const kept = new Map<string, string>()
interface Carried { session: string; kept: [string, string][] }
if (hosted) {
  const { carried, ...rest } = (history.state ?? {}) as { carried?: Carried }
  if (carried) {
    session = carried.session
    for (const [k, v] of carried.kept) kept.set(k, v)
    history.replaceState(Object.keys(rest).length ? rest : null, '')
  }
}
/** 重新整理之前就登入了，不需要新的票。 */
export const stillSignedIn = session !== null
/** 只重新整理平台裡面的這一塊，不跳出外框，也不用重新登入。 */
export function reloadHere() {
  const carried: Carried | undefined = session === null ? undefined : { session, kept: [...kept] }
  history.replaceState({ ...(history.state as object | null), carried }, '')
  location.reload()
}

function inMemory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v) }, removeItem: (k) => { kept.delete(k) } }
}
/** 存放資料內容的地方，例如還沒送出的草稿。 */
export const privateStorage = hosted ? inMemory() : sessionStorage

/** 取出一次性的票，並從網址拿掉，才不會跟著連結傳出去。 */
export function takeTicket(): string | null {
  if (!hosted) return null
  const url = new URL(location.href)
  const ticket = url.searchParams.get(hosted.launch)
  if (ticket === null) return null
  url.searchParams.delete(hosted.launch)
  history.replaceState(history.state, '', url)
  return ticket
}

/** 放在平台時要連同外面的頁面一起重新整理，才拿得到新的票。 */
export function reload() {
  try { if (hosted && window.top) { window.top.location.reload(); return } } catch { /* 外面是別的網站 */ }
  location.reload()
}
