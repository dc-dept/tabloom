import { READER_DAYS } from '../../shared/care/readers.ts'
import { renameFieldIn } from '../../shared/view/across.ts'
import { about, type How, type Impact, type Plan, type Reader, type Use } from '../../shared/table/impact.ts'
import { markFilters, type AccessKey, type AppAccount, type AutomationConfig, type Field, type Filter, type Table, type Tile, type ViewConfig, type ViewKind } from '../../shared/types.ts'
import type { Recipe } from '../../shared/measure/recipe.ts'
import { piecesIn } from '../../shared/measure/recipe.ts'
import { canSee } from '../measure/work.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from '../db.ts'
import { seenName } from './meta.ts'
import { UserError } from '../errors.ts'
import { checkDroppableField, goneWith } from './schema.ts'
import { tableOid } from '../row/trash.ts'

// 改或刪一個欄位之前，找出哪些地方在用。要和 meta.ts 的 rewriteViews 一致：那裡刪除欄位時會改到的，這裡都要列出來；
// test/impact.test.ts 會逐一比對。

const uses = (f: Pick<Filter, 'field' | 'than'>, name: string) => f.field === name || f.than?.field === name

/** 這個畫面怎麼用到這一欄。只是藏起來、調過欄寬或順序的不算。 */
export function howUsed(kind: ViewKind | 'base', c: ViewConfig, name: string): How[] {
  const { form, chart, timeline } = c, how = new Set<How>()
  if (c.filters.some((f) => uses(f, name))) how.add('filter')
  if (c.sorts.some((s) => s.field === name)) how.add('sort')
  if (c.by === name) how.add(kind === 'calendar' || kind === 'timeline' ? 'date' : kind === 'chart' ? 'chart' : kind === 'gallery' ? 'picture' : 'group')
  if (c.group === name || c.subgroup === name) how.add('group')
  if (form && ([...form.fields, ...form.required, ...Object.keys(form.when ?? {}), ...Object.keys(form.must ?? {})].includes(name) || [form.when, form.must].some((r) => Object.values(r ?? {}).some((x) => x.field === name)))) how.add('question')
  if (chart && (chart.total?.field === name || chart.split === name || chart.also?.includes(name))) how.add('chart')
  if (Object.entries(timeline ?? {}).some(([key, f]) => f === name && !['lane', 'color'].includes(key))) how.add('date')
  if (timeline?.lane === name || timeline?.color === name) how.add('group')
  if (c.wide && [...c.wide.rows, c.wide.column, c.wide.sheet].includes(name)) how.add('group')
  if (c.wide?.cells.includes(name) || c.sets?.some((s) => s.parts.some((p) => p.field === name))) how.add('column')
  if (c.totals && name in c.totals) how.add('total')
  if (c.marks?.some((m) => markFilters(m).some((f) => uses(f, name)))) how.add('color')
  return [...how]
}

const usesTile = (t: Tile, table: string, name: string) => t.table === table && (t.total?.field === name || t.during?.field === name || !!t.fields?.includes(name))

/** 自動化怎麼用到；用到的話，刪除後整個會停下來。 */
function howAutomated(table: string, c: AutomationConfig, at: string, name: string): How[] {
  const here = table === at, there = c.create?.table === at, how: How[] = []
  if (here && c.filters.some((f) => uses(f, name))) how.push('when')
  if (here && c.notify?.fields.includes(name)) how.push('notify')
  if (here && c.send?.fields.includes(name)) how.push('send')
  if (c.create?.values.some((v) => (here && v.from === name) || (there && v.field === name))) how.push('fill')
  return how
}

/** 算法怎麼用到；刪除後就算不出來，要負責人重寫。 */
function howMeasured(recipe: Recipe, at: string, name: string): How[] {
  const how = new Set<How>()
  for (const p of piecesIn(recipe)) {
    const on = (f: string | undefined) => f !== undefined && ((p.table === at && (f === name || f.startsWith(`${name}.`))) || (p.of?.[f] === at && f.endsWith(`.${name}`)))
    if (on(p.field) || on(p.with?.field)) how.add('total')
    if (on(p.date)) how.add('date')
    if (p.filters.some((f) => (p.table === at && (f.field === name || f.field.startsWith(`${name}.`))) || (f.of === at && f.field.endsWith(`.${name}`)))) how.add('filter')
  }
  return [...how]
}

interface Affected extends Omit<Impact, 'readers' | 'people' | 'plan'> {
  /** 直接受影響、一定要通知的人。 */
  who: string[]
  /** 用到的表格，最近打開過的人也要通知。 */
  tables: string[]
}

/**
 * all 是管理者看到的完整結構，才找得齊；mine 是要改的人自己看到的，只有他看得到的才說名稱。
 */
export async function findUses(settings: Db, all: Catalog, mine: Catalog, user: string, table: Table, field: Field): Promise<Affected> {
  const lost = [{ table, field }, ...goneWith(all, table, field)]
  const seen = (name: string) => mine.tables.find((t) => t.name === name)
  const unseen = { mine: 0, ai: 0, other: 0 }, found: Use[] = [], who = new Set<string>()
  for (const g of lost.slice(1)) {
    if (seen(g.table.name)?.fields.some((f) => f.name === g.field.name)) found.push({ kind: 'field', table: g.table.name, name: g.field.name, how: [] })
    else unseen.other++
  }
  /** 直接用到的優先；只是用到帶出來的那一欄時，寫出是哪一欄。 */
  const across = (test: (at: string, name: string) => How[]): Pick<Use, 'how' | 'through'> | null => {
    for (const [i, g] of lost.entries()) {
      const how = test(g.table.name, g.field.name)
      // 看不到那一欄的人，連名稱都不說。
      if (how.length) return { how, ...(i > 0 && (seen(g.table.name)?.fields.some((f) => f.name === g.field.name) ? { through: g.field.name } : { through: '' })) }
    }
    return null
  }

  const views = await all.meta.views(), graphs = new Set<string>()
  let shown = 0
  const used = views.map((v) => ({ v, use: across((at, name) => [
    ...(v.table_name === at ? howUsed(v.kind, v.config, name) : []),
    ...(v.config.tiles?.some((t) => usesTile(t, at, name)) ? ['tile' as const] : []),
    ...(v.config.across && renameFieldIn(v.config.across, v.table_name, at, name, null) !== v.config.across ? ['column' as const] : []),
  ]) }))
  for (const { v, use } of used) if (use && v.kind !== 'base') graphs.add(v.id)
  for (const { v, use: direct } of used) {
    // 報告裡放了用到這一欄的圖，也算用到。
    const graph = v.config.tiles?.some((t) => t.view !== undefined && graphs.has(t.view))
    const use = direct && graph ? { ...direct, how: [...direct.how, 'graph' as const] } : direct ?? (graph ? { how: ['graph' as const] } : null)
    const other = v.owner !== null && v.owner !== user
    if (!use) {
      if (!other && v.table_name === table.name && !['base', 'form', 'chart', 'overview', 'across', 'wide'].includes(v.kind) && !v.config.hidden.includes(field.name)) shown++
      continue
    }
    if (other) { unseen.mine++; who.add(v.owner!); continue }
    if (!seen(v.table_name)) { unseen.other++; continue }
    const kind = v.kind === 'overview' ? 'report' : v.kind === 'form' || v.kind === 'across' || v.kind === 'base' ? v.kind : 'view'
    found.push({ kind, table: v.table_name, name: v.kind === 'base' ? '' : seenName(mine, seen(v.table_name)!, v), ...use, ...((v.delivery || typeof v.teams === 'number') && { sends: true as const }) })
  }

  const { rows: automations } = await settings.query<{ table: string; name: string; config: AutomationConfig; user: string | null }>(
    'select table_name as "table", name, config, user_id::text as "user" from tabloom.automations where database_id = $1 order by id', [all.meta.database])
  for (const a of automations) {
    const use = across((at, name) => howAutomated(a.table, a.config, at, name))
    if (!use) continue
    if (a.user && a.user !== user) who.add(a.user)
    // 名稱可能寫著條件的內容，所以條件用到的每一欄都看得到才說。
    const at = seen(a.table), sees = at && a.config.filters.every((f) => at.fields.some((x) => x.name === f.field && (!x.linkTable || (seen(x.linkTable) && !seen(x.linkTable)!.partial))))
    if (sees) found.push({ kind: 'automation', table: a.table, name: a.name, ...use })
    else unseen.other++
  }

  for (const m of (await settings.query<{ name: string; owner: string | null; recipe: Recipe }>(`select m.name, m.owner_id::text as owner, v.recipe from tabloom.measures m
    cross join lateral (select recipe from tabloom.measure_versions where measure_id = m.id order by n desc limit 1) v where m.database_id = $1 and m.gone_at is null order by m.id`, [all.meta.database])).rows) {
    const use = across((at, name) => howMeasured(m.recipe, at, name))
    if (!use) continue
    if (m.owner && m.owner !== user) who.add(m.owner)
    if (canSee(mine, m.recipe)) found.push({ kind: 'measure', table: m.recipe.first.table, name: m.name, ...use })
    else unseen.other++
  }

  const { rows: [on] } = await settings.query<{ ask: boolean; gate: boolean }>(
    `select exists (select from tabloom.asks where database_id = $1 and table_name = $2 and field_name = $3) as ask,
            exists (select from tabloom.gates where database_id = $1 and table_name = $2 and config -> 'fields' ? $3) as gate`, [all.meta.database, table.name, field.name])
  for (const kind of ['ask', 'gate'] as const) if (on![kind]) found.push({ kind, table: table.name, name: '', how: [] })

  // 定時寄出的報告，收件的人也會看到不一樣的內容。
  const sent = used.flatMap(({ v, use }) => (use || v.config.tiles?.some((t) => t.view !== undefined && graphs.has(t.view)) ? [v.id] : []))
  if (sent.length) for (const r of (await settings.query<{ who: string }>('select distinct unnest(people)::text as who from tabloom.deliveries where database_id = $1 and view_id = any($2)', [all.meta.database, sent])).rows) who.add(r.who)

  const blocked = await checkDroppableField(all, table, field).then(() => null, (e: unknown) => { if (e instanceof UserError) return e.message; throw e })
  return { uses: found, unseen, shown, blocked, who: [...who], tables: [...new Set(lost.map((g) => g.table.name))] }
}

/** 讀得到這一欄的共用金鑰與給程式的帳號。 */
export const readersOf = (keys: AccessKey[], accounts: AppAccount[], table: string, field: string): Reader[] => [
  ...keys.filter((k) => k.tables.includes(table) && !k.limits.some((l) => l.table === table && (l.hidden || l.columns?.[field] === 'hide'))).map((k): Reader => ({ kind: 'key', name: k.name, usedAt: k.usedAt })),
  ...accounts.map((a): Reader => ({ kind: 'account', name: a.name })),
]

/**
 * 要通知哪些同事：直接受影響的、自己的 AI 讀得到這張表的、訂閱整張表的，以及最近打開過的。只訂閱其中一筆的不算。
 * 看不到這張表或這一欄的不算，不然通知會說出他看不到的名稱。
 */
export async function peopleFor(settings: Db, target: Db, all: Catalog, user: string, table: string, field: string, { who, tables }: Pick<Affected, 'who' | 'tables'>): Promise<{ people: string[]; ai: number }> {
  const oids = await Promise.all(tables.map((t) => tableOid(target, all, t)))
  const { rows } = await settings.query<{ user: string; ai: boolean }>(
    `select m.user_id::text as "user", k.ai from tabloom.members m join tabloom.users u on u.id = m.user_id and u.active
       left join tabloom.shares s on s.id = m.share_id
       left join tabloom.limits l on l.database_id = m.database_id and l.user_id = m.user_id and l.table_name = $3
       cross join lateral (select coalesce(l.config, s.limits -> $3) as config) c
       cross join lateral (select exists (select from tabloom.member_keys k where k.database_id = m.database_id and k.user_id = m.user_id and k.expires_at > now() and k.tables @> array[$4::bigint]) as ai) k
      where m.database_id = $1 and m.user_id <> $2 and (m.until is null or m.until > now())
        and coalesce(c.config ->> 'hidden', '') <> 'true' and coalesce(c.config -> 'columns' ->> $5, '') <> 'hide'
        and (k.ai or m.user_id = any($6::bigint[]) or exists (select from tabloom.prefs p
              where p.database_id = m.database_id and p.user_id = m.user_id and p.key = any($7) and p.at > now() - make_interval(days => ${READER_DAYS}))
          or exists (select from tabloom.watches w where w.database_id = m.database_id and w.user_id = m.user_id and w.table_oid = any($8::bigint[]) and w.row_id is null))
      order by m.user_id`, [all.meta.database, user, table, oids[0], field, who, oids.map((o) => `view:${o}`), oids])
  return { people: rows.map((r) => r.user), ai: rows.filter((r) => r.ai).length }
}

export const impactOf = ({ who: _, tables: __, ...found }: Affected, readers: Reader[], { people, ai }: { people: string[]; ai: number }, plan: Plan | null): Impact =>
  ({ ...found, readers, plan, unseen: { ...found.unseen, ai }, people: about(people.length) })
