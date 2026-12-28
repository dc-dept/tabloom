/** 使用者可以自行修正的錯誤；訊息會直接顯示在畫面上。 */
export class UserError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

interface PgError { code: string; column?: string; detail?: string; message: string }

const isPgError = (e: unknown): e is PgError =>
  e instanceof Error && 'code' in e && typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)

/** 把 PostgreSQL 的錯誤碼翻成使用者看得懂的話；不認得的回傳 null。 */
export function explainPgError(e: unknown): UserError | null {
  if (!isPgError(e)) return null
  switch (e.code) {
    case '23502': return new UserError(`「${e.column}」是必填欄位。`)
    case '23503': return new UserError('這筆資料和其他表格的連結有衝突：連結的對象不存在，或還有資料連到它。', 409)
    case '23505': return new UserError('已經有相同的值，這個欄位不允許重複。', 409)
    case '23514': return new UserError('這個值不符合資料庫設定的限制條件。')
    case '22P02': case '22007': case '22008': return new UserError('值的格式不符合欄位類型。')
    case '22001': return new UserError('文字太長，超過欄位上限。')
    case '22003': return new UserError('數字超出欄位允許的範圍。')
    case '42P07': return new UserError('已經有同名的表格。', 409)
    case '42701': return new UserError('這張表已經有同名的欄位。', 409)
    case '2BP01': return new UserError('資料庫裡還有其他物件依賴它，無法刪除。', 409)
    case '0A000': return new UserError(`PostgreSQL 不允許這個變更：${e.message}`, 409)
    case '42501': return new UserError('目前的資料庫帳號沒有權限執行這個動作。', 403)
    default: return null
  }
}
