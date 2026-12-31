import { guessKind } from '../../../shared/import/csv.ts'
import { placeIn } from '../../../shared/table/spread.ts'
import type { Table } from '../../../shared/types.ts'
import type { DatabaseApi } from '../api.ts'

/**
 * 檔案裡多出來的欄位加進表格，回傳加好以後的表格與每一欄的名稱。
 * 每月一欄、內容存在明細表的，新的一個月也要存進明細表，合計與圖才算得到。
 */
export async function widen(api: DatabaseApi, table: Table, added: { name: string; cells: string[] }[]): Promise<{ table: Table; names: string[] }> {
  const names: string[] = []
  for (const { name, cells } of added) {
    const place = placeIn(table, name.trim())
    names.push((place ? await api.addCell(table.name, { detail: place.detail, name: name.trim(), at: place.at, value: place.value }) : await api.addField(table.name, { name, kind: guessKind(cells, name) })).name)
    table = (await api.tables()).tables.find((t) => t.name === table.name)!
  }
  return { table, names }
}
