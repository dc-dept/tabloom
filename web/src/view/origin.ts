import { useContext } from 'react'
import { conditionText } from '../ui/format.ts'
import { partsOf } from '../../../shared/access/seen.ts'
import { signsFor } from '../../../shared/row/sign.ts'
import type { Condition, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { HOME } from '../platform/hosted.ts'
import { tableHref, viewLink } from '../ui/place.ts'
import { LinkedTables } from '../row/ValueInput.tsx'

/** 一列一件事：名稱與內容。 */
export type Origin = [name: string, value: string][]
interface About { /** 哪個畫面。 */ view?: { id?: string; name: string }; condition?: Condition; /** 條件已經寫成文字的。 */ said?: string; search?: string; /** 裡面是什麼，例如「選取的 3 筆」。 */ what?: string; /** 內容還來自哪些表。 */ also?: Table[] }

const now = () => new Date().toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hour12: false })
const listed = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 下載的 Excel 多一頁「來源」：檔案離開 tabloom 以後，拿到的人才知道是哪天的、問誰、能不能引用。 */
export function useOrigin() {
  const api = useApi(), { db, tables } = useContext(LinkedTables)
  return async (table: Table, { view, condition, search = '', what, also = [], said = condition?.filters.length ? conditionText(condition, table.fields) : '' }: About = {}): Promise<Origin> => {
    // 讀不到是誰負責也要能下載。
    const care = await api.care(table.name).catch(() => null)
    const all = [table, ...also.filter((t) => t !== table)], signs = [...new Map(all.flatMap((t) => signsFor(t, tables)).map((s) => [s.table, s])).values()]
    const parts = [...new Set(all.flatMap((t) => partsOf(t, tables)).map((f) => f.name))], narrow = all.filter((t) => t.limit).map((t) => t.name)
    return [
      ['表格', `${table.name}${view ? `（${view.name}）` : ''}`],
      ...(what ? [['內容', what] as Origin[number]] : []),
      ...(said || search.trim() ? [['條件', [said, search.trim() && `搜尋「${search.trim()}」`].filter(Boolean).join('，')] as Origin[number]] : []),
      ['下載時間', `${now()}，之後的修改不在這份檔案裡`],
      ...(care ? [['負責的人', care.who] as Origin[number]] : []),
      ...(care?.at ? [['最後更新', new Date(care.at).toLocaleDateString('zh-TW')] as Origin[number]] : []),
      ...signs.map((s): Origin[number] => ['注意', `${s.table === table.name ? '' : `「${s.table}」：`}${s.sign.text}${s.sign.instead ? `，請看「${s.sign.instead}」` : ''}`]),
      ...(table.draft ? [['注意', '這張表還是草稿，內容可能會改'] as Origin[number]] : []),
      ...(narrow.length ? [['注意', `只有下載的人看得到的部分，不是${listed(narrow)}的全部`] as Origin[number]] : []),
      ...(parts.length ? [['注意', `${listed(parts)}只算下載的人看得到的資料`] as Origin[number]] : []),
      ['最新的內容', view?.id ? viewLink(db, view.id) : `${HOME}${tableHref(db, table.name)}`],
    ]
  }
}
