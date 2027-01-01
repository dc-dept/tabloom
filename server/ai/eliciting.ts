import { createHash } from 'node:crypto'
import { isBorrowed, type Field, type Table } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { listRows } from '../row/rows.ts'
import { WhichError, type RowInput } from './assistant.ts'
import type { Caller, Reader } from './data.ts'

// 反問（MCP 的 elicitation）：少了要填的、分不出是哪一筆時，AI 軟體直接跳出小表單讓本人填，填完接著做。
// 只用來補資料，不能代替本人在 tabloom 按「對」：表單的回答是 AI 軟體代傳的，這裡分不出是不是他按的。
// 對方不支援時完全不出現，照舊由 AI 在對話裡問。

/** 一次最多問幾項；再多就不如在對話裡說清楚。 */
const MAX = 8
/** 選項太多時改成自己打字。 */
const MAX_CHOICES = 50
const MINUTES = 30
/** 標準規定不能用表單問密碼這類東西。 */
const SECRET = /密碼|口令|金鑰|驗證碼|信用卡|password|passwd|secret|token|api.?key/i

export const ASKS = ['add_rows', 'update_rows']
interface Args { table: string; rows: (RowInput & { ask?: string[] })[] }

const NOTE = '他沒有說、又一定要知道才能送的欄位，把欄位名稱寫在這裡，不要自己猜，也不必先在對話裡問：會直接跳出小表單請他填，填完就接著送出。不一定要填的不要寫'
/** 對方會跳表單時，每一筆多一格可以寫要問哪幾欄。 */
export function withAsk(schema: object): object {
  const s = schema as { properties: { rows: { items: { properties: { values: object } } } } }, { rows } = s.properties
  return { ...s, properties: { ...s.properties, rows: { ...rows, items: { ...rows.items, properties: { ...rows.items.properties, /* 要改的那一欄可能就是要問的。 */ values: { ...rows.items.properties.values, minItems: 0 }, ask: { type: 'array', maxItems: MAX, items: { type: 'string', maxLength: 400 }, description: NOTE } } } } } }
}

/** 一格要問的；pick 是問哪一筆。 */
interface Slot { key: string; row: number; field?: string; pick?: string[] }
type Answer = { row: number; field: string; value: string } | { row: number; id: string }
/** 交給對方帶回來的；加密過，只有這個人、這一次的內容用得到。 */
interface State { of: string; until: number; slots: Slot[]; had: Answer[] }
export interface Seal { close: (state: object) => string; open: (sealed: string) => unknown }
export interface Form { message: string; schema: object; state: string }

const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, stable(x)])) : v)
const digest = (tool: string, args: unknown) => createHash('sha256').update(JSON.stringify([tool, stable(args)])).digest('base64url')

/** 這種欄位表單畫得出來的樣子；圖片、附件與連到好幾筆的做不到。 */
async function shapeOf({ db, cat }: Reader, f: Field): Promise<object | null> {
  if (SECRET.test(f.name)) return null
  switch (f.kind) {
    case 'text': case 'longtext': return { type: 'string', minLength: 1 }
    case 'number': return { type: 'number' }
    case 'checkbox': return { type: 'boolean' }
    case 'date': return { type: 'string', format: 'date' }
    case 'datetime': return { type: 'string', format: 'date-time' }
    case 'person': return { type: 'string', minLength: 1, description: '同事的 email' }
    case 'select': return f.options?.length ? { type: 'string', enum: f.options } : null
    case 'multi': return f.options?.length ? { type: 'array', minItems: 1, items: { type: 'string', enum: f.options } } : null
    case 'link': {
      const to = cat.tables.find((t) => t.name === f.linkTable), label = to?.labelField
      if (!to || !label) return null
      const { rows, total } = await listRows(db, cat, to, { match: 'all', filters: [], search: '', sorts: [{ field: label, desc: false }], limit: MAX_CHOICES, offset: 0 }, { email: '' })
      const names = rows.flatMap((r) => { const n = r.labels[label] ?? r.values[label]; return n ? [String(n)] : [] })
      // 有同名的就分不出來，讓他寫編號。
      return total <= MAX_CHOICES && names.length && new Set(names).size === names.length ? { type: 'string', enum: names } : { type: 'string', minLength: 1, description: `「${to.name}」的名稱或編號` }
    }
    default: return null
  }
}

/** 這一筆叫什麼，問好幾筆時才分得出來。 */
const nameOf = (table: Table, { values }: RowInput, i: number) => `第 ${i + 1} 筆${((v) => (v ? `「${String(v).slice(0, 30)}」` : ''))(values.find((v) => v.field === table.labelField)?.value)}`

/** 還要問什麼：AI 說要問的，以及新增時沒有填的必填欄位。問不了的直接說明，讓 AI 在對話裡問。 */
async function lacking(reader: Reader, tool: string, { table: name, rows }: Args): Promise<{ slots: Slot[]; properties: Record<string, object>; message: string } | null> {
  const table = reader.cat.tables.find((t) => t.name === name)
  // 沒有這張表、不能改的，照平常的路走，說法才會一樣。
  if (!table || !table.can[tool === 'add_rows' ? 'insert' : 'update']) return null
  const slots: Slot[] = [], properties: Record<string, object> = {}, cannot: string[] = []
  for (const [i, row] of rows.entries()) {
    const given = new Set(row.values.filter((v) => v.value !== null && v.value !== '').map((v) => v.field))
    const must = tool === 'add_rows' ? table.fields.filter((f) => f.required && !f.readonly && !f.primaryKey && !isBorrowed(f)).map((f) => f.name) : []
    for (const want of new Set([...row.ask ?? [], ...must])) {
      if (given.has(want)) continue
      const f = reader.cat.field(table, want), shape = f.readonly ? null : await shapeOf(reader, f)
      if (!shape) { if (row.ask?.includes(want)) cannot.push(want); continue }
      const title = rows.length > 1 ? `${nameOf(table, row, i)}的${want}` : want, key = rows.length > 1 ? `${i + 1}. ${want}` : want
      slots.push({ key, row: i, field: want })
      properties[key] = { title, ...(f.note && { description: f.note.slice(0, 200) }), ...shape }
    }
  }
  if (cannot.length) throw new UserError(`還沒有送出：${cannot.map((c) => `「${c}」`).join('、')}不能用表單填。請直接在對話裡問本人，再把內容寫在 values，並從 ask 拿掉。`)
  if (!slots.length) return null
  if (slots.length > MAX) throw new UserError(`還沒有送出：一次要問 ${slots.length} 項太多了，最多 ${MAX} 項。請先在對話裡問清楚，或分開送。`)
  return { slots, properties, message: `要${tool === 'add_rows' ? '新增到' : '修改'}「${name}」，還差 ${slots.length} 項。填完還沒有寫入，會再給你看一次。` }
}

const said = (v: unknown) => (Array.isArray(v) ? v.join('、') : typeof v === 'boolean' || typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '')

function fill(rows: Args['rows'], answers: Answer[]): RowInput[] {
  const next = rows.map(({ ask: _, ...r }): RowInput => ({ ...r, values: [...r.values] }))
  for (const a of answers) {
    const row = next[a.row]!
    if ('id' in a) { row.id = a.id; row.sure = true; continue }
    row.values = [...row.values.filter((v) => v.field !== a.field), { field: a.field, value: a.value }]
    // 核對依據時，他補填的也是依據。
    if (row.source) row.source = `${row.source}（他補填：${a.field} ${a.value}）`
  }
  return next
}

export type Asked = { ask: Form } | { stop: string } | { result: object; /** 他補填了什麼，讓 AI 知道。 */ filled: string[] }

/** 送出新增或修改；缺什麼就先回一份表單，對方帶著回答再送一次同樣的內容。run 是真的去做。 */
export async function asking(caller: Caller, tool: string, args: Args, /** 對方送來的整份內容，重送時要一樣。 */ whole: unknown, seal: Seal, back: { state?: unknown; responses?: unknown }, run: (args: Args) => Promise<object>): Promise<Asked> {
  const of = digest(tool, whole), had: Answer[] = []
  if (typeof back.state === 'string') {
    const was = seal.open(back.state) as State | null
    if (!was || was.of !== of || was.until < Date.now()) return { stop: '還沒有送出：這份表單已經過期，或和現在要送的內容不同。請重新送一次，不要沿用舊的回答。' }
    const got = (back.responses as { fill?: { action?: unknown; content?: Record<string, unknown> } } | undefined)?.fill
    if (got?.action !== 'accept') return { stop: `還沒有送出，因為本人${got?.action === 'decline' ? '選擇不填' : '關掉了表單'}（${was.slots.map((s) => s.key).join('、')}）。不要自己猜，也不要馬上再跳一次；問他要先空著、之後再補，還是不送了。` }
    had.push(...was.had)
    for (const s of was.slots) {
      const text = said(got.content?.[s.key])
      if (s.pick) { const at = /^(\d+)\./.exec(text)?.[1], id = at && s.pick[Number(at) - 1]; if (id) had.push({ row: s.row, id }) }
      else if (text) had.push({ row: s.row, field: s.field!, value: text })
    }
  }
  const form = (slots: Slot[], properties: Record<string, object>, message: string): Asked => ({ ask: { message, schema: { type: 'object', properties, required: Object.keys(properties) },
    state: seal.close({ of, until: Date.now() + MINUTES * 60_000, slots, had } satisfies State) } })
  const asks = args.rows.map((r) => r.ask), rows = fill(args.rows, had)
  const need = await caller.read((r) => lacking(r, tool, { ...args, rows: rows.map((x, i) => ({ ...x, ...(asks[i] && { ask: asks[i] }) })) }))
  if (need) return form(need.slots, need.properties, need.message)
  try {
    return { result: await run({ ...args, rows }), filled: had.flatMap((a) => ('field' in a ? [`${a.field}：${a.value}`] : [])) }
  } catch (e) {
    if (!(e instanceof WhichError)) throw e
    return form([{ key: '哪一筆', row: e.row, pick: e.fits.map((f) => f.id) }], { 哪一筆: { type: 'string', title: '哪一筆', enum: e.fits.map((f, i) => `${i + 1}. ${f.text}`) } }, `「${args.table}」有 ${e.fits.length} 筆都符合，要改的是哪一筆？`)
  }
}
