import { useEffect, useState } from 'react'
import { LOOK_AGAIN } from './fresh.ts'
import { HOME } from './hosted.ts'

interface Place { db: string; table: string; view: string; /** 直接打開的那一筆。 */ row?: string; /** 正在所有表格裡找的字。 */ find?: string; /** 正在看要處理的。 */ todo?: string; /** 要確認的那一次修改，由 AI 給的連結帶過來。 */ ai?: string }

/** 網址記住目前的資料庫、表格與檢視，重新整理或分享連結時會回到同一處。 */
function read(): Place {
  try {
    const [path = '', query = ''] = location.hash.slice(1).split(/\?(?=row=|find=|todo=|ai=)/)
    const after = (key: string) => (query.startsWith(`${key}=`) ? { [key]: decodeURIComponent(query.slice(key.length + 1)) } : {})
    const [db = '', table = '', view = ''] = path.split('/').map(decodeURIComponent)
    return { db, table, view, ...after('row'), ...after('find'), ...after('todo'), ...after('ai') }
  } catch {
    return { db: '', table: '', view: '' }
  }
}

export const go = (...parts: (string | undefined)[]) => {
  const to = parts.filter((p) => p !== undefined && p !== '').map((p) => encodeURIComponent(p!)).join('/')
  if (location.hash === `#${to}`) dispatchEvent(new Event(LOOK_AGAIN))
  else location.hash = to
}

/** 在所有表格裡找；放在網址裡，看完一筆按「上一頁」就回到結果。 */
export const findHref = (db: string, text: string) => `#${encodeURIComponent(db)}?find=${encodeURIComponent(text)}`

/** 要處理的；看完一筆按「上一頁」就回到這裡。 */
export const todoHref = (db: string) => `#${encodeURIComponent(db)}?todo=1`

/** 畫面上的連結，打開那張表。 */
export const tableHref = (db: string, table: string) => `#${[db, table].map(encodeURIComponent).join('/')}`

/** 傳給同事的連結，打開就是那一筆。 */
export const linkTo = (db: string, table: string, row: string) =>
  `${HOME}#${[db, table].map(encodeURIComponent).join('/')}?row=${encodeURIComponent(row)}`

/** 只有代號的短連結，傳到群組裡不會是一長串 %；打開後自己找到那張表。 */
export const viewLink = (db: string, view: string) => `${HOME}#${encodeURIComponent(db)}//${encodeURIComponent(view)}`

const lastKey = (db: string, table: string) => `tabloom:view:${JSON.stringify([db, table])}`
/** 每張表記住上次看的檢視，從側欄回來時停在同一個地方。 */
const SEEN = 'tabloom:first-seen'
const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[] } catch { return [] } }
/** 管理者指定先看到的畫面，每個人看過一次以後，就停在自己上次看的地方。 */
export const lastView = (db: string, table: { name: string; views: { id: string; config: { first?: boolean } }[] } | string) => {
  const first = typeof table === 'string' ? undefined : table.views.find((v) => v.config.first)?.id
  if (first && !seen().includes(first)) return first
  return localStorage.getItem(lastKey(db, typeof table === 'string' ? table : table.name)) ?? undefined
}
export function rememberView(db: string, table: string, view: string | undefined) {
  if (!view) return localStorage.removeItem(lastKey(db, table))
  localStorage.setItem(lastKey(db, table), view)
  if (!seen().includes(view)) localStorage.setItem(SEEN, JSON.stringify([...seen(), view].slice(-300)))
}

export function usePlace() {
  const [place, setPlace] = useState(read)
  useEffect(() => {
    const onHash = () => setPlace(read())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  return place
}

/** 平台總覽不屬於任何一個資料庫。 */
export const PLATFORM = 'platform'
const LAST = 'tabloom:database'
/** 上次用的資料庫；沒有的話每次都會停在名稱排最前面的，還會讓它看起來一直有人用。 */
export const lastDatabase = () => localStorage.getItem(LAST)
export const rememberDatabase = (id: string) => localStorage.setItem(LAST, id)
