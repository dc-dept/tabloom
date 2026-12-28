import { useEffect, useState } from 'react'
import { LOOK_AGAIN } from './fresh.ts'

interface Place { db: string; table: string; view: string; /** 直接打開的那一筆。 */ row?: string }

/** 網址記住目前的資料庫、表格與檢視，重新整理或分享連結時會回到同一處。 */
function read(): Place {
  try {
    const [path = '', row] = location.hash.slice(1).split('?row=')
    const [db = '', table = '', view = ''] = path.split('/').map(decodeURIComponent)
    return { db, table, view, ...(row !== undefined && { row: decodeURIComponent(row) }) }
  } catch {
    return { db: '', table: '', view: '' }
  }
}

export const go = (...parts: (string | undefined)[]) => {
  const to = parts.filter((p) => p !== undefined && p !== '').map((p) => encodeURIComponent(p!)).join('/')
  if (location.hash === `#${to}`) dispatchEvent(new Event(LOOK_AGAIN))
  else location.hash = to
}

/** 畫面上的連結，打開那張表。 */
export const tableHref = (db: string, table: string) => `#${[db, table].map(encodeURIComponent).join('/')}`

/** 傳給同事的連結，打開就是那一筆。 */
export const linkTo = (db: string, table: string, row: string) =>
  `${location.origin}${location.pathname}#${[db, table].map(encodeURIComponent).join('/')}?row=${encodeURIComponent(row)}`

const lastKey = (db: string, table: string) => `tabloom:view:${JSON.stringify([db, table])}`
/** 每張表記住上次看的檢視，從側欄回來時停在同一個地方。 */
export const lastView = (db: string, table: string) => localStorage.getItem(lastKey(db, table)) ?? undefined
export function rememberView(db: string, table: string, view: string | undefined) {
  if (view) localStorage.setItem(lastKey(db, table), view)
  else localStorage.removeItem(lastKey(db, table))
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
