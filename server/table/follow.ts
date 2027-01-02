import type pg from 'pg'
import { markFilters, type CellValue, type Field, type Filter, type Table, type ViewConfig } from '../../shared/types.ts'
import { rulesIn } from '../../shared/view/formRules.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { applyLimit, followLimit, renameLimitValues } from '../access/limits.ts'
import type { Meta } from './meta.ts'
import { hasText, Params } from '../row/rows.ts'

// 條件存的是名稱，不是哪一筆。名稱改掉以後，存好的畫面、提醒與權限的條件要跟著改，
// 否則會悄悄變成 0 筆，看起來像是都處理完了。

/** 內容和這一欄相同的欄位：連到這張表而且顯示這一欄的，以及再從那裡帶出來的。 */
export function sameContent(cat: Catalog, table: Table, field: string) {
  const found: { table: Table; field: Field }[] = [{ table, field: cat.field(table, field) }]
  const add = (t: Table, f: Field) => { if (!found.some((x) => x.table === t && x.field === f)) found.push({ table: t, field: f }) }
  if (field === table.labelField) for (const t of cat.tables) for (const f of t.fields) if (f.linkTable === table.name && !f.lookup) add(t, f)
  for (const at of found) {
    for (const t of cat.tables) {
      for (const f of t.fields) {
        const { lookup, cell } = f
        if (lookup?.field === at.field.name && t.fields.some((l) => l.name === lookup.link && l.linkTable === at.table.name)) add(t, f)
        if (cell?.table === at.table.name && cell.value === at.field.name) add(t, f)
      }
    }
  }
  return found
}

/** was 是改之前的編號，編號多半沒變。 */
type Moved = Map<string, { from: string; to: string; was: string }>

/** 哪些資料這一欄的內容改了；同一批改好幾次的，只看最前與最後。 */
export function movedIn(field: string, log: Entry[]) {
  const moved: Moved = new Map()
  for (const e of log) {
    if (e.action !== 'update') continue
    const old = moved.get(e.was ?? e.id)
    const from = old?.from ?? e.before?.values[field], to = e.after?.values[field], was = old?.was ?? e.was ?? e.id
    moved.delete(e.was ?? e.id)
    if (typeof from === 'string' && typeof to === 'string' && from.trim() && to.trim() && from !== to) moved.set(e.id, { from, to, was })
  }
  return moved
}

const uses = (items: { value?: string }[] = [], names: ReadonlySet<string>) =>
  items.some((f) => f.value !== undefined && (names.has(f.value) || f.value.split('、').some((v) => names.has(v.trim()))))
export const viewsUse = (views: { config: ViewConfig }[], names: ReadonlySet<string>) => views.some((v) => uses(v.config.filters, names) || uses(v.config.marks?.flatMap(markFilters), names) || uses(v.config.across?.filters, names) || !!v.config.across?.columns.some((c) => uses(c.only?.filters, names))
  || rulesIn(v.config.form ?? {}).some((r) => r.op === 'is' && r.values?.some((o) => names.has(o))))

/** 有沒有任何條件用到這些名稱；多半沒有，不必再往下查。 */
export async function isUsed(meta: Meta, names: ReadonlySet<string>) {
  return viewsUse(await meta.views(), names) || (await meta.limitFilters()).some((f) => uses(f, names)) || (await meta.automationFilters()).some((f) => uses(f, names))
}

/** 分出單純改名的，和併進原本就有的名稱的。還有別筆叫原本的名稱，或分成了好幾種，就不知道條件指的是哪一個，兩邊都不算。 */
async function sortOut(db: Db, cat: Catalog, table: Table, name: string, moved: Moved) {
  const col = `${quote(name)}::text`
  const names = [...new Set([...moved.values()].flatMap((m) => [m.from, m.to]))]
  const { rows } = await db.query<{ name: string }>(
    `select distinct ${col} as name from ${cat.ref(table)} where ${col} = any($1) and ${quote(table.primaryKey!)}::text <> all($2)`, [names, [...moved].flatMap(([id, m]) => [id, m.was])])
  const others = new Set(rows.map((r) => r.name))
  const renames = new Map<string, string>(), merges = new Map<string, string>()
  for (const { from } of moved.values()) {
    const to = new Set([...moved.values()].filter((m) => m.from === from).map((m) => m.to))
    if (others.has(from) || to.size > 1) continue
    const [next] = to
    const joined = others.has(next!) || [...moved.values()].some((m) => m.to === next && m.from !== from)
    ;(joined ? merges : renames).set(from, next!)
  }
  return { renames, merges }
}

/** 條件用名稱比對時，這個名稱符不符合；要和 limits.ts 的 conditionOf 一樣。 */
function nameFits({ op, value = '' }: Filter, name: string, params: Params) {
  switch (op) {
    case 'is': return `coalesce(${name} = ${params.add(value)}, false)`
    case 'isNot': return `not coalesce(${name} = ${params.add(value)}, false)`
    case 'oneOf': return `coalesce(${name} = any(regexp_split_to_array(${params.add(value.trim())}::text, '\\s*、\\s*')), false)`
    case 'contains': return `coalesce(${hasText(name, value, params, true)}, false)`
    case 'notContains': return `not coalesce(${hasText(name, value, params, true)}, false)`
    default: return 'true'
  }
}

/**
 * 「部門是業務部」這種限制用名稱判斷，所以別人把資訊部改名成業務部，受限的人就看得到資訊部的資料。
 * 改名前後看到的要是同一批，否則不能改。要在存檔的交易裡、提交之前檢查。
 * all 是管理者看得到的結構；owner 是用管理者的帳號在改，這時條件和資料一起換，中間不會有看得到別的資料的時候。
 */
export async function guardNames(tx: pg.PoolClient, db: Db, all: Catalog, table: Table, log: Entry[], owner: boolean, tell = owner) {
  const label = table.labelField
  if (!label) return
  const changes = log.filter((e) => e.action === 'update' && (e.before?.values[label] ?? null) !== (e.after?.values[label] ?? null))
  if (!changes.length) return
  const { renames } = await sortOut(db, all, table, label, movedIn(label, log))
  const text = (v: CellValue | undefined) => (v === null || v === undefined ? null : String(v))
  for (const source of all.tables) {
    const links = source.fields.filter((f) => f.kind === 'link' && !f.lookup && f.linkTable === table.name)
    if (!links.length) continue
    for (const { limit, ...member } of await all.meta.savedLimits(source.name)) {
      let filters = limit.filters
      for (const link of links) {
        for (const f of limit.filters.filter((x) => x.field === link.name)) {
          const params = new Params()
          const from = params.add(changes.map((e) => text(e.before?.values[label]))), to = params.add(changes.map((e) => text(e.after?.values[label])))
          const [next] = followLimit(all, source, [f], link.name, renames)
          const was = nameFits(f, 'm.f', params), now = nameFits(next!, 'm.t', params)
          const early = owner ? '' : `or (not ${was} and ${nameFits(f, 'm.t', params)})`
          const { rows: [r] } = await db.query<{ bad: boolean }>(
            `select coalesce(bool_or(${was} <> ${now} ${early}), false) as bad from unnest(${from}::text[], ${to}::text[]) as m(f, t)`, params.values)
          if (r!.bad) {
            // 一般同事不能從訊息知道誰受限制、條件是什麼。
            throw new UserError(tell ? `${member.email} 看得到「${source.name}」的哪些資料，是用「${table.name}」的名稱決定的，這樣改會讓他看到的不一樣。請先到「邀請同事、設定權限」改掉條件。`
              : `「${label}」的這個內容和權限的設定有關，你不能這樣改。請管理者處理。`, tell ? 409 : 403)
          }
        }
        filters = followLimit(all, source, filters, link.name, renames)
      }
      if (owner && JSON.stringify(filters) !== JSON.stringify(limit.filters)) await applyLimit(tx, all, source, { ...limit, filters }, member)
    }
  }
}

/** 名稱改了，條件跟著改。own 是這張表自己的條件也要改：平常改一筆的名稱是內容變了，不一定是換寫法。cat 要看得到所有的表格，因為用到它的可能是改的人看不到的表。 */
export async function followNames(tx: pg.PoolClient, cat: Catalog, table: Table, name: string, moved: Moved, own: boolean) {
  const { renames, merges } = await sortOut(tx, cat, table, name, moved)
  if (!renames.size && !merges.size) return
  for (const { table: t, field } of sameContent(cat, table, name)) {
    if (!own && t === table && field.name === name) continue
    if (merges.size) await cat.meta.followValues(t.name, field.name, merges, true)
    if (!renames.size) continue
    await cat.meta.followValues(t.name, field.name, renames)
    // 併進別的名稱而且和權限有關的，guardNames 已經擋下。
    await renameLimitValues(tx, cat, t, field.name, renames)
  }
}
