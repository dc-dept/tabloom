// 機密的欄位：同事照原本的權限看得到，但不給其他系統與 AI。
import type pg from 'pg'
import { canSeal, type Field, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { UserError } from '../errors.ts'
import { applyLimit } from './limits.ts'
import { ACCOUNT } from '../table/meta.ts'

/** 直接連資料庫的帳號不經過 tabloom，所以在資料庫裡就要讀不到。only 是只設定這一個帳號。 */
export async function sealAccounts(tx: pg.PoolClient, cat: Catalog, table: Table, only?: string) {
  for (const member of await cat.meta.roles()) {
    if (!member.user.startsWith(ACCOUNT) || (only !== undefined && member.user !== only)) continue
    const saved = (await cat.meta.savedLimitsOf(member.user)).find((l) => l.name === table.name)
    if (!saved?.hidden) await applyLimit(tx, cat, table, { match: 'all', filters: [], columns: saved?.columns }, member)
  }
}

export function checkSealable(cat: Catalog, table: Table, f: Field) {
  if (f.primaryKey) throw new UserError(`「${f.name}」用來分辨每一筆，不能標成機密。`)
  const [cell] = f.cell ? [f.cell.table] : cat.cellsIn(table.name).map((c) => c.table.name)
  if (cell) throw new UserError('這張表一格存一筆，還不能只把其中幾欄標成機密。', 409)
  if (!canSeal(f)) throw new UserError(`「${f.name}」的內容來自別的欄位，請到原本的那一欄標，這裡會跟著一樣。`)
}

/** 內容要搬到別的地方時：搬過去的那一欄不會跟著是機密，所以先停下來。 */
export function checkUnsealed(what: string, ...fields: (Field | undefined)[]) {
  const f = fields.find((x) => x?.sealed)
  if (f) throw new UserError(`「${f.name}」是機密，${what}之後會變成其他系統與 AI 也看得到。請先取消機密，改好之後再標一次。`, 409)
}
