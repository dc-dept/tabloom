import { useEffect, useRef, useState } from 'react'
import type { LastViews, Table } from '../../../shared/types.ts'
import type { DatabaseApi } from '../api.ts'
import { LOOK_AGAIN } from '../notify/fresh.ts'
import { HOME } from '../platform/hosted.ts'

interface Place { db: string; table: string; view: string; /** 打開後直接決定這張草稿要不要變成正式。 */ stage?: string; /** 直接打開的那一筆。 */ row?: string; /** 那一筆的哪一欄，打開後捲過去並標出來。 */ field?: string; /** 正在所有表格裡找的字。 */ find?: string; /** 正在看要處理的。 */ todo?: string; /** 系統對接：list 是全部，new 是新的申請，數字是那一件申請，key-read-3 是直接拿那一把金鑰。 */ links?: string; /** AI 的回答查了什麼，打開就是那幾筆。 */ answer?: string; /** 要確認的那一次修改，由 AI 給的連結帶過來。 */ ai?: string; /** 正在看數字的算法；空的是還沒挑。 */ measure?: string; /** 正在看教 AI 的步驟；空的是還沒挑。 */ skills?: string; /** AI 提議怎麼調整欄位，內容在連結裡，只有本人打得開。 */ change?: string; /** 整組一起改：從哪張表的哪一筆開始。 */ together?: string; /** 料件結構：用量寫在哪張表、做幾個、是不是反查。 */ bom?: { by: string; n?: string; up: boolean }; /** 打開「檔案」，由 AI 給的上傳連結帶過來。 */ files?: string }

/** 網址記住目前的資料庫、表格與檢視，重新整理或分享連結時會回到同一處。 */
function read(): Place {
  try {
    const [path = '', query = ''] = location.hash.slice(1).split(/\?(?=row=|find=|todo=|ai=|change=|stage=|answer=|measure=|together=|links=|bom=|files=|skills=)/)
    const [first = '', field] = query.startsWith('row=') ? query.split('&field=') : [query]
    if (first.startsWith('bom=')) { const q = new URLSearchParams(query), row = q.get('row'), n = q.get('n'); return { db: decodeURIComponent(path.split('/')[0]!), table: decodeURIComponent(path.split('/')[1] ?? ''), view: '', bom: { by: q.get('bom')!, up: q.get('up') === '1', ...(n !== null && { n }) }, ...(row !== null && { row }) } }
    const after = (key: string) => (first.startsWith(`${key}=`) ? { [key]: decodeURIComponent(first.slice(key.length + 1)) } : {})
    const [db = '', table = '', view = ''] = path.split('/').map(decodeURIComponent)
    return { db, table, view, ...after('row'), ...after('find'), ...after('todo'), ...after('ai'), ...after('change'), ...after('stage'), ...after('answer'), ...after('links'), ...after('files'), ...after('measure'), ...after('skills'), ...(first.startsWith('together=') && { together: decodeURIComponent(first.slice(9).split('&row=')[0]!), ...(first.includes('&row=') && { row: decodeURIComponent(first.split('&row=')[1]!) }) }), ...(field && { field: decodeURIComponent(field) }) }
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

/** 系統對接：申請、核可與管理。 */
export const linksHref = (db: string, at = 'list') => `#${encodeURIComponent(db)}?links=${encodeURIComponent(at)}`

/** 大家共用的數字怎麼算；給編號時直接打開那一個。 */
export const measureHref = (db: string, id = '') => `#${encodeURIComponent(db)}?measure=${encodeURIComponent(id)}`

/** 我教 AI 怎麼做；給編號時直接打開那一份。 */
export const skillsHref = (db: string, id = '') => `#${encodeURIComponent(db)}?skills=${encodeURIComponent(id)}`

/** 互相關聯的表一起改；table 是最上面那一張。 */
export const togetherHref = (db: string, table: string, row?: string) => `#${encodeURIComponent(db)}?together=${encodeURIComponent(table)}${row === undefined ? '' : `&row=${encodeURIComponent(row)}`}`

/** 料件結構：by 是寫用量的那張表，n 是要做幾個，up 是反查用在哪裡。 */
export const bomHref = (db: string, parts: string, by: string, { row, n, up }: { row?: string; n?: string; up?: boolean } = {}) =>
  `${tableHref(db, parts)}?${Object.entries({ bom: by, row, n: n === '1' ? undefined : n, up: up ? '1' : undefined }).flatMap(([k, v]) => (v === undefined ? [] : `${k}=${encodeURIComponent(v)}`)).join('&')}`

/** 畫面上的連結，打開那張表。 */
export const tableHref = (db: string, table: string) => `#${[db, table].map(encodeURIComponent).join('/')}`

/** 打開那張草稿，並直接問要不要變成正式；和寄出去的信裡的連結一樣。 */
export const stageHref = (db: string, table: string) => `${tableHref(db, table)}?stage=1`

/** 傳給同事的連結，打開就是那一筆；有 field 時直接到那一格。 */
export const linkTo = (db: string, table: string, row: string, field?: string) =>
  `${HOME}#${[db, table].map(encodeURIComponent).join('/')}?row=${encodeURIComponent(row)}${field === undefined ? '' : `&field=${encodeURIComponent(field)}`}`

/** 只有代號的短連結，傳到群組裡不會是一長串 %；打開後自己找到那張表。 */
export const viewLink = (db: string, view: string) => `${HOME}#${encodeURIComponent(db)}//${encodeURIComponent(view)}`

// 以前記在瀏覽器，現在跟著帳號；留在共用電腦上的清掉。
for (const key of Object.keys(localStorage)) if (/^tabloom:(recent:|view:|first-seen$)/.test(key)) localStorage.removeItem(key)

/** 每張表記住上次看的檢視，從側欄回來時停在同一個地方；換一台電腦也一樣。 */
export function useLastViews(db: string | undefined, api: Pick<DatabaseApi, 'sawView'> | null, known: Record<string, LastViews> | undefined) {
  // 這次打開之後看過的，比剛讀到的新。
  const here = useRef(new Map<string, LastViews>())
  const of = (table: string): LastViews => {
    const now = here.current.get(JSON.stringify([db, table])), before = known?.[table]
    return { at: (now ?? before)?.at ?? '', view: (now ?? before)?.view ?? null, seen: [...new Set([...before?.seen ?? [], ...now?.seen ?? []])] }
  }
  return {
    /** 打開過的表，剛看過的在前面。 */
    openedTables: (tables: Table[]) => tables.flatMap((table) => { const { at } = of(table.name); return at ? [{ table, at }] : [] }).sort((a, b) => (a.at < b.at ? 1 : -1)).map((t) => t.table),
    /** 管理者指定先看到的畫面，每個人看過一次以後，就停在自己上次看的地方。 */
    lastView: (table: Table) => {
      const { view, seen } = of(table.name), first = table.views.find((v) => v.config.first)?.id
      return (first && !seen.includes(first) ? first : view) ?? undefined
    },
    rememberView: (table: string, view: string | undefined) => {
      here.current.set(JSON.stringify([db, table]), { at: new Date().toISOString(), view: view ?? null, seen: [...of(table).seen, ...(view ? [view] : [])] })
      // 沒記到只是下次停在別的畫面，不必打擾。
      api!.sawView(table, view ?? null).catch(() => {})
    },
  }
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
