import { isBorrowed, type CellValue, type Field, type OpenForm, type Table, type ViewConfig } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'

// 開放給全公司填的表單。填的人不是成員，由 tabloom 用管理者的帳號代為新增，
// 所以這裡只能交出表單本身：看不到表格裡的任何內容，也不能從成功或失敗猜出來。

/** 不論是沒有這份、沒有開放，還是在別的資料庫，都說一樣的話。 */
export const NO_FORM = '打不開這個連結：那個畫面已經刪除，或是還沒有開放給你。'
const REFUSED = '沒有送出：有些內容這張表不能收。請檢查一次，還是不行就告訴給你連結的人。'

export async function openForm(db: Db, database: string, id: string) {
  const { rows: [view] } = await db.query<{ name: string; table_name: string; config: ViewConfig }>(
    `select name, table_name, config from tabloom.views where database_id::text = $1 and id::text = $2 and kind = 'form' and owner is null and (config ->> 'anyone')::boolean`, [database, id])
  if (!view?.config.form) throw new UserError(NO_FORM, 404)
  return view
}

/** 不能重複或不能撞期的欄位：填的人試著送，就猜得出已經有哪些。包含在 tabloom 之外加上的。 */
async function guessable(db: Db, cat: Catalog, table: Table) {
  const { rows } = await db.query<{ name: string }>(
    `with own as (select indexrelid as id, indkey from pg_index where indrelid = $1::regclass and (indisunique or indisexclusion))
     select distinct a.attname as name from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and (
       exists (select from own where a.attnum = any(own.indkey))
       or exists (select from own join pg_depend d on d.refclassid = 'pg_class'::regclass and d.refobjid = a.attrelid and d.refobjsubid = a.attnum
            and ((d.classid = 'pg_class'::regclass and d.objid = own.id)
              or (d.classid = 'pg_constraint'::regclass and d.objid in (select oid from pg_constraint where conindid = own.id)))))`, [cat.ref(table)])
  return new Set(rows.map((r) => r.name))
}

/** 會交出別張表的內容或同事 email 的，不能問。 */
const reveals = (f: Field) => !!f.linkTable || !!f.via || f.kind === 'link' || f.kind === 'links' || f.kind === 'person' || isBorrowed(f)

/** 每一題，以及為什麼不能開放；沒有問題時是 null。drop 是拿掉就能開放的那幾題。 */
export async function openQuestions(db: Db, cat: Catalog, table: Table, config: ViewConfig) {
  const { fields: picked, required } = config.form!
  const asked = table.fields.filter((f) => !f.readonly && (f.required || picked.includes(f.name)))
  const quoted = (list: Field[]) => list.map((f) => `「${f.name}」`).join('')
  const unique = await guessable(db, cat, table)
  const wrong = asked.filter(reveals), twice = asked.filter((f) => !reveals(f) && unique.has(f.name))
  const problem = !asked.length ? '這份表單還沒有問題。'
    : wrong.length ? `${quoted(wrong)}要從別張表或同事名單裡挑，沒受邀的人就會看到那些內容。`
    : twice.length ? `${quoted(twice)}不能重複或不能撞期，沒受邀的人試著送，就猜得出已經有哪些。` : null
  const blocked = [...wrong, ...twice], must = blocked.filter((f) => f.required)
  const drop = blocked.length < asked.length && !must.length ? blocked.map((f) => f.name) : []
  return { asked, problem: problem && must.length ? `${problem}${quoted(must)}一定要填，不能從表單拿掉，所以這張表的表單不能開放。` : problem, drop, isRequired: (f: Field) => f.kind !== 'checkbox' && (f.required || required.includes(f.name)) }
}

/** 填的人看得到的只有這些：問題、選項與說明。表格的名稱、說明與其他欄位都不交出去。 */
export function sheetOf(name: string, config: ViewConfig, { asked, isRequired }: Awaited<ReturnType<typeof openQuestions>>): OpenForm {
  return { name, intro: config.form!.intro, questions: asked.map((f) => ({ name: f.name, kind: f.kind, required: isRequired(f), ...(f.options && { options: f.options }) })) }
}

export function checkAnswers({ asked, isRequired }: Awaited<ReturnType<typeof openQuestions>>, values: Record<string, CellValue>) {
  // 不說是「沒有這一欄」還是「沒有問」，免得一個一個試出表格有哪些欄位。
  if (Object.keys(values).some((n) => !asked.some((f) => f.name === n))) throw new UserError('這份表單剛改過，請重新整理再填一次。', 409)
  const blank = (v: CellValue | undefined) => v === undefined || v === null || (typeof v === 'string' && !v.trim())
  const missing = asked.filter((f) => isRequired(f) && blank(values[f.name]))
  if (missing.length) throw new UserError(`請填寫「${missing[0]!.name}」。`)
}

/** 資料庫的錯誤可能寫出已經有的內容，所以一律換成同一句。 */
export const hideReason = (e: unknown) => (e instanceof UserError && e.status === 400 ? e : new UserError(REFUSED, 409))

/** 每個人十分鐘內最多送幾份；再多就不像是人在填。 */
const MAX_SENT = 30, WINDOW = 10 * 60_000
export class SendLimit {
  readonly #sent = new Map<string, number[]>()
  check(user: string) {
    const now = Date.now()
    for (const [u, times] of this.#sent) if (times.at(-1)! < now - WINDOW) this.#sent.delete(u)
    const recent = (this.#sent.get(user) ?? []).filter((t) => t > now - WINDOW)
    if (recent.length >= MAX_SENT) throw new UserError('送出的次數太多，請十分鐘後再試。', 429)
    this.#sent.set(user, [...recent, now])
  }
}
