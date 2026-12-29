import { createHash } from 'node:crypto'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { MAX_PICTURE, MAX_THUMB, pictureRef, pictureType } from '../shared/pictures.ts'

/**
 * 上傳的圖檔，放在設定資料庫。使用者的表格裡只有代號，所以誰看得到哪一張，跟著那一欄、那一筆的權限走：
 * 看不到那一格的人拿不到代號，而代號是內容的雜湊值，猜不出來。復原、修改紀錄與回看某一天也因此都能用。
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
    const hash = createHash('sha256').update(data).digest('hex')
    await this.#db.query(`insert into tabloom.images (database_id, hash, data, thumb, user_id) values ($1, $2, $3, $4, $5) on conflict do nothing`, [database, hash, data, thumb, user])
    return pictureRef(hash)
  }

  async read(database: string, hash: string, small: boolean) {
    const { rows: [r] } = await this.#db.query<{ data: Buffer }>(
      `select ${small ? 'coalesce(thumb, data)' : 'data'} as data from tabloom.images where database_id = $1 and hash = $2`, [database, hash])
    if (!r) throw new UserError('找不到這張圖片。', 404)
    return { data: r.data, type: pictureType(r.data)! }
  }
}
