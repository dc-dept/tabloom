import { createHash } from 'node:crypto'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { MAX_FILE } from '../../shared/row/files.ts'

/** 一次讀多少出來；很多人同時下載大檔案時，記憶體才不會不夠。 */
const PIECE = 1024 * 1024

/** 記下這個人手上本來就有這份內容。 */
export const uploaded = (db: Db, database: string, hash: string, user: string) =>
  db.query('insert into tabloom.uploads values ($1, $2, $3) on conflict do nothing', [database, hash, user])

/** 附件和圖片一樣放在設定資料庫，使用者的表格裡只有代號與檔名，所以權限也跟著格子走，見 pictures.ts。 */
export class Files {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async save(database: string, user: string, encoded: string) {
    const data = Buffer.from(encoded, 'base64')
    if (!data.length) throw new UserError('這個檔案是空的。')
    if (data.length > MAX_FILE) throw new UserError(`檔案太大，一個最多 ${MAX_FILE / 1024 / 1024} MB。`, 413)
    const hash = createHash('sha256').update(data).digest('hex')
    await this.#db.query('insert into tabloom.files (database_id, hash, data, user_id) values ($1, $2, $3, $4) on conflict do nothing', [database, hash, data, user])
    await uploaded(this.#db, database, hash, user)
    return hash
  }

  async size(database: string, hash: string) {
    const { rows: [r] } = await this.#db.query<{ size: number }>('select length(data) as size from tabloom.files where database_id = $1 and hash = $2', [database, hash])
    if (!r) throw new UserError('找不到這個檔案。', 404)
    return r.size
  }

  async *read(database: string, hash: string, size: number) {
    for (let at = 1; at <= size; at += PIECE) {
      const { rows: [r] } = await this.#db.query<{ piece: Buffer }>('select substring(data from $3 for $4) as piece from tabloom.files where database_id = $1 and hash = $2', [database, hash, at, PIECE])
      if (!r) throw new Error('檔案在下載途中被移除')
      yield r.piece
    }
  }
}
