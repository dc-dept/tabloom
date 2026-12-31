import type { Filter, Table } from '../../../shared/types.ts'
import type { useApi } from '../api.ts'

/** 條件要找的內容已經不在了：整張畫面會是空的，但不是因為都處理完了。 */
export interface Gone { field: string; values: string[]; /** 名單放在哪張表；沒有就是這一欄的選項。 */ list?: string }

/** 只看「是」與「是任何一個」；其中一個還在就不算。 */
export async function findGone(api: ReturnType<typeof useApi>, tables: Table[], table: Table, filters: Filter[], signal?: AbortSignal): Promise<Gone[]> {
  const found = await Promise.all(filters.map(async ({ field, op, value }): Promise<Gone[]> => {
    const f = table.fields.find((x) => x.name === field)
    if (!f || !value?.trim()) return []
    const values = op === 'oneOf' ? value.trim().split(/\s*、\s*/) : op === 'is' || (op === 'contains' && ['multi', 'link'].includes(f.kind)) ? [value] : []
    if (!values.length) return []
    if (f.kind === 'select' || f.kind === 'multi') return f.options?.length && !values.some((v) => f.options!.includes(v)) ? [{ field, values }] : []
    const target = f.kind === 'link' && f.linkTable ? tables.find((t) => t.name === f.linkTable) : undefined
    // 只看得到一部分的人，不知道是不是真的沒有了。
    if (!target?.labelField || target.limit) return []
    const { total } = await api.query(target.name, { match: 'all', filters: [{ field: target.labelField, op: op === 'contains' ? 'contains' : 'oneOf', value: values.join('、') }], sorts: [], search: '', limit: 1, offset: 0 }, signal)
    return total ? [] : [{ field, values, list: target.name }]
  }))
  return found.flat()
}

export const goneText = (gone: Gone[]) => gone.map(({ field, values, list }) => {
  const what = values.map((v) => `「${v}」`).join('')
  return list ? `條件裡的${what}已經不在「${list}」這張表裡` : `條件裡的${what}已經不在「${field}」的選項裡`
}).join('；')
