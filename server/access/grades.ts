import { canMask } from '../../shared/access/mask.ts'
import { fitLevel, type GradeAsks, type Graded } from '../../shared/access/grades.ts'
import { GRADE_POLICY, gradeFields, type GradePolicy, type Level } from '../../shared/database/grade.ts'
import type { ColumnLimit, RowLimit, Table } from '../../shared/types.ts'
import { quote, type Db } from '../db.ts'
import type { Context } from '../editing.ts'
import { UserError } from '../errors.ts'
import type { DatabaseParams, DbRequest } from '../formats.ts'
import { tableOid, tableOids } from '../row/trash.ts'
import type { Catalog } from '../table/catalog.ts'
import { GROUP } from '../table/meta.ts'
import type pg from 'pg'
import { syncGates } from './gates.ts'
import { applyLimit, closableFields, type Managed } from './limits.ts'

// 欄位等級：系統照全公司的原則建議，這張表的負責人決定（docs/permissions.md）。
// 名單是個別邀請的人；透過群組（部門、全公司）進來的不在名單上。
// 決定「遮住」或「看不到」時，現在分享到的每個群組都照著改，存的仍然是 RowLimit.columns；
// 之後才分享到的群組，由 coveredIn 在分享的那一下照樣收起來，所以不會先露出來。

export const GRADES = `
  -- 全公司的原則，只有一份；沒有就用預設的（shared/database/grade.ts 的 GRADE_POLICY）。
  create table if not exists tabloom.grade_policy (
    id boolean primary key default true check (id),
    policy jsonb not null,
    by_id bigint references tabloom.users on delete set null,
    at timestamptz not null default now()
  );
  -- 負責人對一欄的決定。認表的編號，表重建之後要再決定一次；欄位改名之後也會再問一次，已經收起來的不受影響。
  create table if not exists tabloom.graded (
    database_id bigint not null references tabloom.databases on delete cascade,
    table_oid bigint not null,
    field_name text not null,
    level text not null check (level in ('open', 'mask', 'hide')),
    by_id bigint references tabloom.users on delete set null,
    at timestamptz not null default now(),
    primary key (database_id, table_oid, field_name)
  );
  -- tabloom 看過、已經照建議收過敏感欄位的正式表。不在這裡的就是沒看過的：不經 tabloom 建的（SQL、排程匯入），發現時先收一次（databases.ts 的 notice）。
  create table if not exists tabloom.graded_tables (
    database_id bigint not null references tabloom.databases on delete cascade,
    table_oid bigint not null,
    at timestamptz not null default now(),
    primary key (database_id, table_oid)
  );
  -- 看過到第幾個欄位（pg_attribute 的編號只會往上加）。之後在外面加的欄位比它大，發現時再看一次。
  alter table tabloom.graded_tables add column if not exists fields int not null default 0;
`

/** 記下這幾張表已經看過，之後不再當成新發現的。 */
export async function know(settings: Db, tx: Db, database: string, oids: (string | number)[]) {
  if (!oids.length) return
  const { rows } = await tx.query<{ oid: string; fields: number }>(`select c.oid::text as oid, ${SEEN_TO} as fields from pg_class c where c.oid = any($1::oid[])`, [oids.map(String)])
  await settings.query(`insert into tabloom.graded_tables (database_id, table_oid, fields) select $1, * from unnest($2::bigint[], $3::int[])
    on conflict (database_id, table_oid) do update set fields = greatest(graded_tables.fields, excluded.fields), at = now()`, [database, rows.map((r) => r.oid), rows.map((r) => r.fields)])
}
/** 一張表現在到第幾個欄位；c 是 pg_class。 */
export const SEEN_TO = '(select coalesce(max(a.attnum), 0)::int from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)'

/** 抽幾筆來看內容的樣子。 */
const SAMPLES = 30
const STRICT: Record<ColumnLimit, number> = { mask: 1, hide: 2 }

export async function readPolicy(db: Db): Promise<GradePolicy> {
  const { rows: [r] } = await db.query<{ policy: GradePolicy }>('select policy from tabloom.grade_policy')
  return r?.policy ?? GRADE_POLICY
}

/** 存全公司的原則。同一個關鍵字只留最後一筆；前後的空白不算。 */
export async function savePolicy(db: Db, { topics, words }: GradePolicy, by: string): Promise<GradePolicy> {
  const kept = new Map(words.map((w) => [w.word.normalize('NFKC').trim().toLowerCase(), { word: w.word.normalize('NFKC').trim(), level: w.level }]))
  kept.delete('')
  const policy: GradePolicy = { topics, words: [...kept.values()] }
  await db.query(`insert into tabloom.grade_policy (policy, by_id) values ($1, $2) on conflict (id) do update set policy = excluded.policy, by_id = excluded.by_id, at = now()`, [JSON.stringify(policy), by])
  return policy
}

/** 一欄做得到哪幾種：遮住一部分要看欄位類型，也要有主鍵。 */
const waysOf = (table: Table, kind: Table['fields'][number]['kind']): Level[] => (canMask(kind) && table.primaryKey ? ['open', 'mask', 'hide'] : ['open', 'hide'])

/** 抽幾筆看內容的樣子，和「誰看得到」的建議同一套；內容不離開伺服器。讀不到就只照名稱判斷，失敗的查詢不能讓整個交易作廢。 */
async function sample(tx: Db, cat: Catalog, table: Table, closable: Table['fields']) {
  const real = closable.filter((f) => !f.formula && f.kind !== 'link')
  let rows: Record<string, unknown>[] = []
  if (real.length) {
    await tx.query('savepoint sample')
    try { rows = (await tx.query<Record<string, unknown>>(`select ${real.map((f) => `${quote(f.name)}::text`).join(', ')} from ${cat.ref(table)} limit ${SAMPLES}`)).rows; await tx.query('release savepoint sample') } catch { await tx.query('rollback to savepoint sample') }
  }
  return (field: string) => rows.flatMap((r) => (typeof r[field] === 'string' && r[field] ? [r[field] as string] : []))
}

/**
 * 新分享到的群組一開始就要收起來的欄位：負責人決定收起來的，加上系統覺得敏感、還沒有人決定過的（照建議先收，等負責人確認）。
 * 這樣不會先看得到。cat 是管理者看到的；回傳每張表要加上的欄位限制，undecided 是其中還沒有人決定過的有幾欄。
 * 還是草稿的表不管：沒受邀的人本來就看不到，變成正式時會問。
 */
export async function coveredIn(settings: Db, tx: Db, cat: Catalog, database: string, /** 還沒有人決定過的也照建議收起來；只對只能看的群組這樣做，能改的群組是一起填資料的人。 */ suggest: boolean): Promise<{ found: Map<string, Record<string, ColumnLimit>>; undecided: number }> {
  const { rows } = await settings.query<{ oid: string; field: string; level: Level }>('select table_oid::text as oid, field_name as field, level from tabloom.graded where database_id = $1', [database])
  const found = new Map<string, Record<string, ColumnLimit>>(), policy = await readPolicy(settings)
  const tables = cat.tables.filter((t) => !t.draft && !cat.cellsIn(t.name).length), oids = await tableOids(tx, cat, tables)
  let undecided = 0
  for (const t of tables) {
    const closable = closableFields(t), done = new Map(rows.filter((r) => r.oid === String(oids.get(t.name))).map((r) => [r.field, r.level]))
    const samples = await sample(tx, cat, t, closable)
    const grades = gradeFields(t.name, closable.map((f) => ({ name: f.name, kind: f.kind, samples: samples(f.name) })), policy)
    const columns: Record<string, ColumnLimit> = {}
    for (const f of closable) {
      const level = fitLevel(done.get(f.name) ?? (suggest ? grades.get(f.name)!.level : 'open'), waysOf(t, f.kind))
      if (level === 'open') continue
      columns[f.name] = level
      if (!done.has(f.name)) undecided++
    }
    if (Object.keys(columns).length) found.set(t.name, columns)
  }
  return { found, undecided }
}

/** 把要收起來的欄位加到原本的限制上；原本比較嚴的照舊。整張都看不到的不用動。 */
export function cover(limit: RowLimit | undefined, columns: Record<string, ColumnLimit>): RowLimit | null {
  if (limit?.hidden) return null
  const now = limit?.columns ?? {}, more = Object.entries(columns).filter(([name, level]) => (STRICT[now[name]!] ?? 0) < STRICT[level])
  // 用這一欄決定看得到哪幾筆的人，一定要看得到它；留給負責人在「誰看得到」處理。
  const free = more.filter(([name]) => !limit?.filters.some((f) => f.field === name))
  if (!free.length) return null
  return { match: limit?.match ?? 'all', filters: limit?.filters ?? [], columns: { ...now, ...Object.fromEntries(free) } }
}

/**
 * 正式的表後來才加的欄位：系統覺得敏感的，先對分享到、只能看的每個群組（部門、全公司）收起來，等負責人在「誰看得到」決定。
 * 能改的群組是一起填資料的人，收起來他們就沒辦法填，所以不動。
 * 不記成決定，所以「誰看得到」仍然會問。個別邀請的人在名單上，照舊。cat 是加好欄位之後、管理者看到的。
 * 回傳收起來的那幾欄；沒有就是空的。呼叫的人在交易結束後要 databases.sync，同時在兩組的人才會重新排。
 */
export async function coverNew(tx: pg.PoolClient, cat: Catalog, memberOf: (to: string) => Promise<Managed>, name: string, added: string[]): Promise<Record<string, ColumnLimit>> {
  const table = cat.table(name), settings = cat.meta.db, database = cat.meta.database
  if (table.draft || cat.cellsIn(name).length) return {}
  const { rows: shares } = await settings.query<{ id: string }>(`select id::text from tabloom.shares where database_id = $1 and access = 'view' order by id`, [database])
  if (!shares.length) return {}
  const closable = closableFields(table), samples = await sample(tx, cat, table, closable)
  const grades = gradeFields(name, closable.map((f) => ({ name: f.name, kind: f.kind, samples: samples(f.name) })), await readPolicy(settings))
  // 負責人決定過的照他的（改名或放回來的表，欄位可能早就決定過）。
  const { rows: done } = await settings.query<{ field: string }>('select field_name as field from tabloom.graded where database_id = $1 and table_oid = $2', [database, await tableOid(tx, cat, table)])
  const columns = Object.fromEntries(closable.filter((f) => added.includes(f.name) && !done.some((d) => d.field === f.name)).flatMap((f) => {
    const level = fitLevel(grades.get(f.name)!.level, waysOf(table, f.kind))
    return level === 'open' ? [] : [[f.name, level] as const]
  }))
  if (!Object.keys(columns).length) return {}
  const saved = await cat.meta.savedLimits(name)
  for (const { id } of shares) {
    const to = GROUP + id, next = cover(saved.find((l) => l.user === to)?.limit, columns)
    if (!next) continue
    await cat.meta.saveLimit(name, to, next)
    await applyLimit(tx, cat, table, next, await memberOf(to))
  }
  await syncGates(tx, settings, database, cat.schema)
  return columns
}

/** 這次調整多出來的欄位，每張表各自判斷；before 是調整前、now 是調整後管理者看到的。 */
export async function coverAdded(tx: pg.PoolClient, before: Catalog, reload: () => Promise<Catalog>, memberOf: (to: string) => Promise<Managed>): Promise<Record<string, Record<string, ColumnLimit>>> {
  const { rowCount } = await before.meta.db.query(`select from tabloom.shares where database_id = $1 and access = 'view' limit 1`, [before.meta.database])
  const now = await reload(), found: Record<string, Record<string, ColumnLimit>> = {}
  // 經過 tabloom 建立或變成正式的表都記下來，之後不會被當成在外面建的再收一次（那會蓋掉管理者後來打開的欄位）。
  // 經過 tabloom 加的欄位也記：之後在外面加的才分得出來。
  const made = now.tables.filter((t) => { const was = before.tables.find((x) => x.name === t.name); return !t.draft && (!was || was.draft || t.fields.some((f) => !was.fields.some((x) => x.name === f.name))) })
  if (made.length) await know(before.meta.db, tx, before.meta.database, [...(await tableOids(tx, now, made)).values()])
  if (!rowCount) return {}
  for (const t of now.tables) {
    const was = before.tables.find((x) => x.name === t.name)
    // 調整前沒有的表（新建、匯入、範本、從刪掉的放回來、改了名稱）：不是草稿的話整張都算新增的，還是草稿的 coverNew 會跳過。
    // 這次從草稿變成正式的也一樣：畫面會先問負責人，但金鑰、AI、直接呼叫 API、一起變正式的相連草稿都不經過畫面，所以在這裡收；負責人決定過的欄位 coverNew 會照他的。
    const fresh = !was || (was.draft && !t.draft)
    const added = t.fields.filter((f) => fresh || !was.fields.some((x) => x.name === f.name)).map((f) => f.name)
    if (!added.length) continue
    const columns = await coverNew(tx, now, memberOf, t.name, added)
    if (Object.keys(columns).length) found[t.name] = columns
  }
  return found
}

/** 這個請求先收起來了哪些欄位，回應時告訴加欄位的人。 */
export const coveredBy = new WeakMap<object, Record<string, Record<string, ColumnLimit>>>()

export const createGrades = ({ pool, load, sharing, fresh }: Context) => {
  const dbOf = (req: DbRequest) => (req.params as DatabaseParams).db
  /** 管理者或這張表的負責人才看得到建議，因為建議是看過內容才給的。 */
  const mine = async (req: DbRequest, name: string) => {
    if (!await sharing.canShare(req, name)) throw new UserError('只有這張表的負責人與資料庫的管理者可以決定哪幾欄要收起來。', 403)
    const { cat, target } = await load(req), table = cat.table(name)
    if (cat.cellsIn(name).length) throw new UserError(`「${name}」跟著原本那張表，請到那張表設定。`, 409)
    return { cat, table, target }
  }

  const asks = async (req: DbRequest, name: string): Promise<GradeAsks> => {
    const db = dbOf(req), { cat, table, target } = await mine(req, name), fields = closableFields(table)
    const oid = await tableOid(target, cat, table)
    // 用他自己的帳號讀，只看他看得到的；內容不離開伺服器，只回傳建議。
    const real = fields.filter((f) => !f.formula && f.kind !== 'link')
    const { rows } = real.length ? await target.query<Record<string, unknown>>(`select ${real.map((f) => `${quote(f.name)}::text`).join(', ')} from ${cat.ref(table)} limit ${SAMPLES}`).catch(() => ({ rows: [] })) : { rows: [] }
    const grades = gradeFields(table.name, fields.map((f) => ({ name: f.name, kind: f.kind, samples: rows.flatMap((r) => (typeof r[f.name] === 'string' && r[f.name] ? [r[f.name] as string] : [])) })), await readPolicy(pool))
    const { rows: done } = await pool.query<{ field: string; level: Level }>('select field_name as field, level from tabloom.graded where database_id = $1 and table_oid = $2', [db, oid])
    const list = fields.flatMap((f) => {
      const g = grades.get(f.name)!, ways = waysOf(table, f.kind), decided = done.find((d) => d.field === f.name)?.level ?? null
      return g.level === 'open' && !g.look && !decided ? [] : [{ name: f.name, level: fitLevel(g.level, ways), why: g.why, ...(g.look && { look: true }), decided, ways }]
    })
    return { fields: list, pending: list.filter((f) => f.level !== 'open' && !f.decided).length }
  }

  /** 記下決定；要收起來的，現在看得到這張表的每一位都照著改。改成大家看得到時只記下來，不會自動打開，要給誰看在「誰看得到」選。 */
  const decide = async (req: DbRequest, name: string, levels: Record<string, Level>): Promise<Graded> => {
    const db = dbOf(req), { cat, table, target } = await mine(req, name), fields = closableFields(table)
    const fit = Object.entries(levels).map(([field, level]) => {
      const f = fields.find((x) => x.name === field)
      // 不說是哪一欄：他看不到的欄位，不能靠這裡問出有沒有。
      if (!f) throw new UserError('有欄位不能收起來，或已經改名、刪除，請重新整理。', 409)
      return [field, fitLevel(level, waysOf(table, f.kind))] as const
    })
    const columns = Object.fromEntries(fit.filter(([, level]) => level !== 'open')) as Record<string, ColumnLimit>
    const oid = await tableOid(target, cat, table)
    // 還沒有人決定過的欄位，群組那邊是系統照建議先收起來的；負責人第一次說大家看得到，就一起打開。決定過再改回來的不會自動打開。
    const { rows: before } = await pool.query<{ field: string }>('select field_name as field from tabloom.graded where database_id = $1 and table_oid = $2', [db, oid])
    const opened = fit.filter(([field, level]) => level === 'open' && !before.some((b) => b.field === field)).map(([field]) => field)
    // 先記下來：這時候才加入的人也會照著收起來。
    for (const [field, level] of fit) {
      await pool.query(`insert into tabloom.graded (database_id, table_oid, field_name, level, by_id) values ($1, $2, $3, $4, $5)
        on conflict (database_id, table_oid, field_name) do update set level = excluded.level, by_id = excluded.by_id, at = now()`, [db, oid, field, level, req.me!.id])
    }
    const result: Graded = { changed: 0, skipped: [] }
    if (Object.keys(columns).length || opened.length) {
      // 個別邀請的人在名單上，照舊；透過群組（部門、全公司）進來的先收起來，要給哪個群組看，到「誰看得到」打開。
      for (const m of (await sharing.people(req, name)).members.filter((x) => x.userId.startsWith(GROUP))) {
        const was = m.limits.find((l) => l.table === name)
        if (was?.beyond) { result.skipped.push({ who: m.email, why: '他看得到哪幾筆是用你看不到的欄位決定的，要請管理者處理' }); continue }
        const kept = was?.columns && Object.fromEntries(Object.entries(was.columns).filter(([c]) => !opened.includes(c))), reopened = !!was?.columns && !was.hidden && Object.keys(kept!).length < Object.keys(was.columns).length
        const base = was && { match: was.match, filters: was.filters, ...(was.hidden && { hidden: true }), ...(kept && Object.keys(kept).length && { columns: kept }) }
        const next = cover(base, columns) ?? (reopened ? base! : null)
        if (!next) {
          const used = Object.keys(columns).filter((c) => was?.filters.some((f) => f.field === c))
          if (used.length && !was?.hidden) result.skipped.push({ who: m.email, why: `用「${used.join('、')}」決定他看得到哪幾筆，所以一定看得到` })
          continue
        }
        try { await sharing.open(req, m.userId, name, next); result.changed++ } catch (e) {
          if (!(e instanceof UserError)) throw e
          result.skipped.push({ who: m.email, why: e.message })
        }
      }
    }
    fresh.touch(db)
    return result
  }

  return { grades: { asks, decide } }
}
