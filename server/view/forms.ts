import { questionsNow, renameRules, ruleOf, type Rules } from '../../shared/view/formRules.ts'
import { isBorrowed, splitMulti, type AgreedField, type CellValue, type Field, type OpenForm, type Table, type ViewConfig } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

// 開放給全公司填的表單。填的人不是成員，由 tabloom 用管理者的帳號代為新增，
// 所以這裡只能交出表單本身：看不到表格裡的任何內容，也不能從成功或失敗猜出來。

/** 不論是沒有這份、沒有開放，還是在別的資料庫，都說一樣的話。 */
export const NO_FORM = '打不開這個連結：那個畫面已經刪除，或是還沒有開放給你。'
const REFUSED = '沒有送出：有些內容這張表不能收。請檢查一次，還是不行就告訴給你連結的人。'

export async function openForm(db: Db, database: string, id: string) {
  const { rows: [view] } = await db.query<{ name: string; table_name: string; config: ViewConfig }>(
    `select name, table_name, config from tabloom.views where database_id::text = $1 and id::text = $2 and kind = 'form' and owner is null and jsonb_typeof(config -> 'anyone') = 'array'`, [database, id])
  if (!view?.config.form) throw new UserError(NO_FORM, 404)
  return view
}

/**
 * 從成功或失敗猜得出已有內容的欄位：不能重複、不能撞期，或要在別張表裡找得到的。包含在 tabloom 之外加上的。
 * 算出來的欄位有這種規定時，它依據的每一欄也算；分區的表連每一個分區一起看。
 */
async function guessable(db: Db, cat: Catalog, table: Table) {
  const { rows } = await db.query<{ name: string }>(
    `with recursive rel as (select $1::regclass::oid as id union select relid::oid from pg_partition_tree($1::regclass)),
     own as (select indrelid as rel, indexrelid as id, indkey::int2[] as keys from pg_index where indrelid in (select id from rel) and (indisunique or indisexclusion)),
     used as (
       select a.attrelid as rel, a.attnum from pg_attribute a where a.attrelid in (select id from rel) and a.attnum > 0 and (
         exists (select from own where own.rel = a.attrelid and a.attnum = any(own.keys))
         or exists (select from pg_constraint c where c.conrelid = a.attrelid and c.contype = 'f' and a.attnum = any(c.conkey))
         or exists (select from own join pg_depend d on d.refclassid = 'pg_class'::regclass and d.refobjid = a.attrelid and d.refobjsubid = a.attnum
              and ((d.classid = 'pg_class'::regclass and d.objid = own.id)
                or (d.classid = 'pg_constraint'::regclass and d.objid in (select oid from pg_constraint where conindid = own.id)))))
       union
       select used.rel, d.refobjsubid::int2 from used join pg_attrdef e on e.adrelid = used.rel and e.adnum = used.attnum
         join pg_depend d on d.classid = 'pg_attrdef'::regclass and d.objid = e.oid and d.refclassid = 'pg_class'::regclass and d.refobjid = e.adrelid and d.refobjsubid > 0)
     select distinct a.attname as name from pg_attribute a join used on used.rel = a.attrelid and used.attnum = a.attnum`, [cat.ref(table)])
  return new Set(rows.map((r) => r.name))
}

/** 會交出別張表的內容或同事 email 的，不能問。 */
const reveals = (f: Field) => f.kind === 'image' || f.kind === 'file' || !!f.linkTable || !!f.via || f.kind === 'link' || f.kind === 'links' || f.kind === 'person' || isBorrowed(f)

export const askedIn = (table: Table, config: ViewConfig) => table.fields.filter((f) => !f.readonly && (f.required || config.form!.fields.includes(f.name)))

/** 每一題，以及為什麼不能開放；沒有問題時是 null。drop 是拿掉就能開放的那幾題。 */
export async function openQuestions(db: Db, cat: Catalog, table: Table, config: ViewConfig) {
  const asked = askedIn(table, config)
  const quoted = (list: Field[]) => list.map((f) => `「${f.name}」`).join('')
  const unique = await guessable(db, cat, table)
  const wrong = asked.filter(reveals), twice = asked.filter((f) => !reveals(f) && unique.has(f.name))
  const problem = !asked.length ? '這份表單還沒有問題。'
    : wrong.length ? `${quoted(wrong)}擋住了：要從名單裡挑，每個人都會看到整份名單。`
    : twice.length ? `${quoted(twice)}擋住了：它有不能重複、撞期這類規定，試著送就猜得出已經有哪些。` : null
  const blocked = [...wrong, ...twice], must = blocked.filter((f) => f.required)
  const drop = blocked.length < asked.length && !must.length ? blocked.map((f) => f.name) : []
  return { asked, leaks: (f: Field) => reveals(f) || unique.has(f.name), problem: problem && must.length ? `${problem}${quoted(must)}一定要填，不能從表單拿掉，所以這張表的表單不能開放。` : problem, drop }
}

/** 記下管理者同意的是哪些題目、當時是什麼類型、有哪些選項。 */
export const agree = (asked: Field[], leaks: (f: Field) => boolean): AgreedField[] => asked.filter((f) => !leaks(f)).map((f) => ({ name: f.name, kind: f.kind, ...(f.options && { options: f.options }) }))

/**
 * 只留下管理者同意過的：能改畫面的同事後來加的題目、換過類型的欄位與新的選項，等他再同意才給大家看。
 * 資料庫規定要填的那一題還沒同意時，整份先停下來。
 */
export function onlyAgreed(asked: Field[], agreed: AgreedField[]) {
  const kept = asked.flatMap((f) => {
    const was = agreed.find((a) => a.name === f.name && a.kind === f.kind)
    const options = f.options?.filter((o) => was?.options?.includes(o))
    return was && (!f.options || options!.length) ? [{ ...f, ...(options && { options }) }] : []
  })
  const names = new Set(kept.map((f) => f.name))
  return kept.length && asked.every((f) => names.has(f.name) || !f.required) ? kept : null
}

/** 條件也會寫出題目與選項的名稱，所以只留下這些題目裡有的。 */
function rulesFor(asked: Field[], form: Rules): Rules {
  const names = new Set(asked.map((f) => f.name))
  const rules = renameRules(form, (name) => (names.has(name) ? name : null))
  const trim = (key: 'when' | 'must') => Object.fromEntries(Object.keys(rules[key] ?? {}).flatMap((name) => {
    const rule = ruleOf(asked, rules, name, key)
    if (!rule) return []
    const options = asked.find((f) => f.name === rule.field)!.options
    // 用不到的內容也不交出去，免得不經管理者同意就放進別的文字。
    const { field, op, values = [] } = rule
    const kept = op === 'is' ? values.filter((v) => options?.includes(v)) : op === 'gte' || op === 'lt' ? values.slice(0, 1).filter((v) => v.trim() && Number.isFinite(Number(v))) : null
    return [[name, { field, op, ...(kept && { values: kept }) }]]
  }))
  return renameRules({ when: trim('when'), must: trim('must') }, (name) => name)
}

/** 填的人看得到的只有這些：問題、選項與說明。表格的名稱、說明與其他欄位都不交出去。 */
export function sheetOf(name: string, config: ViewConfig, asked: Field[]): OpenForm {
  const { intro, required, ...form } = config.form!
  return { name, intro, questions: asked.map((f) => ({ name: f.name, kind: f.kind, required: f.kind !== 'checkbox' && (f.required || required.includes(f.name)), ...(f.options && { options: f.options }) })), ...rulesFor(asked, form) }
}

/**
 * 照表單檢查答案，回傳真正要存的：依答案藏起來的題目，送了什麼都不存，也不必填。
 * 誰來填都用這一個；沒受邀的人另外要經過 checkOptions。
 */
export function checkAnswers(asked: Field[], config: ViewConfig, values: Record<string, CellValue>) {
  // 不說是「沒有這一欄」還是「沒有問」，免得一個一個試出表格有哪些欄位。
  if (Object.keys(values).some((n) => !asked.some((f) => f.name === n))) throw new UserError('這份表單剛改過，請重新整理再填一次。', 409)
  // 「t」、「yes」資料庫也當成是，但條件看不懂，會繞過後面的必填。
  for (const f of asked) if (f.kind === 'checkbox' && ![undefined, null, true, false].includes(values[f.name] as boolean)) throw new UserError(`「${f.name}」只能勾或不勾。`)
  const shown = questionsNow(asked, config.form!, values)
  const missing = shown.find((q) => q.must && blank(values[q.field.name]))
  if (missing) throw new UserError(`請填寫「${missing.field.name}」。`)
  return Object.fromEntries(shown.flatMap(({ field: { name } }) => (values[name] === undefined ? [] : [[name, values[name]]])))
}
const blank = (v: CellValue | undefined) => v === undefined || v === null || (typeof v === 'string' && !v.trim())

/** 還沒同意給大家看的選項，也不能從這裡試出有沒有。 */
export function checkOptions(asked: Field[], values: Record<string, CellValue>) {
  for (const f of asked) {
    const value = values[f.name]
    if (f.options && !blank(value) && (f.kind === 'multi' ? splitMulti(value!) : [String(value)]).some((o) => !f.options!.includes(o))) throw new UserError(`「${f.name}」請從選項裡挑。`)
  }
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
