// AI 想做的事：先列出來給本人看，本人按「對」以後，畫面呼叫的就是他自己動手時用的那些功能。
import type { Content } from '../measure/api.ts'
import type { Scope } from '../measure/recipe.ts'
import type { EditableKind, FieldKind } from '../table/kinds.ts'
import type { Proposal } from '../types.ts'

export type FieldAsk =
  | { do: 'add'; field: string; kind: EditableKind; options?: string[]; linkTable?: string }
  | { do: 'rename'; field: string; to: string }
  | { do: 'kind'; field: string; kind: EditableKind }
  /** 只加選項、改選項的名稱；拿掉選項會動到已填的資料，由本人在畫面上做。 */
  | { do: 'options'; field: string; add?: string[]; rename?: { from: string; to: string }[] }

/** rows：救回時是保留的編號，刪除時是資料的編號。 */
export type AskBody = ({ table: string } & ({ about: 'fields'; changes: FieldAsk[] } | { about: 'restore' | 'remove'; rows: string[] } | { about: 'guests'; /** 自己的草稿要多給誰看。 */ people: { user: string; email: string }[] })) | ShareBody | SeeBody | TellBody | MeasureBody
/** 告訴維護的人：有 row 的是那一筆寫錯了，沒有的是缺哪一類資料；缺的資料沒有對應的表時不寫 table，交給管理者。 */
export interface TellBody { about: 'tell'; table?: string; row?: string; changes: Proposal[]; note: string }
/** 開放一張表給已經在用的同事：打開「誰看得到」，先幫他選好，由本人儲存。 */
export interface SeeBody { about: 'see'; table: string; people: string[] }
/** 分享給誰：填好邀請的畫面，由本人按。tables 是只給看這幾張，沒有寫就是全部；day 是可以用到哪一天。 */
export interface ShareBody { about: 'share'; people: string[]; access: 'view' | 'edit'; tables?: string[]; day?: string }
/** key 是哪一個 AI；until 是連結到什麼時候有效。 */
export type Ask = AskBody & { key: string; until: string }
export type FieldAsks = Extract<Ask, { about: 'fields' }>
export type RowsAsk = Extract<Ask, { about: 'restore' | 'remove' }>
export type GuestsAsk = Extract<Ask, { about: 'guests' }>
export type SeeAsk = Extract<Ask, { about: 'see' }>
export type ShareAsk = Extract<Ask, { about: 'share' }>
/** 告訴一個算法的負責人：數字不對，或想改成什麼。says 是伺服器照 send 寫好、給本人看的整份內容。 */
export interface MeasureBody { about: 'measure'; measure: string; name: string; says: { label: string; text: string }[]; send: { do: 'wrong'; scope: Scope; expected: string | null; note: string } | { do: 'change'; base: number; next: Content; why: string; zone: string } }
export type TellAsk = Extract<Ask, { about: 'tell' }>
export type MeasureAsk = Extract<Ask, { about: 'measure' }>

export const ASK_DAYS = 7
export const MAX_ASKS = 20

interface Known { name: string; kind: FieldKind; options?: string[] | null }

/**
 * 連結可能過幾天才打開，也可能打開兩次：照現在的欄位，看這一項是還沒做、已經是這樣，還是做不了了。
 * 依序看，前面改過的名稱後面認得。
 */
export function standing(changes: FieldAsk[], fields: Known[]): ('open' | 'done' | 'gone')[] {
  const now = new Map(fields.map((f) => [f.name, f]))
  return changes.map((c) => {
    const f = now.get(c.field)
    if (c.do === 'add') {
      if (f) return f.kind === c.kind ? 'done' : 'gone'
      now.set(c.field, { name: c.field, kind: c.kind, options: c.options ?? [] })
      return 'open'
    }
    if (c.do === 'rename') {
      if (!f) return now.has(c.to) ? 'done' : 'gone'
      if (now.has(c.to)) return 'gone'
      now.delete(c.field); now.set(c.to, { ...f, name: c.to })
      return 'open'
    }
    if (!f) return 'gone'
    if (c.do === 'kind') {
      if (f.kind === c.kind) return 'done'
      now.set(c.field, { ...f, kind: c.kind })
      return 'open'
    }
    if (f.kind !== 'select' && f.kind !== 'multi') return 'gone'
    const had = f.options ?? [], next = optionsAfter(c, had)
    if (next.length === had.length && next.every((o) => o.was === o.name)) return 'done'
    now.set(c.field, { ...f, options: next.map((o) => o.name) })
    return 'open'
  })
}

/** 改完以後全部的選項；已經改過名稱、已經有的不重複。 */
export function optionsAfter({ add = [], rename = [] }: Extract<FieldAsk, { do: 'options' }>, had: string[]): { name: string; was?: string }[] {
  const to = new Map(rename.filter((r) => had.includes(r.from) && !had.includes(r.to)).map((r) => [r.from, r.to]))
  const kept = had.map((o) => ({ name: to.get(o) ?? o, was: o }))
  return [...kept, ...[...new Set(add)].filter((a) => !kept.some((k) => k.name === a)).map((name) => ({ name }))]
}
