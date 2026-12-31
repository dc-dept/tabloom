/** 觸發程序（gates.ts）擋下沒有經過同意的修改時用的錯誤碼。 */
export const HELD = 'TB001'
export const NEEDS_YES = '這會動到要負責人同意才能改的內容，用這個方法改不了，所以都沒有動。請直接在表格上改，會送給負責人同意；或請負責人來做。'

/** 使用者可以自行修正的錯誤；訊息會直接顯示在畫面上。 */
/** 收進封存區的表，每一個會寫入的地方都說同一句話。 */
export const SHELVED = '這張表收進封存區了，只能看。要改請先拿回來。'

/** 說不出名稱的，只說有。 */
export const UNSEEN_LINK = '還有你看不到的表連到這裡，請找管理者。'

export class UserError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export interface PgError { code: string; column?: string; constraint?: string; detail?: string; message: string; routine?: string }

export const isPgError = (e: unknown): e is PgError =>
  e instanceof Error && 'code' in e && typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)

/** 把 PostgreSQL 的錯誤碼翻成使用者看得懂的話；不認得的回傳 null。 */
export function explainPgError(e: unknown): UserError | null {
  if (!isPgError(e)) return null
  switch (e.code) {
    case '23502': return new UserError(`「${e.column}」是必填欄位。`)
    // PostgreSQL 18 起，on delete restrict 擋下時用另一個錯誤碼。
    case '23001': case '23503': return new UserError('這筆資料和其他表格的連結有衝突：連結的對象不存在，或還有資料連到它。', 409)
    case '23505': return new UserError('已經有相同的值，這個欄位不允許重複。', 409)
    case '23P01': return new UserError('和另一筆資料衝突，資料庫不允許。', 409)
    case '23514': return new UserError('這個值不符合資料庫設定的限制條件。')
    case '22000': return e.message.startsWith('range lower bound') ? new UserError('開始不能晚於結束。') : null
    case '22P02': case '22007': case '22008': return new UserError('值的格式不符合欄位類型。')
    case '22001': return new UserError('文字太長，超過欄位上限。')
    case '22003': return new UserError('數字超出欄位允許的範圍。')
    case '54000': return new UserError('內容太長，無法檢查是否重複。請縮短，或移除這個欄位的「不能重複」規則。')
    case '42P07': return new UserError('已經有同名的表格。', 409)
    case '42701': return new UserError('這張表已經有同名的欄位。', 409)
    case '2BP01': return new UserError('資料庫裡還有其他物件依賴它，無法刪除。', 409)
    case '0A000': return new UserError(`PostgreSQL 不允許這個變更：${e.message}`, 409)
    case HELD: return new UserError(NEEDS_YES, 409)
    case '42501': return e.routine === 'ExecWithCheckOptions'
      ? new UserError('這筆資料會超出管理者開放給你的範圍，所以不能存。', 403)
      : new UserError('目前的資料庫帳號沒有權限執行這個動作。', 403)
    case '55P03': return new UserError('有人正在大量修改或讀取這張表格，現在不能調整。請過一會兒再試。', 409)
    case '57014': return new UserError('查詢花太久時間，已經停止。請縮小篩選範圍再試。', 503)
    // 讀結構的同時，那張表剛好被刪掉。
    case 'XX000': return /could not open relation|cache lookup failed/.test(e.message) ? new UserError('剛好有人在改表格，請再試一次。', 409) : null
    case '40P01': case '40001': return new UserError('剛好有別人在改同一批資料，這次沒有存。請再試一次。', 409)
    case '53100': return new UserError('資料庫的硬碟空間滿了，這次沒有做完，原本的資料都還在。請管理員空出空間後再試。', 503)
    case '25006': return new UserError('資料庫目前只能看、不能改，可能是負責人停用了，也可能正在維護或空間快滿了。請稍後再試，或告訴管理員。', 503)
    case '53200': return new UserError('資料庫的記憶體不夠，這次沒有做完。請縮小範圍，或過一會兒再試。', 503)
    default: return null
  }
}

/** 連線還在，但對方一直沒有回應。 */
export const isUnanswered = (e: unknown) => e instanceof Error && e.message === 'Query read timeout'

/** 連不上使用者的資料庫時，說明原因；和連線無關的錯誤回傳 null。 */
export function explainConnectError(e: unknown): UserError | null {
  if (!(e instanceof Error) || e instanceof UserError) return null
  if (isUnanswered(e)) return new UserError('資料庫一直沒有回應，請稍後再試。', 503)
  const code = 'code' in e && typeof e.code === 'string' ? e.code : ''
  if (code === '28P01' || code === '28000') return new UserError('資料庫拒絕登入，請確認帳號、密碼與連線設定。', 409)
  // 前面有連線池時，拒絕登入與沒有這個資料庫的代號都一樣，只能看說明。
  if (code === '08P01' && /authentication failed|no such user|login rejected|not allowed to connect/i.test(e.message)) return new UserError('資料庫前面的連線池拒絕登入，請確認帳號與密碼。同事的帳號由 tabloom 建立，連線池要能向資料庫查詢帳號（auth_query）；做不到時請改用直接連到資料庫的位址。', 409)
  if (code === '08P01' && /no such database/i.test(e.message)) return new UserError('伺服器上沒有這個名稱的資料庫。', 409)
  if (code === '3D000') return new UserError('伺服器上沒有這個名稱的資料庫。', 409)
  if (code === '53300') return new UserError('資料庫的連線數已滿，請稍後再試。', 503)
  if (code.startsWith('08') || code.startsWith('57P')) return new UserError('和資料庫的連線中斷，請稍後再試。', 503)
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new UserError('找不到這個主機，請確認位址。', 409)
  if (['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ECONNRESET'].includes(code)) {
    return new UserError('連不上資料庫主機，請確認位址、連接埠與網路。', 409)
  }
  if (/timeout expired|timeout exceeded|Connection terminated/i.test(e.message)) return new UserError('連線到資料庫逾時，請確認位址與網路。', 409)
  if (/does not support SSL/i.test(e.message)) return new UserError('這個資料庫不支援加密連線，請確認加密設定。', 409)
  if (/CERT|SELF_SIGNED|UNABLE_TO_/.test(code)) return new UserError('無法驗證資料庫的憑證，請確認加密設定。', 409)
  return null
}
