import type { Table } from '../types.ts'

/** 把表搬到另一個資料庫。這是複製過去：原本那份留著，要不要刪由人決定。 */
export interface RelocateRequest {
  /** 從哪一個資料庫。 */
  from: string
  /** only 是只搬這幾筆；fresh 是那邊已經有同名的表，還是另外建一張。 */
  tables: { name: string; only?: string[]; fresh?: true }[]
  /** 範本的範例也一起搬。 */
  samples?: boolean
  /** 在原本的表貼告示，請大家改到那邊填。 */
  sign?: string
  timeZone: string
  check: boolean
  /** 核對時回傳的 seal。內容又變了就不搬，請人再核對一次。 */
  seal?: string
}

export interface Relocated {
  /** 原本的名稱，與在那邊的名稱。 */
  from: string
  name: string
  /** 建一張新的，或加進已經有的。 */
  how: 'new' | 'add'
  /** 那邊有同名的表，但不能加進去的原因。 */
  why?: string
  /** 搬了幾筆。 */
  rows: number
  /** 那邊已經有一樣的，沒有再加。 */
  same: number
  /** 那邊有同一筆、內容不一樣：照那邊的，沒有蓋掉。 */
  differ: { count: number; names: string[] }
  /** 沒有搬的範例。 */
  samples: number
  /** 連到沒有搬的資料，那一格會空白。 */
  unlinked: { field: string; count: number }[]
  /** 沒有帶過去的欄位。 */
  dropped: string[]
  /** 存每一格的明細表，跟著寬表，不必另外處理。 */
  part?: true
  /** 這次加進去的紀錄，退回時用。 */
  batch?: string
}

export interface RelocateDone {
  tables: Relocated[]
  /** 填在人員欄位、但還不能使用那個資料庫的人。 */
  outsiders: string[]
  /** 貼了告示的表。 */
  signed: string[]
  seal: string
}

/** 一次最多搬幾筆。 */
export const MOST_MOVED = 50_000

/** 這張表的內容要靠哪些表才完整：連過去的，和存每一格的明細表。 */
const needs = (t: Table) => [...t.fields.flatMap((f) => (f.lookup || f.rollup ? [] : [f.linkTable, f.cell?.table]))].filter((n) => n !== undefined)

/** 選了這幾張，還有哪些一定要一起搬；連到誰就帶誰，一層一層往外找。 */
export function alongWith(tables: readonly Table[], chosen: readonly string[]): string[] {
  const all = new Set(chosen)
  for (const name of all) for (const n of needs(tables.find((t) => t.name === name) ?? { fields: [] } as unknown as Table)) if (tables.some((t) => t.name === n)) all.add(n)
  return [...all]
}

/** 連到這幾張、可以一起選的。 */
export const linkedIn = (tables: readonly Table[], moving: readonly string[]) =>
  tables.filter((t) => !moving.includes(t.name) && !t.practice && needs(t).some((n) => moving.includes(n))).map((t) => t.name)

/** 被連的排前面，連過去時才知道對方在那邊的編號。繞圈的照原本的順序。 */
export function inOrder(tables: readonly Table[], names: readonly string[]): string[] {
  const done: string[] = [], open = new Set<string>()
  const visit = (name: string) => {
    if (done.includes(name) || open.has(name) || !names.includes(name)) return
    open.add(name)
    for (const f of tables.find((t) => t.name === name)?.fields ?? []) if (f.linkTable && !f.lookup) visit(f.linkTable)
    done.push(name)
  }
  names.forEach(visit)
  return done
}
