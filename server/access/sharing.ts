// 一張表給誰看，由這張表的負責人決定：直接分享、同意別人的申請、調了部門的人還要不要留。
// 三件事都從這裡寫進去（open），規則只有一份：不能給出自己看不到的，也不能動到管理者另外設定的。
import type pg from 'pg'
import { SEE_LATE_DAYS, type SeeAsk, type Sees } from '../../shared/access/sharing.ts'
import { ownsTable, type Away, type ColumnLimit, type Member, type RowLimit, type Table } from '../../shared/types.ts'
import type { Base } from '../context.ts'
import { BEST } from '../database/databases.ts'
import { restructure, transaction } from '../db.ts'
import type { createEditing } from '../editing.ts'
import { UserError } from '../errors.ts'
import type { DatabaseParams, DbRequest } from '../formats.ts'
import { tableOid, tableOids } from '../row/trash.ts'
import { Catalog } from '../table/catalog.ts'
import { GROUP } from '../table/meta.ts'
import { cover, coveredIn } from './grades.ts'
import { unheard } from '../table/similar.ts'
import { notForAll, reachedFrom } from './everyone.ts'
import { syncGates, tableKeepers } from './gates.ts'
import { anyMoved, isSettled, movedIn, settleMember } from './keeping.ts'
import { applyLimit, closableFields, conditionOf, previewLimit } from './limits.ts'
import { because } from './trail.ts'

/** 申請記在申請的人的 prefs，後面接表格的編號，改名也還認得。 */
const SEE = 'see:'
const OPEN: RowLimit = { match: 'all', filters: [] }
const HIDDEN: RowLimit = { ...OPEN, hidden: true }
/** 一個人同時等著的申請最多幾件。 */
const MOST = 20
interface Asked { note: string; state: 'waiting' | 'refused'; reply: string; by: string | null; /** 已經轉告管理者。 */ late?: true }

type Editing = Base & ReturnType<typeof createEditing>

export const createSharing = ({ pool, databases, metaOf, load, mentionsUnseen, hushed, UNSEEN, tellPeople, linkTo, home, keepersShare, fresh }: Editing) => {
  const dbOf = (req: DbRequest) => (req.params as DatabaseParams).db
  const whole = async (db: string) => { const manager = await databases.manager(db); return { ...manager, cat: await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)) } }

  /** 由他決定給誰看的表：管理者是每一張，其他人是自己負責的。 */
  const decides = async (req: DbRequest) => {
    const db = dbOf(req)
    if (await databases.isOwner(db, req.me!.id)) return { owner: true, tables: null }
    return { owner: false, tables: new Map([...await tableKeepers(pool, db)].filter(([, k]) => k.user === req.me!.id)) }
  }
  /** 畫面上哪些表標成由他決定。shares 是能不能直接分享；關掉之後只剩管理者（docs/permissions.md）。 */
  const marked = async (req: DbRequest, cat: Catalog): Promise<Table[]> => {
    const { owner, tables } = await decides(req)
    if (!owner && !tables!.size) return cat.tables
    return cat.tables.map((t) => ((owner ? t.can.alter : tables!.has(t.name) && ownsTable(t)) && !cat.cellsIn(t.name).length ? { ...t, keeps: true as const, ...((owner || keepersShare) && { shares: true as const }) } : t))
  }

  /**
   * 這幾張表的內容能不能由他送到看不出是誰的地方：Teams 頻道，或每個人都能填的表單。管理者都可以；
   * 負責人只限全公司本來就看得到的，少一個人都不行。content 是會帶出表裡的內容，所以連過去的表也要看。
   */
  const publisher = async (req: DbRequest, names: string[], { content, otherwise = '只有這張表的負責人與資料庫的管理者可以設定。' }: { content: boolean; otherwise?: string }): Promise<'manager' | 'keeper'> => {
    const db = dbOf(req), { owner, tables } = await decides(req)
    if (owner) return 'manager'
    const { cat } = await load(req)
    if (!names.every((n) => tables!.has(n) && cat.tables.some((t) => t.name === n && ownsTable(t)))) throw new UserError(otherwise, 403)
    const all = (await whole(db)).cat, name = await notForAll(pool, db, all, content ? reachedFrom(all, names) : names)
    if (name !== null) throw new UserError(`${cat.tables.some((t) => t.name === name) ? `不是每個人都看得到「${name}」的全部內容` : '它連到的資料不是每個人都看得到'}，所以這一項要請資料庫的管理者設定。`, 403)
    return 'keeper'
  }
  /** 他能不能自己決定這張表給誰看：管理者，或這張表的負責人。網頁與 AI 都問這一個，關掉 TABLE_OWNERS_SHARE 時一起變。 */
  const canShare = async (req: DbRequest, table: string) => requireDecider(req, table, true).then(() => true, (e: unknown) => { if (e instanceof UserError) return false; throw e })
  const NOT_YOURS = '只有這張表的負責人與資料庫的管理者可以決定給誰看。'
  /** direct 是自己去分享，不是回答申請；那一種可以關掉。 */
  const requireDecider = async (req: DbRequest, table: string, direct: boolean) => {
    const { owner, tables } = await decides(req)
    if (owner) return null
    const { cat } = await load(req), mine = cat.tables.find((t) => t.name === table)
    if (!mine) throw new UserError(`找不到表格「${table}」，它可能已被改名或刪除。`, 404)
    if ((direct && !keepersShare) || !tables!.has(table) || !ownsTable(mine)) throw new UserError(NOT_YOURS, 403)
    return { cat, table: mine }
  }

  /** 負責人看不到的欄位：對方原本看得到的照舊，原本看不到的不會因此打開。 */
  const within = (mine: Table, all: Table, limit: RowLimit, was: RowLimit | undefined): RowLimit => {
    if (limit.hidden) return limit
    const own = new Set(mine.fields.map((f) => f.name)), beyond = closableFields(all).filter((f) => !own.has(f.name))
    if (was?.filters.some((f) => !own.has(f.field))) throw new UserError('這個人看得到哪幾筆，是用你看不到的欄位決定的，所以不能在這裡改。請管理者處理。', 409)
    const kept = Object.fromEntries(beyond.flatMap((f): [string, ColumnLimit][] => { const now = was?.hidden ? 'hide' as const : was?.columns?.[f.name]; return now ? [[f.name, now]] : [] }))
    const columns = { ...limit.columns, ...kept }
    return { match: limit.match, filters: limit.filters, ...(Object.keys(columns).length && { columns }) }
  }

  /** 他是透過群組進來的時候，那個群組；改它的範圍也會改到他自己。 */
  const groupOf = async (db: string, user: string) => { const { rows: [m] } = await pool.query<{ share: string | null }>('select share_id::text as share from tabloom.members where database_id = $1 and user_id = $2', [db, user]); return m?.share ? GROUP + m.share : null }
  /** 換上這個人（或群組）看這張表的範圍。also 和它在同一個交易裡，做不成時一起取消。 */
  const open = async (req: DbRequest & { body?: unknown }, to: string, name: string, limit: RowLimit, { direct = true, also }: { direct?: boolean; also?: (settings: pg.PoolClient, oid: string, was: RowLimit | undefined) => Promise<unknown> } = {}) => {
    const db = dbOf(req), by = await requireDecider(req, name, direct), member = await databases.memberOf(db, to)
    if (by) {
      if (to === req.me!.id || to === await groupOf(db, req.me!.id)) throw new UserError('不能改自己看得到的範圍。', 409)
      if (by.cat.cellsIn(name).length) throw new UserError(`「${name}」跟著原本那張表，請到那張表設定。`, 409)
      // 條件與欄位只能用他自己看得到的。
      if (limit.filters.length) conditionOf(by.cat, by.table, limit, member.email)
      for (const column of Object.keys(limit.columns ?? {})) by.cat.field(by.table, column)
    }
    const manager = await databases.manager(db)
    let all: Catalog | undefined
    try {
      await transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
        const cat = all = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), table = cat.table(name)
        const oid = String(await tableOid(tx, cat, table))
        // 剛剛換人負責的，就不能再決定了。
        const keeper = by && (await tableKeepers(settings, db)).get(name)
        if (by && (keeper?.oid !== oid || keeper.user !== req.me!.id)) throw new UserError(NOT_YOURS, 403)
        const was = (await cat.meta.savedLimits(name)).find((l) => l.user === to)?.limit
        let next = by ? within(by.table, table, limit, was) : limit
        // 整個群組從看不到變成看得到（同意申請，或直接開放）：和分享的那一下一樣，負責人決定收起來的欄位照收；
        // 只能看的群組，還沒有人決定過的敏感欄位也先收。之後要打開，在「誰看得到」決定。
        if (to.startsWith(GROUP) && was?.hidden && !next.hidden) {
          const { rows: [share] } = await settings.query<{ access: string }>('select access from tabloom.shares where id = $1 and database_id = $2', [to.slice(GROUP.length), db])
          const columns = (await coveredIn(settings, tx, cat, db, share?.access === 'view')).found.get(name)
          if (columns) next = cover(next, columns) ?? next
        }
        await cat.meta.saveLimit(name, to, next)
        await applyLimit(tx, cat, table, next, member)
        // 只看得到一部分的人不能再同意別人的修改。
        await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
        await also?.(settings, oid, was)
      }))
    } catch (e) {
      if (!by || !(e instanceof UserError)) throw e
      // 用管理者的帳號執行，說明裡可能寫到他看不到的表格、欄位或程式。
      if (all && mentionsUnseen(e.message, by.cat, all, req)) throw new UserError(UNSEEN, 409)
      throw new UserError(hushed([e.message])[0]!, e.status)
    }
    // 群組變嚴或變鬆之後，同時在別組的人要重新看照哪一組，擋下的才真的擋得住。
    if (to.startsWith(GROUP)) await databases.sync({ database: db })
    fresh.touch(db)
    fresh.forget(db)
  }
  const preview = async (req: DbRequest, to: string, name: string, limit: RowLimit) => {
    const by = await requireDecider(req, name, false), { email } = await databases.memberOf(dbOf(req), to), { target, cat } = await load(req)
    return previewLimit(target, by?.cat ?? cat, (by?.cat ?? cat).table(name), limit, to.startsWith(GROUP) ? null : email)
  }

  /** 這張表每個人看得到多少；只說這一張，別張表、邀請與期限仍然只有管理者知道。 */
  const people = async (req: DbRequest, name: string): Promise<{ members: Member[] }> => {
    const by = await requireDecider(req, name, true), db = dbOf(req), { cat } = by ?? await load(req), table = cat.table(name), own = new Set(table.fields.map((f) => f.name))
    const saved = await cat.meta.savedLimits(name), owner = await databases.owner(db)
    const { rows } = await pool.query<{ id: string; email: string; access: Member['access'] }>(
      `select * from (select u.id::text as id, u.email, case when m.username is null then null else m.access end as access, 1 as n from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.share_id is null and u.active and u.id <> all($2::bigint[])
       union all select '${GROUP}' || s.id, '群組「' || g.name || '」', s.access, 0 from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1) x order by n, email`, [db, [owner, req.me!.id]])
    const mine = await groupOf(db, req.me!.id)
    // 在群組裡卻不照這一組的人：在這一組擋不住他們，負責人要看得到是誰、照哪一列。
    const { rows: away } = await pool.query<{ id: string; away: Away[] }>(
      `with ${BEST} select '${GROUP}' || s.id as id, coalesce((select json_agg(json_build_object('email', u.email, 'follows', case when m.share_id is null then u.id::text else '${GROUP}' || b.share_id end) order by u.email)
                          from tabloom.group_people p join tabloom.users u on u.id = p.user_id and u.active join tabloom.members m on m.database_id = s.database_id and m.user_id = u.id
                          left join best b on b.database_id = s.database_id and b.user_id = u.id
                         where p.group_id = s.group_id and u.id <> d.owner_id and (m.share_id is null or b.share_id <> s.id)), '[]') as away
         from tabloom.shares s join tabloom.databases d on d.id = s.database_id where s.database_id = $1`, [db, null, null])
    return { members: rows.filter((r) => r.id !== mine).map(({ id, email, access }) => {
      const limit = saved.find((l) => l.user === id)?.limit, beyond = !!limit?.filters.some((f) => !own.has(f.field))
      const columns = Object.entries(limit?.columns ?? {}).filter(([c]) => own.has(c))
      const others = away.find((x) => x.id === id)?.away.filter((a) => a.follows !== req.me!.id)
      return { userId: id, email, access, owner: false, connected: true, pending: false, until: null, group: null, ...(others?.length && { away: others }),
        limits: limit ? [{ table: name, match: limit.match, filters: beyond ? [] : limit.filters, active: true, ...(limit.hidden && { hidden: true }), ...(columns.length && { columns: Object.fromEntries(columns) }), ...(beyond && { beyond: true as const }) }] : [] }
    }) }
  }

  // ---- 申請看一張表 ----

  const waiting = async (db: string) => (await pool.query<{ user: string; email: string; access: SeeAsk['access']; oid: string; value: Asked; at: string; late: boolean; to: string; group: string | null; size: number }>(
    `select u.id::text as user, u.email, coalesce(s.access, m.access) as access, substr(p.key, ${SEE.length + 1}) as oid, p.value, to_json(p.at) #>> '{}' as at, p.at < now() - interval '${SEE_LATE_DAYS} days' as late,
            case when s.id is null then u.id::text else '${GROUP}' || s.id end as to, g.name as group, (select count(*)::int from tabloom.members x where x.share_id = s.id) as size
       from tabloom.prefs p join tabloom.users u on u.id = p.user_id and u.active join tabloom.members m on m.database_id = p.database_id and m.user_id = p.user_id
       left join tabloom.shares s on s.id = m.share_id left join tabloom.groups g on g.id = s.group_id
      where p.database_id = $1 and starts_with(p.key, '${SEE}') order by p.at`, [db])).rows
  const forget = (db: string, user: string, oid: string) => pool.query('delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [db, user, SEE + oid])

  const ask = async (req: DbRequest, name: string, note: string) => {
    const db = dbOf(req), me = req.me!, { cat: mine } = await load(req)
    if (mine.tables.some((t) => t.name === name)) throw new UserError(`你已經看得到「${name}」了，重新整理就會出現。`, 409)
    const all = await whole(db), table = unheard(all.cat, mine).find((t) => t.name === name)
    // 草稿這類不能說的，和沒有這張表一樣回答。
    if (!table) throw new UserError(`找不到表格「${name}」，它可能已被改名或刪除。`, 404)
    if (databases.isFrozen(db)) throw new UserError('這個資料庫已經停用，現在不能申請。', 409)
    const list = await waiting(db), oid = String(await tableOid(all.pool, all.cat, table)), now = list.find((w) => w.user === me.id && w.oid === oid)
    if (now?.value.state === 'waiting') return
    if (list.filter((w) => w.user === me.id && w.value.state === 'waiting').length >= MOST) throw new UserError(`你已經有 ${MOST} 件申請在等，先等他們回覆。`, 409)
    if (!(await pool.query('select from tabloom.members where database_id = $1 and user_id = $2 and (access is not null or share_id is not null)', [db, me.id])).rowCount) throw new UserError('你用的是自己的資料庫帳號，請資料庫管理者開放。', 409)
    const value: Asked = { note, state: 'waiting', reply: '', by: null }
    await pool.query(`insert into tabloom.prefs (database_id, user_id, key, value) values ($1, $2, $3, $4) on conflict (database_id, user_id, key) do update set value = excluded.value, at = now()`, [db, me.id, SEE + oid, JSON.stringify(value)])
    const keeper = (await tableKeepers(pool, db)).get(name)
    tell(db, [keeper?.oid === oid ? keeper.user : all.user], `${me.email.split('@')[0]} 想看「${name}」`, note, '你負責這張表，由你決定要不要給他看。')
  }
  const tell = (db: string, people: string[], title: string, note: string, more: string, url = Object.assign(new URL(home), { hash: `${db}?todo=1` }).href) => {
    void tellPeople(db, people, { title, lines: note ? [{ text: note }] : [], more, link: { text: '打開 tabloom', url } }).catch((e: Error) => console.error(`沒有寄出通知：${e.message}`))
  }

  /** 要我決定的，以及我自己申請到哪裡了。每次打開都會問，多半沒有，所以先看有沒有再讀整個結構。 */
  const sees = async (req: DbRequest): Promise<Sees> => {
    const db = dbOf(req), me = req.me!.id
    await databases.connect(db, me)
    const { owner, tables } = await decides(req), none: Sees = { asked: [], still: [], mine: [] }
    const list = (await waiting(db)).filter((w) => w.user === me || ((owner || tables!.size) && w.value.state === 'waiting')), moved = !owner && tables!.size > 0 && await anyMoved(pool, db)
    // 系統先收起來、還沒有人決定過的欄位（後來才加的、直接在資料庫建的表）：告訴能決定的人，不然沒有人知道。
    if (owner || tables!.size) {
      // 能決定的人打開時也看一次有沒有直接在資料庫建的新表，不必等群組的人先連進來。
      if ((await pool.query(`select from tabloom.shares where database_id = $1 and access = 'view' limit 1`, [db])).rowCount) await databases.notice(db)
      const { rows: closed } = await pool.query<{ table: string; fields: string[] }>(
        `select t.key as table, array_agg(distinct c.key order by c.key) as fields from tabloom.shares s, jsonb_each(s.limits) t, jsonb_each(case when jsonb_typeof(t.value -> 'columns') = 'object' then t.value -> 'columns' else '{}' end) c
          where s.database_id = $1 and s.access = 'view' group by 1 order by 1`, [db])
      const mine = closed.filter((c) => owner || tables!.has(c.table))
      if (mine.length) {
        const all = await whole(db), known = all.cat.tables.filter((t) => !t.draft && mine.some((c) => c.table === t.name)), oids = await tableOids(all.pool, all.cat, known)
        const { rows: done } = await pool.query<{ oid: string; field: string }>('select table_oid::text as oid, field_name as field from tabloom.graded where database_id = $1', [db])
        const covered = known.flatMap((t) => {
          const fields = mine.find((c) => c.table === t.name)!.fields.filter((f) => t.fields.some((x) => x.name === f) && !done.some((d) => d.oid === String(oids.get(t.name)) && d.field === f))
          return fields.length ? [{ table: t.name, fields }] : []
        })
        if (covered.length) none.covered = covered
      }
    }
    if (!list.length && !moved) return none
    if (list.length) {
      const all = await whole(db), oids = new Map([...await tableOids(all.pool, all.cat, all.cat.tables)].map(([name, oid]) => [String(oid), name])), keepers = await tableKeepers(pool, db)
      const hidden = new Map<string, Set<string>>()
      for (const w of list) {
        const name = oids.get(w.oid), { state, reply, by, note } = w.value
        if (!hidden.has(w.to)) hidden.set(w.to, new Set((await all.cat.meta.savedLimitsOf(w.user)).filter((l) => l.hidden).map((l) => l.name)))
        // 表刪掉了，或已經用別的方法開放了。
        if (name === undefined || !hidden.get(w.to)!.has(name)) { if (!all.cat.aside.some((a) => a.name === name)) await forget(db, w.user, w.oid); continue }
        if (w.user === me) { none.mine.push({ table: name, state, reply, by }); continue }
        const keeper = keepers.get(name), lead = keeper?.oid === w.oid ? keeper.user : null
        // 管理者只看沒有負責人的，或負責人好幾天沒有回答的。
        if (lead === me || (owner && (lead === null || lead === w.user || w.late))) none.asked.push({ table: name, user: w.user, email: w.email, note, at: w.at, access: w.access, to: w.to, group: w.group === null ? null : { name: w.group, size: w.size } })
      }
    }
    if (moved) for (const { tables: seen, ...m } of await movedIn(pool, databases, db)) none.still.push(...seen.filter((t) => t.keeper === me && !t.still).map((t) => ({ ...m, table: t.name, part: t.part })))
    return none
  }

  const answer = async (req: DbRequest, { table, user, to, ok, reply = '', limit = OPEN }: { table: string; user: string; to: string; ok: boolean; reply?: string; limit?: RowLimit }) => {
    const db = dbOf(req), me = req.me!
    await requireDecider(req, table, false)
    const all = await whole(db), oid = String(await tableOid(all.pool, all.cat, all.cat.table(table))), now = (await waiting(db)).find((w) => w.user === user && w.oid === oid && w.value.state === 'waiting')
    if (!now) throw new UserError('這件申請已經處理過，或對方已經離開。', 409)
    if (now.to !== to) throw new UserError('對方剛換了群組，開放的對象不一樣了。請重新整理再看一次。', 409)
    const gone = 'delete from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3 and value ->> \'state\' = \'waiting\''
    if (ok) {
      if (limit.hidden) throw new UserError('同意的話，至少要給他看一部分。')
      await open(req, to, table, limit, { direct: false, also: async (settings) => { if (!(await settings.query(gone, [db, user, SEE + oid])).rowCount) throw new UserError('這件申請剛才已經處理過。', 409) } })
      return tell(db, [user], `你可以看「${table}」了`, '', `${me.email.split('@')[0]} 同意了你的申請。`, linkTo(db, table))
    }
    const value: Asked = { ...now.value, state: 'refused', reply, by: me.email }
    if (!(await pool.query(`update tabloom.prefs set value = $4, at = now() where database_id = $1 and user_id = $2 and key = $3 and value ->> 'state' = 'waiting'`, [db, user, SEE + oid, JSON.stringify(value)])).rowCount) throw new UserError('這件申請剛才已經處理過。', 409)
    tell(db, [user], `「${table}」沒有開放給你`, reply, `是 ${me.email.split('@')[0]} 決定的，有需要可以直接找他。`)
  }

  /** 負責人好幾天沒有回答，告訴管理者一次。 */
  const late = async () => {
    const { rows } = await pool.query<{ database: string; owner: string; n: number }>(
      `with x as (update tabloom.prefs p set value = p.value || '{"late":true}' from tabloom.databases d where d.id = p.database_id and starts_with(p.key, '${SEE}') and p.value ->> 'state' = 'waiting' and not p.value ? 'late' and p.at < now() - interval '${SEE_LATE_DAYS} days' returning d.id, d.owner_id)
       select id::text as database, owner_id::text as owner, count(*)::int as n from x group by 1, 2`)
    for (const r of rows) tell(r.database, [r.owner], `有 ${r.n} 件想看表格的申請等了 ${SEE_LATE_DAYS} 天`, '', '表的負責人還沒有回答，請你幫忙看一下。')
  }

  // ---- 調了部門的人 ----

  /** 負責人回答還要不要給他看。全部都有人說要留，就不必等期限。 */
  const still = (req: DbRequest, { table, user, keep }: { table: string; user: string; keep: boolean }) => because('review', async () => {
    const db = dbOf(req)
    await requireDecider(req, table, false)
    const now = (await movedIn(pool, databases, db)).find((m) => m.user === user), at = now?.tables.find((t) => t.name === table)
    if (!now || !at || at.still) throw new UserError('這件已經確認過，或對方已經看不到這張表。', 409)
    if (keep) await transaction(pool, (tx) => tx.query(`select tabloom.trail_add('still', $1, null, $2, $3)`, [user, db, JSON.stringify({ table, oid: at.oid })]))
    else await open(req, user, table, HIDDEN, { direct: false })
    const left = (await movedIn(pool, databases, db)).find((m) => m.user === user)
    if (left && isSettled(left)) await settleMember(pool, db, user)
  })

  return { sharing: { marked, publisher, canShare, open, preview, people, ask, sees, answer, late, still } }
}
