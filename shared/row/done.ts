import type { Field, Filter, ViewConfig } from '../types.ts'

/** 狀態裡代表「不用再管」的那一種。 */
export const DONE = /^(已?完成|已?結案|已?結束|已處理|已歸還|已修好|已付款|已關閉)$/

/** 標成做完用的欄位和選項，例如「狀態」的「已歸還」。 */
export function finishOf<F extends Pick<Field, 'kind' | 'options'>>(fields: F[]): { field: F; option: string } | null {
  for (const field of fields) {
    const option = field.kind === 'select' ? field.options?.find((o) => DONE.test(o)) : undefined
    if (option) return { field, option }
  }
  return null
}

/** 提醒看的是日期時，已經做完的不用再提醒；自己有把狀態寫進條件的照他寫的。 */
export function unfinished(fields: Pick<Field, 'name' | 'kind' | 'options'>[], { match, filters }: Pick<ViewConfig, 'match' | 'filters'>): Filter[] {
  const finish = finishOf(fields)
  if (!finish || match !== 'all' || filters.some((f) => f.field === finish.field.name)) return filters
  if (!filters.some((x) => fields.some((f) => f.name === x.field && (f.kind === 'date' || f.kind === 'datetime')))) return filters
  return [...filters, ...finish.field.options!.filter((o) => DONE.test(o)).map((value): Filter => ({ field: finish.field.name, op: 'isNot', value }))]
}
