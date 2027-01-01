// 系統對接：申請、核可、換、停用。網頁與 AI 呼叫同一份，所以 AI 停掉時人在網頁上仍然做得完。
// 金鑰只在本人按「拿金鑰」時出現一次；核可的人和 AI 都拿不到。
import type pg from 'pg'
import { ASK_KINDS, OVERLAP, type Approval, type AskKind, type Handed, type Link, type LinkAct, type LinkAsk, type LinkNews, type LinkRequest, type Links, type LinkState, type RequestState, type SpotFound } from '../../shared/ai/integration.ts'
import { KEY_DAYS, KEY_SOON, type ColumnLimit, type Me, type ProgramTable, type RowLimit } from '../../shared/types.ts'
import { closableFields } from '../access/limits.ts'
import { changePassword, setExpiry, setLogin } from '../access/roles.ts'
import { Catalog } from '../table/catalog.ts'
import { hashToken, newToken as newKey } from '../database/databases.ts'
import { transaction } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Context } from '../editing.ts'
import { granting, importantIn } from './granting.ts'
import { detached } from '../access/limits.ts'
import { readGates, tablesKeptBy } from '../access/gates.ts'
import { hash as hashProgram, newToken as newProgram } from './programs.ts'

/** 這個資料庫現在每一張重要的表。 */
const ALL_GATES = (database: string) => `(select coalesce(array_agg(g.uid), '{}') from tabloom.gates g where g.database_id = ${database})`

/** 用 applyOnce 執行，要在建立設定表之後、TRAIL 之前。以前開的金鑰沒有期限，也不會因為更新而停掉。 */
export const INTEGRATIONS = `
    ${['keys', 'accounts', 'programs'].map((t) => `alter table tabloom.${t}
      -- 換過之後，舊的還能用到 old_until。
      add column if not exists old_hash bytea, add column if not exists old_until timestamptz,
      -- 申請的人還沒有拿的時候是 false，那時沒有人知道內容。term 是拿到之後能用幾天。
      add column if not exists handed boolean not null default true, add column if not exists term int,
      -- 範圍改了的時間，只用來記進權限紀錄。
      add column if not exists changed_at timestamptz,
      add column if not exists expires_at timestamptz, add column if not exists paused_at timestamptz,
      add column if not exists paused_by bigint references tabloom.users on delete set null;`).join('\n')}
    -- 每次把一張表設成重要就是新的一個 uid；拿掉再設也算新的，改名不影響。kept 是這個對接已經有人同意過的，以前開的都算同意過。
    alter table tabloom.gates add column if not exists uid bigint generated always as identity;
    ${['keys', 'programs'].map((t) => `alter table tabloom.${t} add column if not exists kept bigint[] not null default '{}';
    update tabloom.${t} k set kept = ${ALL_GATES('k.database_id')};`).join('\n')}
    -- 誰保管；沒有的是管理者自己開的。
    alter table tabloom.keys add column if not exists user_id bigint references tabloom.users on delete set null;
    alter table tabloom.accounts add column if not exists user_id bigint references tabloom.users on delete set null;
    create index if not exists keys_old on tabloom.keys (old_hash) where old_hash is not null;
    create index if not exists programs_old on tabloom.programs (old_hash) where old_hash is not null;
    create table if not exists tabloom.integrations (
      id bigint generated always as identity primary key,
      database_id bigint not null references tabloom.databases on delete cascade,
      user_id bigint not null references tabloom.users on delete cascade,
      kind text not null check (kind in ('read', 'write', 'account')),
      -- system、purpose、days、tables、create、remove、access；只延長的是 {"extend": true}。
      config jsonb not null,
      state text not null check (state in ('draft', 'waiting', 'refused', 'approved')),
      by_ai boolean not null default false,
      -- 誰同意了哪一部分：[{"table": 表格或 null, "by": email, "at": 時間}]
      agreed jsonb not null default '[]',
      reply text not null default '',
      at timestamptz not null default now(),
      done_at timestamptz,
      -- 申請的是改已經接好的；新的在核可之後填。
      key_id bigint references tabloom.keys on delete cascade,
      program_id bigint references tabloom.programs on delete cascade,
      account_id bigint references tabloom.accounts on delete cascade
    );
    create index if not exists integrations_database on tabloom.integrations (database_id, state);
    create index if not exists integrations_user on tabloom.integrations (user_id);
`

const TABLES = { read: 'keys', write: 'programs', account: 'accounts' } as const
const COLUMN = { read: 'key_id', write: 'program_id', account: 'account_id' } as const
/** 一個人在一份資料裡同時最多等幾件。 */
const MAX = 10
/** 一個人在一份資料裡最多保管幾把查詢金鑰。 */
const MOST = 20
const GONE = '這件申請已經處理過了，或正在處理。請重新整理。'
const LOST = '找不到這個對接，可能已經刪除。請重新整理。'

type Saved = LinkAsk & { extend?: boolean }
interface Row { id: string; user: string; email: string; here: boolean; kind: AskKind; config: Omit<Saved, 'kind'>; state: RequestState; byAi: boolean; agreed: { table: string | null; by: string; at: string }[]; reply: string; at: string; of: string | null }
interface Thing { id: string; kind: AskKind; name: string; username: string | null; user: string | null; email: string; here: boolean; access: 'view' | 'edit'; usedAt: string | null; expiresAt: string | null; expired: boolean; paused: boolean; pausedBy: string | null; handed: boolean; term: number | null; oldUntil: string | null; purpose: string | null; kept: string[] }
export interface Who { database: string; me: Me }

export const integrating = (ctx: Context) => {
  const { pool, databases, handouts, spots, programs, platform, metaOf, canCreate, load } = ctx
  const { granted } = granting(ctx)
  const as = ({ database, me }: Who) => ({ params: { db: database }, me })
  const openFor = (w: Who) => load(as(w))

  // ---- 讀取 ----

  const requests = async (database: string, more: string, ...values: unknown[]) => (await pool.query<Row>(
    `select i.id::text, i.user_id::text as user, u.email, u.active and exists (select from tabloom.members m where m.database_id = i.database_id and m.user_id = i.user_id) as here,
            i.kind, i.config, i.state, i.by_ai as "byAi", i.agreed, i.reply, to_json(i.at) #>> '{}' as at, coalesce(i.key_id, i.program_id, i.account_id)::text as of
       from tabloom.integrations i join tabloom.users u on u.id = i.user_id where i.database_id = $1 and i.state <> 'approved' and ${more} order by i.id`, [database, ...values])).rows

  const things = async (database: string, kind: AskKind, only: { user?: string; id?: string } = {}) => (await pool.query<Thing>(
    `select t.id::text, '${kind}' as kind, t.name, ${kind === 'write' ? 'null' : 't.username'} as username, t.user_id::text as user, coalesce(u.email, o.email) as email,
            t.user_id is null or (u.active and exists (select from tabloom.members m where m.database_id = t.database_id and m.user_id = t.user_id)) as here,
            ${kind === 'account' ? 't.access' : `'view'`} as access, ${kind === 'account' ? 'null' : `to_json(t.used_at) #>> '{}'`} as "usedAt", to_json(t.expires_at) #>> '{}' as "expiresAt", coalesce(t.expires_at <= now(), false) as expired,
            t.paused_at is not null as paused, t.paused_by::text as "pausedBy", (t.handed${kind === 'account' ? '' : ' or t.used_at is not null'}) as handed, t.term, case when t.old_until > now() then to_json(t.old_until) #>> '{}' end as "oldUntil",
            ${kind === 'account' ? `'[]'::json` : 'to_json(t.kept::text[])'} as kept,
            (select i.config ->> 'purpose' from tabloom.integrations i where i.${COLUMN[kind]} = t.id and i.state = 'approved' and not i.config ? 'extend' order by i.id desc limit 1) as purpose
       from tabloom.${TABLES[kind]} t join tabloom.databases d on d.id = t.database_id join tabloom.users o on o.id = d.owner_id left join tabloom.users u on u.id = t.user_id
      where t.database_id = $1 and ($2::bigint is null or t.user_id = $2) and ($3::bigint is null or t.id = $3) order by t.id`, [database, only.user ?? null, only.id ?? null])).rows

  const thing = async (database: string, kind: AskKind, id: string) => {
    const [t] = await things(database, kind, { id })
    if (!t) throw new UserError(LOST, 404)
    return t
  }

  const stateOf = (t: Thing): LinkState => (!t.here ? 'gone' : t.paused ? 'paused' : t.expired ? 'expired' : !t.handed ? 'fresh' : t.expiresAt && Date.parse(t.expiresAt) < Date.now() + KEY_SOON * 86_400_000 ? 'soon' : 'active')
  /** 這個人現在能做什麼；做的時候用同一份檢查。 */
  const actsOf = (t: Thing, me: string, manager: boolean, { approver, unkept }: Duty): LinkAct[] => {
    const mine = t.user === null ? manager : t.user === me, state = stateOf(t), able = (ok: boolean, ...acts: LinkAct[]) => (ok ? acts : [])
    const alive = state !== 'paused' && state !== 'expired'
    return [
      ...able(state === 'gone' && manager, 'take'),
      ...able(mine && alive && state !== 'gone', 'token'),
      // 別人停的，本人不能自己恢復；程式金鑰照本人的權限，仍然由本人恢復。還沒有人說要留著的，只有停的人能恢復。
      ...able(t.paused && state !== 'gone' && (t.pausedBy === me || (!unkept.length && (t.kind === 'write' ? mine : manager))), 'resume'),
      ...able(mine && !t.paused && state !== 'gone' && state !== 'fresh', 'change'),
      ...able(unkept.some((g) => g.mine), 'keep'),
      ...able((t.kind === 'write' ? mine : mine || manager) && !t.paused && state !== 'gone' && state !== 'fresh', 'extend'),
      ...able((mine || manager) && t.oldUntil !== null, 'cut'),
      ...able((mine || manager || approver) && !t.paused, 'pause'),
      ...able(mine || manager, 'remove'),
    ]
  }

  /** 範圍裡每張表用到的欄位。查詢的由資料庫的權限決定，所以從那裡讀。 */
  const scopes = async (database: string, kind: AskKind, list: Thing[], manager: string) => {
    const found = new Map<string, Pick<LinkAsk, 'tables' | 'create' | 'remove'>>()
    if (!list.length) return found
    if (kind === 'write') for (const t of list) found.set(t.id, await programs.settings(database, t.id))
    if (kind === 'read') {
      const { pool: target, schema } = await databases.manager(database), cat = await Catalog.load(target, schema, metaOf(pool, database, manager)), mine = new Set(list.map((t) => t.id))
      for (const k of await databases.keys(database, manager)) if (mine.has(k.id)) found.set(k.id, { create: false, remove: false, tables: k.tables.map((table) => {
        const closed = k.limits.find((l) => l.table === table)?.columns ?? {}
        return { table, match: [], fields: closableFields(cat.table(table)).filter((f) => closed[f.name] !== 'hide').map((f) => f.name) }
      }) })
    }
    return found
  }

  /** 看的人看不到的表只說有幾張，看不到的欄位不列。 */
  const seenBy = (cat: Catalog, tables: ProgramTable[]) => {
    const seen = tables.flatMap((t): ProgramTable[] => {
      const at = cat.tables.find((x) => x.name === t.table), known = (names: string[]) => names.filter((n) => at!.fields.some((f) => f.name === n))
      return at ? [{ table: t.table, match: known(t.match), fields: known(t.fields) }] : []
    })
    return { tables: seen, unseen: tables.length - seen.length }
  }

  // ---- 後來才變成重要的表 ----

  /** approver 是用到的重要的表由他負責；unkept 是接好之後才變成重要、還沒有人說要留著的，mine 是輪到看的人。 */
  interface Duty { approver: boolean; unkept: { uid: string; table: string; who: string[]; ids: string[]; mine: boolean }[] }
  const gatesOf = async (database: string) => {
    const uids = new Map((await pool.query<{ uid: string; table: string }>('select uid::text, table_name as table from tabloom.gates where database_id = $1', [database])).rows.map((r) => [r.table, r.uid]))
    return uids.size ? (await readGates(pool, database)).map((g) => ({ uid: uids.get(g.table)!, table: g.table, who: g.approvers.map((a) => a.email), ids: g.approvers.map((a) => a.user) })) : []
  }
  const dutyOf = (t: Thing, tables: ProgramTable[], gates: Awaited<ReturnType<typeof gatesOf>>, me: string): Duty => {
    const used = gates.filter((g) => tables.some((x) => x.table === g.table))
    return { approver: used.some((g) => g.ids.includes(me)), unkept: used.filter((g) => !t.kept.includes(g.uid)).map((g) => ({ ...g, mine: g.ids.includes(me) })) }
  }
  const dutyFor = async (database: string, t: Thing, me: string) => {
    const gates = t.kind === 'account' ? [] : await gatesOf(database)
    return gates.length ? dutyOf(t, (await scopes(database, t.kind, [t], await databases.owner(database))).get(t.id)?.tables ?? [], gates, me) : { approver: false, unkept: [] }
  }
  const keep = async (w: Who, kind: AskKind, id: string) => {
    const { duty } = await allow(w, kind, id, 'keep')
    await pool.query(`update tabloom.${TABLES[kind]} set kept = kept || $2::bigint[] where id = $1`, [id, duty.unkept.filter((g) => g.mine).map((g) => g.uid)])
  }

  // ---- 誰要同意 ----

  /**
   * 暫定的規則，要換只改這裡。不讓管理者變成瓶頸：
   * 一般的表不必等人，反正不會超過申請的人自己看得到、改得到的；多用到重要的表，由那張表的負責人或代理人同意；
   * 看得到整個資料庫的帳號由管理者同意。用自己的資料庫帳號連線的人，tabloom 不知道他看得到哪幾筆，所以查詢金鑰也由管理者同意。
   */
  const parts = async (database: string, { kind, config, of, user, agreed = [] }: Pick<Row, 'kind' | 'config' | 'of' | 'user'> & { agreed?: Row['agreed'] }): Promise<(Approval & { ids: string[] })[]> => {
    const need: { table: string | null; who: string[]; ids: string[] }[] = []
    if (kind === 'account' || (kind === 'read' && !await measured(database, user))) {
      const { rows: [o] } = await pool.query<{ id: string; email: string }>('select u.id::text, u.email from tabloom.databases d join tabloom.users u on u.id = d.owner_id where d.id = $1', [database])
      need.push({ table: null, who: [o!.email], ids: [o!.id] })
    }
    if (kind !== 'account') {
      if (!config.extend) {
        const before = of === null ? null : kind === 'write' ? await programs.settings(database, of) : { ...await currentRead(database, of, await databases.owner(database)), remove: false }
        for (const g of await importantIn(pool, database, config, before)) need.push({ table: g.table, who: g.approvers.map((a) => a.email), ids: g.approvers.map((a) => a.user) })
      }
      if (of !== null) for (const g of (await dutyFor(database, await thing(database, kind, of), user)).unkept) if (!need.some((n) => n.table === g.table)) need.push({ table: g.table, who: g.who, ids: g.ids })
    }
    return need.map((n) => ({ ...n, by: agreed.find((a) => a.table === n.table)?.by ?? null }))
  }
  /** tabloom 知道這個人看得到哪些：管理者，或用 tabloom 替他開的帳號。 */
  const measured = async (database: string, user: string) => await databases.isOwner(database, user) || (await databases.connect(database, user)).access !== null
  const sign = (list: Awaited<ReturnType<typeof parts>>, agreed: Row['agreed'], me: Me) =>
    [...agreed, ...list.filter((p) => p.by === null && p.ids.includes(me.id)).map((p) => ({ table: p.table, by: me.email, at: new Date().toISOString() }))]

  // ---- 檢查 ----

  const tidy = (ask: LinkAsk): LinkAsk => {
    const system = ask.system.trim(), purpose = ask.purpose.trim()
    const tables = ask.kind === 'account' ? [] : ask.tables.map((t) => ({ table: t.table, match: ask.kind === 'write' ? [...new Set(t.match)] : [], fields: [...new Set(t.fields)] }))
    return { kind: ask.kind, system, purpose, days: ask.days, tables, create: ask.kind === 'write' && ask.create, remove: ask.kind === 'write' && ask.remove, access: ask.kind === 'account' ? ask.access : 'view', ...(ask.kind === 'account' && ask.shown !== undefined && { shown: ask.shown }) }
  }

  /** 查詢金鑰看得到的不會超過申請的人：他的條件與遮住的欄位照著帶過去，沒有選的欄位藏起來。before 是原本的範圍，沒有改到的表照舊。 */
  const limitsFor = async (w: Who, cat: Catalog, ask: LinkAsk, before: { tables: ProgramTable[]; limits: { table: string; filters: RowLimit['filters']; match: RowLimit['match']; columns?: RowLimit['columns'] }[] } | null) => {
    const manager = await databases.manager(w.database), whole = await Catalog.load(manager.pool, manager.schema, metaOf(pool, w.database, manager.user))
    const mine = await metaOf(pool, w.database, w.me.id).savedLimitsOf(w.me.id), limits: Record<string, RowLimit> = {}
    const apart = detached(whole, mine, ask.tables.map((t) => t.table))[0]
    if (apart) throw new UserError(`「${apart.detail}」的每一格屬於「${apart.main}」，你在「${apart.main}」只看得到一部分，請把「${apart.main}」也選進來。`, 409)
    for (const t of ask.tables) {
      const table = cat.table(t.table), all = closableFields(whole.table(t.table)).map((f) => f.name)
      if (table.draft) throw new UserError(`「${t.table}」還是草稿，變成正式之後才能開放給其他系統。`, 409)
      for (const f of t.fields) cat.field(table, f)
      const old = before?.tables.find((b) => b.table === t.table), saved = before?.limits.find((l) => l.table === t.table)
      if (old && old.fields.length === all.filter((f) => t.fields.includes(f)).length && old.fields.every((f) => t.fields.includes(f))) continue
      const own = mine.find((l) => l.name === t.table), from = saved?.filters.length ? saved : own
      if (own?.filters.some((f) => f.op === 'isMe')) throw new UserError(`你在「${t.table}」只看得到自己的資料，金鑰不屬於任何人，所以開不了。請管理這份資料的人直接開。`, 409)
      const columns: Record<string, ColumnLimit> = {}
      for (const f of all) {
        const how = !t.fields.includes(f) ? 'hide' : own?.columns[f] ?? (saved?.columns?.[f] === 'mask' ? 'mask' : null)
        if (how) columns[f] = how
      }
      if (Object.values(columns).includes('hide') && whole.cellsIn(t.table).length) throw new UserError(`「${t.table}」要整張一起選，不能只選其中幾欄。`)
      const needed = from?.filters.find((f) => columns[f.field])
      if (needed) throw new UserError(`「${t.table}」要靠「${needed.field}」決定看得到哪幾筆，請把這一欄也選進來。`)
      limits[t.table] = { match: from?.match ?? 'all', filters: from?.filters ?? [], columns }
    }
    return limits
  }
  const currentRead = async (database: string, id: string, manager: string) => {
    const t = await thing(database, 'read', id), scope = (await scopes(database, 'read', [t], manager)).get(id)!
    return { tables: scope.tables, limits: (await databases.keys(database, manager)).find((k) => k.id === id)!.limits }
  }

  /** 送出前先確認選得對；only 是 check 時什麼都不改。 */
  const check = async (w: Who, ask: LinkAsk, of: string | null, only?: 'check') => {
    if (!ASK_KINDS.includes(ask.kind)) throw new UserError('沒有這種接法。')
    if (platform && ask.kind !== 'account') throw new UserError('從平台打開的 tabloom 收不到其他系統送來的金鑰，所以現在只能申請資料庫帳號。', 409)
    if (!ask.system) throw new UserError('請寫是哪個系統，例如「每晚速度測試」。')
    if (!ask.purpose) throw new UserError('請寫要用來做什麼，核可的人才能決定。')
    // 不必等人就能開，所以要有上限；每一把都是資料庫裡的一個帳號。
    if (of === null && ask.kind === 'read' && (await things(w.database, 'read', { user: w.me.id })).length >= MOST) throw new UserError(`一個人最多保管 ${MOST} 個查詢的對接，請先刪除不用的。`, 429)
    if (!KEY_DAYS.includes(ask.days)) throw new UserError('請選擇可以用多久。')
    if (new Set(ask.tables.map((t) => t.table)).size !== ask.tables.length) throw new UserError('同一張表只能選一次。')
    if (ask.kind === 'account') {
      // 這種帳號看得到每一筆，也記不到拿了什麼，所以只給自己用的。AI 準備的草稿可以先空著，由本人回答。
      if (ask.shown) throw new UserError(platform ? '會再給別人看的，不能用看得到所有表的帳號。從平台打開的 tabloom 還沒有別的接法，請先不要接。' : '會再給別人看的，不能用看得到所有表的帳號。請改選「查詢資料」，只選用得到的表與欄位。', 409)
      if (ask.shown === undefined && only !== 'check') throw new UserError('請選拿到的資料會給誰看。')
      return
    }
    if (!ask.tables.length && !ask.create) throw new UserError(ask.kind === 'write' ? '請至少選一張表格，或讓它可以建表。' : '請至少選一張表格。')
    const { cat } = await openFor(w)
    if (ask.kind === 'write') { await granted(as(w), { ...ask, name: ask.system }, only); return }
    const empty = ask.tables.find((t) => !t.fields.length)
    if (empty) throw new UserError(`「${empty.table}」還沒有選欄位。`)
    await limitsFor(w, cat, ask, of === null ? null : await currentRead(w.database, of, await databases.owner(w.database)))
  }

  // ---- 申請 ----

  /** 都同意了就做出來；回傳做好的是哪一個。金鑰當場丟掉，申請的人自己來拿。 */
  const settle = async (tx: pg.PoolClient, r: Row, w: Who) => {
    const { database } = w, { kind, config: c } = r, manager = await databases.owner(database), asked = { user: w.me.id, days: c.days }, ask: LinkAsk = { ...c, kind }
    const extend = async (id: string) => { await setTerm(database, kind, id, c.days) }
    let made = r.of
    if (c.extend) await extend(made!)
    else if (kind === 'write') {
      const settings = { name: c.system, tables: c.tables, create: c.create, remove: c.remove }, seen = await granted(as(w), settings)
      if (made) { await programs.change({ database, user: w.me.id }, made, settings, seen); await extend(made) }
      else {
        made = (await programs.open({ database, user: w.me.id }, settings, c.days)).id
        await pool.query('update tabloom.programs set handed = false, term = $2 where id = $1', [made, c.days])
      }
    } else if (kind === 'read') {
      const { cat } = await openFor(w), limits = await limitsFor(w, cat, ask, made ? await currentRead(database, made, manager) : null), names = c.tables.map((t) => t.table)
      if (made) { await databases.setKeyTables(database, manager, made, names, limits, c.system); await extend(made) }
      else made = (await databases.addKey(database, manager, c.system, names, limits, asked)).id
    } else if (made) { await databases.changeAccount(database, manager, made, c.system, c.access); await extend(made) }
    else made = (await databases.addAccount(database, manager, c.system, c.access, asked)).id
    // 該同意的都同意了，包含後來才變成重要的。
    if (kind !== 'account') await pool.query(`update tabloom.${TABLES[kind]} k set kept = ${ALL_GATES('k.database_id')} where id = $1`, [made])
    await tx.query(`update tabloom.integrations set state = 'approved', done_at = now(), ${COLUMN[kind]} = $2 where id = $1`, [r.id, made])
    return made!
  }

  const held = async (tx: pg.PoolClient, database: string, id: string, states: RequestState[]) => {
    const { rowCount } = await tx.query('select from tabloom.integrations where id = $1 and database_id = $2 and state = any($3) for update skip locked', [id, database, states])
    if (!rowCount) throw new UserError(GONE, 409)
    await tx.query(`set local idle_in_transaction_session_timeout = '10min'`)
    return (await requests(database, 'i.id = $2', id))[0]!
  }

  /** 存下來或送出。自己就能同意的當場做好，made 是做好的那一個；不然等對方同意。 */
  const save = async (w: Who, raw: LinkAsk, { id = null, of = null, draft = false, byAi = false }: { id?: string | null; of?: string | null; draft?: boolean; byAi?: boolean } = {}): Promise<{ id: string; made: string | null }> => {
    const ask = tidy(raw)
    await databases.requireMember(w.database, w.me.id)
    if (id !== null) {
      const [old] = await requests(w.database, 'i.id = $2 and i.user_id = $3', id, w.me.id)
      if (!old) throw new UserError(GONE, 409)
      of = old.of
      if (of !== null && old.kind !== ask.kind) throw new UserError('改已經接好的，不能換接法。請另外申請一個。')
    }
    if (of !== null) await allow(w, ask.kind, of, 'change')
    await check(w, ask, of, draft ? 'check' : undefined)
    return put(w, ask.kind, ask, { id, of, draft, byAi })
  }
  const put = async (w: Who, kind: AskKind, { kind: _, ...config }: Saved, { id, of, draft, byAi }: { id: string | null; of: string | null; draft: boolean; byAi: boolean }) => {
    const { database, me } = w
    const row = await transaction(pool, async (tx) => {
      await tx.query('select from tabloom.users where id = $1 for update', [me.id])
      // 同一個對接只留一件變更在等，新的換掉舊的。
      if (of !== null) await tx.query(`delete from tabloom.integrations where ${COLUMN[kind]} = $1 and user_id = $2 and state <> 'approved' and id is distinct from $3`, [of, me.id, id])
      const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from tabloom.integrations where database_id = $1 and user_id = $2 and state <> 'approved' and id is distinct from $3`, [database, me.id, id])
      if (n!.n >= MAX) throw new UserError(`你還有 ${MAX} 件申請沒有結束，請先收回不用的。`, 429)
      const state = draft ? 'draft' : 'waiting'
      if (id !== null) {
        const { rowCount } = await tx.query(`update tabloom.integrations set kind = $4, config = $5, state = $6, agreed = '[]', reply = '', at = now() where id = (select i.id from tabloom.integrations i where i.id = $1 and i.database_id = $2 and i.user_id = $3 and i.state <> 'approved' for update skip locked)`, [id, database, me.id, kind, JSON.stringify(config), state])
        if (!rowCount) throw new UserError(GONE, 409)
        return id
      }
      const { rows: [r] } = await tx.query<{ id: string }>(`insert into tabloom.integrations (database_id, user_id, kind, config, state, by_ai${of === null ? '' : `, ${COLUMN[kind]}`}) values ($1, $2, $3, $4, $5, $6${of === null ? '' : ', $7'}) returning id::text`, [database, me.id, kind, JSON.stringify(config), state, byAi, ...(of === null ? [] : [of])])
      return r!.id
    })
    return { id: row, made: draft ? null : (await decide(w, row)).made }
  }

  /** 同意自己能決定的部分；都有人同意了就做出來。送出的人自己也會走一次，所以不必等自己。 */
  const decide = async (w: Who, id: string, other = false) => transaction(pool, async (tx) => {
    const r = await held(tx, w.database, id, ['waiting'])
    if (!r.here) throw new UserError('申請的人已經不在這份資料裡，請改按不同意。', 409)
    const need = await parts(w.database, r), agreed = sign(need, r.agreed, w.me)
    if (other && agreed.length === r.agreed.length) throw new UserError('這件申請不是由你同意。', 403)
    await tx.query('update tabloom.integrations set agreed = $2 where id = $1', [id, JSON.stringify(agreed)])
    if (!need.every((p) => agreed.some((a) => a.table === p.table))) return { made: null }
    return { made: await settle(tx, r, { database: w.database, me: r.user === w.me.id ? w.me : { ...w.me, id: r.user, email: r.email, admin: false } }) }
  })
  const approve = (w: Who, id: string) => decide(w, id, true)
  const refuse = async (w: Who, id: string, reply: string) => transaction(pool, async (tx) => {
    const r = await held(tx, w.database, id, ['waiting'])
    if (!(await parts(w.database, r)).some((p) => p.ids.includes(w.me.id)) && !await databases.isOwner(w.database, w.me.id)) throw new UserError('這件申請不是由你決定。', 403)
    await tx.query(`update tabloom.integrations set state = 'refused', reply = $2, done_at = now(), agreed = '[]' where id = $1`, [id, reply.trim()])
  })
  const drop = async (w: Who, id: string) => {
    const { rowCount } = await pool.query(`delete from tabloom.integrations where id = $1 and database_id = $2 and user_id = $3 and state <> 'approved'`, [id, w.database, w.me.id])
    if (!rowCount) throw new UserError(GONE, 409)
  }

  // ---- 接好之後 ----

  const allow = async (w: Who, kind: AskKind, id: string, act: LinkAct) => {
    const t = await thing(w.database, kind, id), manager = await databases.isOwner(w.database, w.me.id)
    // 看不到的不說有沒有。
    const duty = await dutyFor(w.database, t, w.me.id)
    if (!manager && t.user !== w.me.id && !duty.approver) throw new UserError(LOST, 404)
    if (!actsOf(t, w.me.id, manager, duty).includes(act)) throw new UserError('現在不能這樣做，可能剛才有人改過。請重新整理。', 409)
    return { ...t, manager, duty }
  }
  const login = async (database: string, t: Pick<Thing, 'username' | 'kind'>, open: boolean) => { if (t.kind === 'account') await setLogin((await databases.manager(database)).pool, t.username!, open) }

  const setTerm = async (database: string, kind: AskKind, id: string, days: number) => {
    const { rows: [r] } = await pool.query<{ until: string; expired: boolean }>(
      `update tabloom.${TABLES[kind]} t set expires_at = now() + make_interval(days => $3) from tabloom.${TABLES[kind]} o where t.id = $1 and t.database_id = $2 and o.id = t.id returning to_json(t.expires_at) #>> '{}' as until, o.expires_at <= now() as expired`, [id, database, days])
    if (!r) throw new UserError(LOST, 404)
    if (kind !== 'account') return
    const t = await thing(database, kind, id), { pool: target } = await databases.manager(database)
    await setExpiry(target, t.username!, r.until)
    if (r.expired && !t.paused) await login(database, t, true)
  }

  /** 拿或換金鑰，只有保管的人能做。第一次拿的，複製（got）或用過才算拿到，在那之前再打開會換一把新的。keep 時舊的還能用幾天；資料庫帳號只有一組密碼，做不到。 */
  const token = async (w: Who, kind: AskKind, id: string, keep: boolean): Promise<Handed> => {
    const t = await allow(w, kind, id, 'token')
    // 期限從拿到那天開始算。
    if (!t.handed && t.term) await setTerm(w.database, kind, id, t.term)
    if (kind === 'account') {
      const { pool: target } = await databases.manager(w.database), password = await changePassword(target, t.username!)
      await pool.query('update tabloom.accounts set changed_at = now() where id = $1', [id])
      return { connection: await databases.connectionOf(w.database, t.name, { username: t.username!, password }) }
    }
    const fresh = kind === 'read' ? newKey() : newProgram(), hashed = kind === 'read' ? hashToken(fresh) : hashProgram(fresh)
    await pool.query(`update tabloom.${TABLES[kind]} set old_hash = case when $3 then token_hash end, old_until = case when $3 then now() + make_interval(days => ${OVERLAP}) end, token_hash = $2 where id = $1`, [id, hashed, keep && t.handed])
    return { token: fresh }
  }

  const got = async (w: Who, kind: AskKind, id: string) => {
    await allow(w, kind, id, 'token')
    await pool.query(`update tabloom.${TABLES[kind]} set handed = true where id = $1`, [id])
  }

  /** 先在設定裡停，再去資料庫停：資料庫連不上時，下一次整理會補上。 */
  const pause = async (w: Who, kind: AskKind, id: string) => {
    const t = await allow(w, kind, id, 'pause')
    await pool.query(`update tabloom.${TABLES[kind]} set paused_at = coalesce(paused_at, now()), paused_by = $2, old_hash = null, old_until = null where id = $1`, [id, w.me.id])
    await login(w.database, t, false)
  }
  const resume = async (w: Who, kind: AskKind, id: string) => {
    const t = await allow(w, kind, id, 'resume')
    if (!t.expired) await login(w.database, t, true)
    await pool.query(`update tabloom.${TABLES[kind]} set paused_at = null, paused_by = null where id = $1`, [id])
  }
  /** 本人延長；資料庫帳號，以及後來用到重要的表、還沒有人說要留著的，按下去就是送出申請。 */
  const extend = async (w: Who, kind: AskKind, id: string, days: number) => {
    const t = await allow(w, kind, id, 'extend')
    const wait = t.duty.unkept.filter((g) => !g.mine)
    if (kind !== 'account' && t.user !== w.me.id && wait.length) throw new UserError(`「${wait[0]!.table}」後來變成重要的表，要先由 ${wait[0]!.who.join('或')} 決定要不要留著。`, 409)
    if (kind === 'account' ? t.manager : !wait.length) { await setTerm(w.database, kind, id, days); return { waiting: false } }
    const { made } = await put(w, kind, { kind, system: t.name, purpose: '', days, tables: [], create: false, remove: false, access: t.access, extend: true }, { id: null, of: id, draft: false, byAi: false })
    return { waiting: made === null }
  }
  const cut = async (w: Who, kind: AskKind, id: string) => {
    await allow(w, kind, id, 'cut')
    await pool.query(`update tabloom.${TABLES[kind]} set old_hash = null, old_until = null where id = $1`, [id])
  }
  /** 負責的人離開後由管理者接手，對方的程式不用改；要不要換金鑰由他決定。 */
  const take = async (w: Who, kind: AskKind, id: string) => {
    await allow(w, kind, id, 'take')
    if (kind === 'write') await programs.take({ database: w.database, user: w.me.id }, id)
    else await pool.query(`update tabloom.${TABLES[kind]} set user_id = $2 where id = $1`, [id, w.me.id])
  }
  const remove = async (w: Who, kind: AskKind, id: string) => {
    await allow(w, kind, id, 'remove')
    const manager = await databases.owner(w.database)
    if (kind === 'write') await programs.remove(w.database, null, id)
    else if (kind === 'read') return databases.removeKey(w.database, manager, id)
    else await databases.removeAccount(w.database, manager, id)
    return { leftover: [] }
  }

  // ---- 一頁 ----

  const list = async (w: Who): Promise<Links> => {
    const { database, me } = w, { cat, target, access } = await openFor(w), manager = await databases.owner(database), all = manager === me.id
    const shown = await requests(database, all ? '(i.state = \'waiting\' or i.user_id = $2)' : `(i.user_id = $2 or i.state = 'waiting')`, me.id), asks: LinkRequest[] = []
    for (const r of shown) {
      const need = await parts(database, r).catch(() => []), mine = r.user === me.id, can = need.some((p) => p.ids.includes(me.id))
      if (!mine && !can && !all) continue
      const { extend: _, ...c } = r.config, { tables, unseen } = seenBy(cat, c.tables)
      asks.push({ ...c, kind: r.kind, tables, unseen, id: r.id, state: r.state, who: r.email, mine, at: r.at, byAi: r.byAi, reply: r.reply, extend: !!r.config.extend,
        // 看不到的表，不說它的名稱。
        approvals: need.filter((p) => p.table === null || tables.some((t) => t.table === p.table)).map(({ ids: _ids, ...p }) => p),
        decide: r.state === 'waiting' && need.some((p) => p.by === null && p.ids.includes(me.id)), of: r.of === null ? null : { kind: r.kind, id: r.of } })
    }
    const links: Link[] = [], important = await gatesOf(database), judge = important.some((g) => g.ids.includes(me.id)), given = await handouts.recent(database), spotted = await spots.recent(database)
    // 負責的表被誰拿去用，負責的人都看得到；只列他負責的那幾張，也沒有可以按的。
    const kept = all ? new Set<string>() : await tablesKeptBy(pool, database, me.id, cat.tables.map((t) => t.name))
    for (const kind of ASK_KINDS) {
      // 重要的表由我負責時，也看得到別人接好、用到那張表的。
      const wide = all || ((judge || kept.size > 0) && kind !== 'account'), found = await things(database, kind, wide ? {} : { user: me.id }), scope = await scopes(database, kind, found, manager)
      for (const t of found) {
        const whole = scope.get(t.id) ?? { tables: [], create: false, remove: false }, duty = dutyOf(t, whole.tables, kind === 'account' ? [] : important, me.id)
        const keeper = !all && t.user !== me.id && !duty.approver, s = keeper ? { ...whole, tables: whole.tables.filter((x) => kept.has(x.table)) } : whole
        if (keeper && !s.tables.length) continue
        const sees = (table: string) => cat.tables.some((y) => y.name === table) && (!keeper || kept.has(table)), spot = kind === 'read' ? spotted.get(t.id) : undefined, told = spot?.found.filter((f) => sees(f.table)) ?? []
        // 看的人看不到的欄位，不說它的名稱；管理的人全部看得到，已經刪掉的也照對方寫的列出來。
        const known = (f: SpotFound) => all ? f.fields : f.fields?.filter((n) => cat.tables.find((y) => y.name === f.table)!.fields.some((x) => x.name === n))
        links.push({ kind, id: t.id, system: t.name, purpose: t.purpose ?? '', who: t.email, mine: t.user === null ? all : t.user === me.id, ...seenBy(cat, s.tables), ...(keeper && { unseen: whole.tables.length - s.tables.length }), took: kind === 'account' ? null : (given.get(`${kind} ${t.id}`) ?? []).filter((x) => sees(x.table)), spot: spot ? { ...spot, tables: spot.tables.filter((x) => sees(x.name)), found: told.map((f) => ({ ...f, ...(f.fields && { fields: known(f)! }) })), hiddenFound: spot.found.length - told.length } : null, create: s.create, remove: s.remove, access: t.access,
          usedAt: t.usedAt, expiresAt: t.expiresAt, state: stateOf(t), oldUntil: t.oldUntil, acts: actsOf(t, me.id, all, duty), pending: shown.some((r) => r.kind === kind && r.of === t.id && r.state === 'waiting'),
          unkept: duty.unkept.filter((g) => cat.tables.some((x) => x.name === g.table)).map(({ table, who }) => ({ table, who })) })
      }
    }
    if (all) for (const h of (await pool.query<{ id: string; name: string; table: string; host: string; active: boolean; who: string; here: boolean }>(
      `select a.id::text, a.name, a.table_name as table, h.host, a.active, u.email as who, u.active as here from tabloom.hooks h join tabloom.automations a on a.id = h.automation_id join tabloom.users u on u.id = a.user_id where a.database_id = $1 order by a.id`, [database])).rows)
      links.push({ kind: 'hook', id: h.id, system: h.name, purpose: '', who: h.who, mine: h.who === me.email, ...seenBy(cat, [{ table: h.table, match: [], fields: [] }]), host: h.host, create: false, remove: false, access: 'view', usedAt: null, expiresAt: null, state: h.active ? 'active' : 'paused', oldUntil: null, acts: [], pending: false, unkept: [], took: null, spot: null })
    return { requests: asks, links, all, important: important.filter((g) => cat.tables.some((t) => t.name === g.table)).map((g) => ({ table: g.table, who: g.who, mine: g.ids.includes(me.id) })), measured: await measured(database, me.id),
      manager: (await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [manager])).rows[0]!.email, canCreate: await canCreate(target, cat, access), kinds: platform ? ['account'] : [...ASK_KINDS] }
  }

  /** 要提醒的。程式金鑰快到期的由 programs.due 提醒，這裡不重複。 */
  const news = async (w: Who): Promise<LinkNews[]> => {
    // 還沒設定帳號的人也打不開。
    await databases.connect(w.database, w.me.id)
    const { database, me } = w, all = await databases.isOwner(database, me.id), found: LinkNews[] = []
    for (const r of await requests(database, `(i.user_id = $2 or i.state = 'waiting')`, me.id)) {
      const mine = r.user === me.id, at = { id: r.id, kind: r.kind, system: r.config.system, who: r.email, at: r.at }
      if (mine && r.state !== 'waiting') found.push({ why: r.state, ...at })
      else if (r.state === 'waiting' && (await parts(database, r).catch(() => [])).some((p) => p.by === null && p.ids.includes(me.id))) found.push({ why: 'decide', ...at })
    }
    for (const kind of ASK_KINDS) for (const t of await things(database, kind, all ? {} : { user: me.id })) {
      const state = stateOf(t), mine = t.user === null ? all : t.user === me.id
      const why = state === 'fresh' ? mine && 'ready' : kind === 'write' || state === 'active' ? false : state === 'gone' ? all && 'gone' : mine && (state !== 'paused' || t.pausedBy !== me.id) && state
      if (why) found.push({ why, id: t.id, kind, system: t.name, who: t.email, at: t.expiresAt })
    }
    const spotted = await spots.recent(database)
    if ([...spotted.values()].some((s) => s.late || s.found.length)) for (const t of await things(database, 'read', all ? {} : { user: me.id })) {
      const s = spotted.get(t.id), state = stateOf(t)
      if (s && state !== 'paused' && state !== 'expired' && (s.late || s.found.length)) found.push({ why: s.found.length ? 'astray' : 'silent', id: t.id, kind: 'read', system: t.name, who: t.email, at: null })
    }
    // 接好之後才變成重要的表：請負責的人看一次。沒有用到那張表的先記下來，下次就不必再看。
    const gates = await gatesOf(database)
    if (gates.some((g) => g.ids.includes(me.id))) for (const kind of ['read', 'write'] as const) {
      const later = (await things(database, kind)).filter((t) => gates.some((g) => !t.kept.includes(g.uid)))
      const scope = await scopes(database, kind, later, await databases.owner(database))
      for (const t of later) {
        const { unkept } = dutyOf(t, scope.get(t.id)?.tables ?? [], gates, me.id)
        if (!unkept.length) await pool.query(`update tabloom.${TABLES[kind]} set kept = $2 where id = $1`, [t.id, gates.map((g) => g.uid)])
        else for (const g of unkept) if (g.mine) found.push({ why: 'review', id: t.id, kind, system: t.name, who: t.email, at: null, table: g.table })
      }
    }
    return found
  }

  return { save, approve, refuse, drop, list, news, token, got, keep, pause, resume, extend, cut, take, remove }
}

/** 停用或到期的資料庫帳號，還連著的一小時內中斷；資料庫當時連不上的也在這裡補上。 */
export async function closeLapsed(pool: pg.Pool, databases: Context['databases']) {
  const { rows } = await pool.query<{ db: string; username: string }>(
    `select a.database_id::text as db, a.username from tabloom.accounts a join tabloom.databases d on d.id = a.database_id and d.state <> 'archived' where a.paused_at is not null or a.expires_at <= now()`)
  for (const { db, username } of rows) try {
    const { pool: target } = await databases.manager(db)
    if ((await target.query('select from pg_roles where rolname = $1 and rolcanlogin', [username])).rowCount) await setLogin(target, username, false)
  } catch (e) { console.error(`停用的資料庫帳號沒有擋下來：${(e as Error).message}`) }
}
