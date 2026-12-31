import { createHash } from 'node:crypto'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { uploaded } from './files.ts'
import { MAX_PICTURE, MAX_THUMB, pictureRef, pictureType } from '../../shared/row/pictures.ts'

/**
 * 上傳的圖檔，放在設定資料庫。使用者的表格裡只有代號，所以誰看得到哪一張，跟著那一欄、那一筆的權限走：
 * 每次讀的時候都重新確認（seen.ts），不是知道代號就能看。復原、修改紀錄與回看某一天也因此都能用。
 */
export class Pictures {
  readonly #db: Db
  constructor(db: Db) { this.#db = db }

  async save(database: string, user: string, encoded: string, small: string | undefined) {
    const read = (text: string, max: number) => {
      const data = Buffer.from(text, 'base64')
      if (data.length > max) throw new UserError(`圖片太大，一張最多 ${MAX_PICTURE / 1024 / 1024} MB。`, 413)
      if (!pictureType(data)) throw new UserError('這不是看得懂的圖片，請用 JPG、PNG、GIF 或 WebP。')
      return data
    }
    const data = read(encoded, MAX_PICTURE), thumb = small === undefined ? null : read(small, MAX_THUMB)
    // 小圖也算進代號：同一張圖配上不同的小圖就是另一張，別人先傳的不會蓋掉你的。
    const sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex')
    const hash = thumb ? sha(sha(data) + sha(thumb)) : sha(data)
    await this.#db.query(`insert into tabloom.images (database_id, hash, data, thumb, user_id) values ($1, $2, $3, $4, $5) on conflict do nothing`, [database, hash, data, thumb, user])
    await uploaded(this.#db, database, hash, user)
    return pictureRef(hash)
  }

  /** 能不能看由呼叫的人先確認（seen.ts）；回傳 base64。 */
  async read(database: string, hashes: string[], small: boolean) {
    if (!hashes.length) return new Map<string, string>()
    const { rows } = await this.#db.query<{ hash: string; data: string }>(
      `select hash, translate(encode(${small ? 'coalesce(thumb, data)' : 'data'}, 'base64'), E'\\n', '') as data from tabloom.images where database_id = $1 and hash = any($2)`, [database, hashes])
    return new Map(rows.map((r) => [r.hash, r.data]))
  }
}
