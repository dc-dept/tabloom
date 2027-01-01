import { isBorrowed, seesAll, splitMulti, type CellValue, type Field, type FieldEdit, type Row } from '../../shared/types.ts'
import { find, isDate, record, toNumber, WHEN, type ChangesInput, type Reader } from './data.ts'
import { UserError } from '../errors.ts'
import { nameOf, net, type RowHistory, type Span, type Who } from '../row/history.ts'
import { codesOf, getRows } from '../row/rows.ts'
import type { Owner, Trash } from '../row/trash.ts'

// 個人金鑰的 AI 問「這段時間改了什麼」。看得到的和本人在畫面上的修改紀錄、最近刪除一樣，不會更多。
// 查不到的一定要說出來，免得把沒有紀錄當成沒有改過。

const YEAR = 365 * 86_400_000
/** 一格改很多次時，只列最近這幾次。 */
const STEPS = 30
const REMOVED = 100
const UNSEEN = '（看不到或已經刪除的資料）'

function timeOf(name: string, text: string) {
  const at = Date.parse(text)
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(text) || Number.isNaN(at) || !isDate(text.slice(0, 10))) throw new UserError(`${name}「${text}」看不懂，${WHEN}。`)
  return at
}

/** 用對方寫的時區說時間，才不會算錯是哪一天。 */
function clock(from: string) {
  const [, sign, h, m] = /([+-])(\d\d):(\d\d)$/.exec(from) ?? []
  const shift = sign ? (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m)) * 60_000 : 0
  return (at: string | number) => new Date(new Date(at).getTime() + shift).toISOString().replace(/\.\d+Z$/, sign ? `${sign}${h}:${m}` : 'Z')
}

/** 編號換成名稱；連到的看不到時要說出來，不能像是空白。 */
function shown(f: Field, value: CellValue, labels: FieldEdit['labels']): CellValue | string[] {
  if (value === null) return null
  const named = (id: string) => (id in labels ? labels[id] ?? `#${id}` : UNSEEN)
  if (f.kind === 'link') return named(String(value))
  if (f.kind === 'links') return splitMulti(value).map(named)
  if (f.kind === 'multi') return splitMulti(value)
  return f.kind === 'number' && typeof value === 'string' ? toNumber(value) : value
}

export async function listChanges({ db, cat, link }: Reader, name: string, q: ChangesInput, history: RowHistory, trash: Trash, owner: Owner, email: string) {
  const table = find(cat, name), now = Date.now()
  if (!table.primaryKey) throw new UserError(`「${name}」沒有單一欄位的主鍵，所以沒有修改紀錄。`)
  const from = timeOf('from', q.from), to = q.to === undefined ? now : timeOf('to', q.to)
  if (from >= to) throw new UserError('from 要比 to 早。')
  if (from > now) throw new UserError('from 是以後的時間，還沒有修改紀錄。')
  if (q.field !== undefined) {
    const f = table.fields.find((x) => x.name === q.field)
    if (!f) throw new UserError(`「${name}」沒有「${q.field}」這個欄位，或看不到它的修改。有的欄位：${table.fields.map((x) => x.name).join('、')}。`, 404)
    if (isBorrowed(f) && !f.cell || f.formula) throw new UserError(`「${q.field}」是自動算出或從別張表帶來的，沒有自己的修改紀錄。請查它用到的欄位。`)
  }
  const time = clock(q.from), until = new Date(to).toISOString()
  const { spans, removals, brief } = await history.between(db, cat, table, owner, { from: new Date(from).toISOString(), to: until, row: q.id })

  // 別人刪除了哪些，只有看得到整張表的管理者知道是哪一筆；看得到整張表的人知道有幾筆；其他人只會知道有這個限制。
  const whole = seesAll(table)
  const names = removals.length && q.field === undefined ? await trash.names(db, cat, table, owner, email) : new Map<string, string | null>()
  const mayName = removals.filter((r) => (whole ? r.mine || owner.every : r.mine && names.has(r.row)))
  const gone = q.field === undefined ? mayName : [], others = q.field === undefined && whole ? removals.length - mayName.length : 0

  const who = ({ at, by, via, file }: Who) => ({ at: time(at), by, ...(via !== null && { via }), ...(file !== undefined && { file }) })
  const found = spans.flatMap(({ row, came, edits }: Span) => {
    const cells = new Map<string, Span['edits']>()
    for (const e of edits) if (q.field === undefined || e.field === q.field) { const list = cells.get(e.field); if (list) list.push(e); else cells.set(e.field, [e]) }
    if (!cells.size && (!came || q.field !== undefined)) return []
    const same = [...cells.values()].every((list) => list[0]!.before === list.at(-1)!.after)
    return [{ row, came, cells, kind: came?.how ?? (same ? 'changedBack' as const : 'changed' as const) }]
  })
  if (q.id !== undefined && !found.length && !gone.length && !(await getRows(db, cat, table, [q.id])).length) throw new UserError(`「${name}」裡沒有 id 是「${q.id}」的資料，可能已經刪除。`, 404)

  const { limit = 20, offset = 0 } = q
  const page = found.slice(offset, offset + limit)
  const rows = new Map<string | null, Row>((await getRows(db, cat, table, page.map((p) => p.row))).map((r) => [r.id, r]))
  const count = (kind: string) => found.filter((f) => f.kind === kind).length
  const said = [
    q.field === undefined && `新增 ${count('added')} 筆`, `修改 ${count('changed')} 筆`,
    q.field === undefined && (whole || gone.length) && `刪除 ${gone.length + others} 筆`,
    count('restored') && `復原以前刪除的 ${count('restored')} 筆`, count('changedBack') && `改過又改回原樣 ${count('changedBack')} 筆`,
    q.field === undefined && whole && brief && `新增後又刪除 ${brief} 筆`,
  ].filter(Boolean).join('、')
  const scope = `「${name}」${q.id === undefined ? '' : `的「${rows.get(q.id) ? nameOf(table, rows.get(q.id)!) ?? `#${q.id}` : `#${q.id}`}」`}從 ${time(from)} 到 ${time(to)} 以前${q.field === undefined ? '' : `，只看「${q.field}」`}`
  const summary = !found.length && !gone.length && !others ? `${scope}，沒有查到修改紀錄${brief && whole ? `，只有 ${brief} 筆新增後又刪除` : ''}。這不表示沒有改過，請看 notCovered。`
    : `${scope}：${said}。${!found.length ? '' : page.length === found.length ? '全部都列在這裡。' : page.length ? `這裡只列出第 ${offset + 1} 到 ${offset + page.length} 筆，不是全部。` : '後面沒有更多筆了。'}`

  const details = cat.cellsIn(table.name), filled = details.length > 0 || [...await cat.meta.fields()].some(([, fields]) => [...fields.values()].some((f) => f.kind === 'cell' && f.options.table === table.name))
  const notCovered = [
    '只有在 tabloom 裡做的修改才有紀錄；別的程式直接寫進資料庫的，以及調整欄位或選項時一起變的內容，這裡查不到',
    '只列現在還在的資料；這段時間改過、後來被刪除的，看不到它改了什麼',
    ...(from < now - YEAR ? ['紀錄只保留一年，更早的已經沒有了'] : []),
    ...(!whole ? [`你只看得到「${name}」的一部分，看不到的資料與欄位有沒有改過，以及別人刪除了哪些，都沒有算在內`] : []),
    ...(others ? [`有 ${others} 筆是別人刪除的，是哪幾筆只有管理者查得到`] : []),
    ...(gone.length ? ['刪除的內容只保留 7 天，更早的只剩編號，沒有名稱'] : []),
    ...(table.fields.some((f) => f.formula || isBorrowed(f) && !f.cell) ? ['自動算出與從別張表帶來的欄位沒有自己的紀錄'] : []),
    ...(filled ? [details.length ? `這張表的內容是在「${[...new Set(details.map((d) => d.table.name))].join('、')}」填的，修改紀錄也在那裡，請改查那張表` : '這張表有些內容是在另一張表填的，那些修改查不到'] : []),
  ].join('。') + '。'

  return {
    summary, notCovered, table: name, link: link(name), from: time(from), to: until, total: found.length,
    ...(offset + page.length < found.length && page.length > 0 && { nextOffset: offset + page.length }),
    rows: page.flatMap(({ row, came, cells, kind }) => {
      const r = rows.get(row)
      if (!r) return []
      return [{
        id: row, link: link(name, row), name: nameOf(table, r), change: kind, ...(came && who(came)),
        // 新增的列出現在的內容，之後又改過的看 changes。
        ...(kind === 'added' && { now: Object.fromEntries(Object.entries(record(table, table.fields, r, link).values).filter(([, v]) => v !== null)) }),
        changes: [...cells].map(([field, list]) => {
          const f = cat.field(table, field), first = list[0]!, last = list.at(-1)!
          const step = (e: typeof last) => ({ before: shown(f, e.before, e.labels), after: shown(f, e.after, e.labels), ...who(e) })
          return { field, ...step(last), before: shown(f, first.before, first.labels), ...(first.before === last.after && { changedBack: true }),
            ...(list.length > 1 && { times: list.length, steps: list.slice(-STEPS).map(step) }) }
        }),
      }]
    }),
    ...(gone.length > 0 && offset === 0 && {
      removed: gone.slice(0, REMOVED).map((r) => ({ id: r.row, name: names.get(r.row) ?? null, ...who(r), ...(r.again && { restoredAt: time(r.again) }) })),
      ...(gone.length > REMOVED && { removedNotListed: gone.length - REMOVED }),
    }),
  }
}

/** 一次最多提幾筆，免得整批匯入之後每次查詢都很長。 */
const LATELY = 12

/**
 * 他最近一小時自己改好或新增的幾筆，現在是什麼。AI 前面說過的話還留在對話裡，常常照舊的狀態順口再提一次，
 * 所以把現在的內容直接寫給它看。只有他看得到的。
 */
export async function latelyDone({ db, cat }: Reader, tables: string[], history: RowHistory, owner: Owner, email: string): Promise<string[]> {
  const span = { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 1000).toISOString() }, said: { at: string; text: string }[] = [], added: string[] = []
  for (const table of cat.tables.filter((t) => tables.includes(t.name) && t.primaryKey)) {
    const got = await history.between(db, cat, table, owner, span).catch((e) => { if (e instanceof UserError) return null; throw e })
    const mine = (got?.spans ?? []).map((s) => ({ row: s.row, came: s.came?.by === email ? s.came : undefined, edits: net(s.edits).filter((e) => e.by === email) })).filter((s) => s.came || s.edits.length)
      .sort((a, b) => b.edits.length - a.edits.length).slice(0, LATELY)
    const rows = new Map((await getRows(db, cat, table, mine.map((m) => m.row))).map((r) => [r.id, r]))
    for (const { row, edits } of mine) {
      const r = rows.get(row)
      if (!r) continue
      const say = (f: Field, v: CellValue, labels: FieldEdit['labels']) => { const x = shown(f, v, labels), t = x === null ? '' : String(x); return !t ? '空白' : `「${t.length > 40 ? `${t.slice(0, 40)}…` : t}」` }
      const codes = table.fields.filter((f) => f.name !== table.labelField && codesOf(table).includes(f.name) && r.values[f.name] != null).map((f) => String(r.values[f.name]))
      const who = `「${table.name}」的「${nameOf(table, r) ?? `#${row}`}」${codes.length ? `（${codes.join('、')}）` : ''}`
      // 剛新增又馬上改過的，要說改成什麼；只說新增好了，AI 會以為後來的修改還沒寫進去。
      if (edits.length) said.push({ at: edits.at(-1)!.at, text: `${who}：${edits.map((e) => { const f = cat.field(table, e.field); return `${e.field}已經改成${say(f, e.after, e.labels)}，不再是${say(f, e.before, e.labels)}` }).join('；')}，已經寫進去了` })
      else added.push(who)
    }
  }
  return [...said.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, LATELY).map((s) => s.text), ...(added.length ? [`已經新增好、查得到的：${added.join('、')}`] : [])]
}
