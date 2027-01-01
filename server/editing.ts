// 讀取與修改表格共用的做法：檢查權限、開交易、留紀錄、改名之後跟著改。每個功能都從這裡進資料庫，不自己另外寫。
import { Readable } from 'node:stream'
import type { FastifyReply } from 'fastify'
import type pg from 'pg'
import { canArrange, canKeep, ownsTable, type Access, type Clock, type Me, type RowLimit, type Table, type TableStage } from '../shared/types.ts'
import { followNames, guardNames, isUsed, movedIn, viewsUse } from './table/follow.ts'
import { keepDeciding } from './access/deciding.ts'
import { Catalog, forMe } from './table/catalog.ts'
import { begin, restructure, transaction, type Db } from './db.ts'
import { UserError } from './errors.ts'
import type { Entry } from './row/history.ts'
import { checkStage, linkedDrafts, outsiders, settle } from './access/drafts.ts'
import { applyLimit, keepColumns, touchesUnseen, type Managed } from './access/limits.ts'
import { coverAdded, coveredBy } from './access/grades.ts'
import { GROUP, seenName } from './table/meta.ts'
import * as rows from './row/rows.ts'
import * as schemaOps from './table/schema.ts'
import { narrowedIn } from './notify/comments.ts'
import { actFor, syncGates, tablesKeptBy } from './access/gates.ts'
import { tableOid } from './row/trash.ts'
import type { Agreed } from './row/deep.ts'
import type { createSharing } from './access/sharing.ts'
import type { Actor, Touched as Changed } from './notify/automate.ts'
import { type DbRequest, type DatabaseParams, type TableParams, checkClock, type Touched, type StageRequest, checkZone } from './formats.ts'
import type { Base } from './context.ts'

/** 下載時對方多久沒有繼續收就中斷。 */
const STALLED = 60_000

const FROZEN = '這個資料庫已經停用，只能看、不能改。還需要用的話，請按畫面上方的「我還要用」告訴負責人。'

export type StageBody = { params: TableParams; body: StageRequest['Body'] }

export const createEditing = ({
  pool, databases, metaOf, watches, proposals, app, automations, tryHeld, history, fresh, site,
}: Base) => {

  const load = async (req: DbRequest) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema, access } = await databases.connect(db, req.me!.id)
    return { target, access, cat: forMe(await Catalog.load(target, schema, metaOf(pool, db, req.me!.id)), req.me!.id) }
  }

  /**
   * 結構與設定分別在兩個資料庫，各開一個交易。先提交使用者的資料庫：
   * 萬一設定沒跟上，只會少了選項或檢視，不會留下指向不存在結構的設定。
   */
  const change = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema } = await databases.connect(db, req.me!.id)
    return transaction(pool, (settings) => restructure(target, async (tx) =>
      run(tx, await Catalog.load(tx, schema, metaOf(settings, db, req.me!.id)))))
  }

  /** 調整之後，每個人看不到的仍然看不到。 */
  const keeping = async <T>(tx: pg.PoolClient, cat: Catalog, run: () => Promise<T>, req?: object) => {
    const reload = () => Catalog.load(tx, cat.schema, cat.meta)
    const result = await keepDeciding(tx, cat, () => keepColumns(tx, cat, reload, async () => {
      const done = await run()
      // 正式的表後來才加的欄位沒有經過「草稿變正式」那一關：看起來敏感的先對群組收起來，等負責人決定。
      const covered = await coverAdded(tx, cat, reload, (to) => databases.memberOf(cat.meta.database, to))
      if (req && Object.keys(covered).length) coveredBy.set(req, covered)
      return done
    }))
    // 欄位改名、換類型之後，要同意才能改的還是那幾欄。
    await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
    return result
  }

  /**
   * 調整表格的結構。能改的同事在資料庫裡沒有這個權限，由 tabloom 確認後用管理者的帳號代為執行。
   * check 用他自己看得到的結構檢查要求裡提到的表格與欄位，免得碰到或透露看不到的內容。
   * 有些調整只改 tabloom 的設定，PostgreSQL 不會擋，所以用自己帳號執行的人也要檢查。
   */
  const alter = async <T>(req: DbRequest & { body?: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    try {
      const result = await alterAs(req, check, run)
      // 群組多了限制，同時在別組的人要重新看照哪一組。
      if (coveredBy.has(req)) await databases.sync({ database: (req.params as DatabaseParams).db })
      return result
    } catch (e) {
      const said = e instanceof UserError ? hushed([e.message])[0]! : null
      throw said !== null && said !== (e as Error).message && !await isManager(req) ? new UserError(said, (e as UserError).status) : e
    }
  }
  /** 不是管理者的，只知道有幾個程式在用，看不到它們的名稱。 */
  const hushed = (who: string[]) => {
    const programs = who.filter((w) => PROGRAM.test(w)), whole = programs.filter((w) => w.replace(PROGRAM, '') === '')
    return [...who.filter((w) => !whole.includes(w)).map((w) => w.replace(new RegExp(PROGRAM, 'g'), '給其他程式用的$1')), ...(whole.length ? [`${whole.length} 個其他程式`] : [])]
  }
  const PROGRAM = /(金鑰|帳號)「[^」]*」/
  const alterAs = async <T>(req: DbRequest & { body?: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    const { db } = req.params as DatabaseParams
    const manager = await databases.asManager(db, req.me!.id)
    const looked = async () => { const { cat } = await load(req); check(cat); return cat }
    const mine = manager && await looked()
    const watching = await watches.reshaping({ database: db, user: req.me!.id }, async () => mine || looked(), (req.params as Partial<TableParams>).table)
    /** 調整好了，記下欄位怎麼變了，訂閱的人才收得到。 */
    const told = async <R>(tx: pg.PoolClient, cat: Catalog, run: () => Promise<R>) => {
      const save = await watching?.(tx, cat), result = await run()
      await save?.(cat.meta.db, await Catalog.load(tx, cat.schema, cat.meta))
      return result
    }
    if (!manager || !mine) return change(req, (tx, cat) => { check(cat); return told(tx, cat, () => keeping(tx, cat, () => run(tx, cat), req)) })
    let all: Catalog | undefined
    try {
      return await transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
        const cat = all = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user))
        const mine = await databases.username(db, req.me!.id)
        if (mine) await actFor(tx, mine)
        return told(tx, cat, () => keeping(tx, cat, () => run(tx, cat), req))
      }))
    } catch (e) {
      throw all && e instanceof UserError && mentionsUnseen(e.message, mine, all, req) ? new UserError(UNSEEN, 409) : e
    }
  }

  const UNSEEN = '有你看不到的內容用到它，所以不能這樣改。請管理者處理。'
  /** 用管理者的帳號執行時，說明裡可能寫到他看不到的表格或欄位；他自己寫在要求裡的不算。 */
  const mentionsUnseen = (message: string, mine: Catalog, all: Catalog, req: DbRequest & { body?: unknown }) => {
    const names = (cat: Catalog) => cat.tables.flatMap((t) => [t.name, ...t.fields.map((f) => f.name), ...t.views.map((v) => v.name)])
    // 別人刪除的表格也看不到。
    const deleted = (cat: Catalog, by?: string) => cat.aside.flatMap((g) => (by === undefined || g.by === by ? [g.name, g.table] : []))
    const seen = new Set([...names(mine), ...deleted(mine, req.me!.id)])
    const said = JSON.stringify([req.params, req.body])
    return [...names(all), ...deleted(all)].some((n) => !seen.has(n) && message.includes(`「${n}」`) && !said.includes(JSON.stringify(n)))
  }

  /** 只能調整自己負責的表格。 */
  const own = (req: { params: unknown; method?: string }, mine: Catalog) => {
    const { table: name, field } = req.params as TableParams & { field?: string }
    const table = mine.table(name)
    // 封存的只能拿回來或刪除。
    if (!(req.method === 'DELETE' && field === undefined)) rows.checkOpen(table)
    if (!ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
    if (field !== undefined) mine.field(table, field)
    return table
  }

  /**
   * 建立表格，並記下由誰負責調整；hiddenFrom 是看不到這張表的同事，只有管理者能指定。draft 是先當草稿。
   * 從一張草稿拆出來的也是草稿，給同樣的人看，不然內容會跟著露出去。
   */
  const create = async <T>(req: DbRequest & { body: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<{ result: T; /** 建立了哪一張，或哪幾張。 */ name: string | string[] }>) => {
    const { db } = req.params as DatabaseParams
    const hidden: Managed[] = []
    for (const user of new Set((req.body as { hiddenFrom?: string[] }).hiddenFrom)) hidden.push(await databases.managedMember(db, req.me!.id, user))
    const { access } = await databases.connect(db, req.me!.id)
    if (access === 'view') throw new UserError('你只能看，不能建立新表。請管理者建立，或改成「可以改」。', 403)
    return alter(req, check, async (tx, cat) => {
      const { result, name } = await run(tx, cat)
      const made = [name].flat()
      if (access) for (const one of made) await cat.meta.addManager(one, await tableOid(tx, cat, one), req.me!.id)
      const from = (req.params as Partial<TableParams>).table, source = from === undefined ? undefined : (await cat.meta.drafts()).find((d) => d.name === from)
      // 和建立表格在同一個交易裡，所以對方從頭到尾都看不到。
      if (source || (req.body as { draft?: boolean }).draft) {
        const now = await Catalog.load(tx, cat.schema, cat.meta), drafts = made.filter((one) => !now.cellsIn(one).length)
        for (const one of drafts) await cat.meta.addDraft(one, req.me!.id, source && [...source.guests, ...(source.maker === null ? [] : [source.maker])])
        await settle(tx, now, drafts)
      }
      if (hidden.length) {
        const now = await Catalog.load(tx, cat.schema, cat.meta)
        const limit: RowLimit = { match: 'all', filters: [], hidden: true }
        for (const member of hidden) for (const one of made) {
          await now.meta.saveLimit(one, member.user, limit)
          await applyLimit(tx, now, now.table(one), limit, member)
        }
      }
      return result
    })
  }

  /** 只動資料、不動結構：不需要占用設定資料庫的交易。 */
  const write = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>, agreed: Agreed | null = null) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema } = await databases.connect(db, req.me!.id)
    return transaction(agreed?.pool ?? target, async (tx) => {
      await agreed?.begin(tx)
      return run(tx, await Catalog.load(tx, schema, metaOf(pool, db, req.me!.id)))
    })
  }

  const viewer = (req: DbRequest, clock?: Clock): rows.Viewer => {
    if (clock) checkClock(clock)
    return { email: req.me!.email, clock }
  }

  const owner = (req: DbRequest) => ({ database: (req.params as DatabaseParams).db, user: req.me!.id })
  /** 救回刪除的資料時：管理者本來就看得到整張表，同事或他的 AI 刪錯時也能幫忙。
   * 這張表的負責人也可以，不必等管理者（使用者決定，2027-01-01）；限每一筆、每一欄他本來就看得到的表（trash.ts 的 seesOthers）。 */
  const rescuer = async (req: DbRequest, cat: Catalog) => {
    const me = owner(req), every = await databases.owner(me.database) === me.user
    return { ...me, every, ...(!every && { keeps: await tablesKeptBy(pool, me.database, me.user, cat.tables.map((t) => t.name)) }) }
  }

  /**
   * 名單上的名稱改了，或同一種內容換了寫法（same 是哪一欄），存好的條件跟著改。
   * 用到它的可能是改的人看不到的表格，所以用管理者的帳號。資料已經存好了，這裡失敗也不能說沒存成。
   */
  const follow = async (req: DbRequest, cat: Catalog, table: Table, log: Entry[], same?: string): Promise<{ followed?: true }> => {
    const { db } = req.params as DatabaseParams
    const gone = log.filter((e) => e.action === 'delete').map((e) => e.id)
    if (gone.length) await proposals.drop(db, table.name, gone).catch((e: unknown) => app.log.error(e, '刪除的那幾筆還留著等同意的修改'))
    const moved = [...new Set([table.labelField, same])].flatMap((f) => (f && log.length ? [[f, movedIn(f, log)] as const] : [])).filter(([, m]) => m.size)
    if (!moved.length) return {}
    try {
      const names = new Set(moved.flatMap(([, m]) => [...m.values()].map((x) => x.from)))
      const meta = metaOf(pool, db, req.me!.id)
      if (!await isUsed(meta, names)) return {}
      await meta.outdate(moved.flatMap(([, m]) => [...m].flatMap(([key, x]) => [String(key), x.from])))
      const manager = await databases.manager(db)
      await transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
        const all = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user))
        for (const [field, m] of moved) await followNames(tx, all, all.table(table.name), field, m, field === same)
      }))
      // 只在他看得到的畫面用到時才說，免得透露看不到的條件。
      return cat.tables.some((t) => viewsUse(t.views, names)) ? { followed: true } : {}
    } catch (e) {
      app.log.error(e, '條件沒有跟著改名')
      return {}
    }
  }
  const followAll = async (req: DbRequest, cat: Catalog, touched: Touched): Promise<{ followed?: true }> => {
    let followed = {}
    for (const t of touched) followed = { ...followed, ...await follow(req, cat, t.table, t.log, t.same) }
    return followed
  }

  /** 已經存好了才做；用的是設定的人的權限，回傳的只有改的人看得到的部分。 */
  const automate = async (req: DbRequest, cat: Catalog | null, touched: Changed[]) => {
    const actor: Actor = { id: req.me!.id, cat }
    const automated = await automations.run((req.params as DatabaseParams).db, actor, touched)
    return automated.length ? { automated } : {}
  }
  const changed = (touched: Touched): Changed[] => touched.map((t) => ({ table: t.table.name, log: t.log }))

  /** 改名會不會讓受限的同事看到不一樣的資料；多半沒有設定限制，不必往下查。 */
  const guard = async (req: DbRequest, tx: pg.PoolClient, cat: Catalog, table: Table, log: Entry[], /** 說明會交給 AI，不能寫出是誰受限制。 */ outside = false) => {
    const label = table.labelField
    if (!label || !log.some((e) => e.action === 'update' && e.before?.values[label] !== e.after?.values[label])) return
    if (!(await cat.meta.limitFilters()).some((f) => f.length)) return
    await metaOf(pool, (req.params as DatabaseParams).db, req.me!.id).outdate(log.flatMap((e) => [e.before?.values[label], e.after?.values[label]]).flatMap((v) => (v === null || v === undefined ? [] : [String(v)])))
    const { db } = req.params as DatabaseParams
    const manager = await databases.manager(db)
    // 管理者自己改的，用同一個連線就看得到全部。
    if (manager.user === req.me!.id) return guardNames(tx, tx, cat, table, log, true, !outside)
    const all = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    await guardNames(tx, manager.pool, all, all.table(table.name), log, false)
  }
  const propose = async (req: DbRequest, target: Db, cat: Catalog): Promise<{ proposed?: number }> => {
    if (!cat.held?.length) return {}
    const proposed = await proposals.add(target, cat, cat.held, owner(req))
    return proposed ? { proposed } : {}
  }

  /** 修改資料並留下紀錄。by 是紀錄上寫誰改的，沒有就是本人。check 讓還沒提交就要知道結果的人先檢查。 */
  const writeLogged = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog, table: Table, log: Entry[], check: () => Promise<void>) => Promise<T>, via: string | null = null,
    /** 另外要留的紀錄；edits 是這次修改記在哪幾筆。 */ also?: (tx: pg.PoolClient, cat: Catalog, table: Table, edits: string[]) => AsyncIterable<string[]>, /** 整批新增、不在 log 裡的。 */ came: () => { table: string; ids: string[] }[] = () => [], by = owner(req), agreed: Agreed | null = null) => {
    let logged: string[] = []
    const log: Entry[] = []
    try {
      const done = await write(req, async (tx, cat) => {
        const table = cat.table((req.params as TableParams).table)
        const check = () => guard(req, tx, cat, table, log, via !== null)
        const result = await run(tx, cat, table, log, check)
        await check()
        await tryHeld((req.params as DatabaseParams).db, cat.held)
        logged = await history.save(tx, cat, table, log, by, via)
        if (also) for await (const more of also(tx, cat, table, [...logged])) logged.push(...more)
        return { result, table, cat }
      }, agreed)
      const followed = await follow(req, done.cat, done.table, log)
      return { ...done.result, ...followed, ...await automate(req, done.cat, [{ table: done.table.name, log }, ...came().map((c) => ({ table: c.table, log: [], came: c.ids }))]), ...(done.cat.held?.length && await propose(req, (await databases.connect((req.params as DatabaseParams).db, req.me!.id)).pool, done.cat)) }
    } catch (e) {
      await history.forget(logged)
      throw e
    }
  }
  const isManager = (req: DbRequest) => databases.isOwner((req.params as DatabaseParams).db, req.me!.id)

  /** 自己填帳號連線的人，看資料庫給他什麼權限。 */
  const canCreate = async (target: pg.Pool, { schema, meta: { database } }: Catalog, access: Access | null) => {
    if (databases.isFrozen(database)) return false
    if (access) return access === 'edit'
    const { rows: [r] } = await target.query<{ ok: boolean }>(`select has_schema_privilege($1, 'create') as ok`, [schema])
    return r!.ok
  }

  /** 只存檔案並回傳代號；要再存進某一格，別人才看得到，所以能修改任何一張表的人都能傳。 */
  const canUpload = async (req: DbRequest, what: string) => {
    const { target, cat, access } = await load(req)
    if (!cat.tables.some((t) => t.can.insert || t.can.update || t.can.alter) && !await canCreate(target, cat, access)) throw new UserError(`你只能看，不能上傳${what}。`, 403)
  }

  const newTable = (req: DbRequest & { body: { name: string; fields?: schemaOps.NewField[]; hiddenFrom?: string[]; draft?: boolean } }, /** 在同一個交易裡接著做的，例如寫說明。 */ after?: (tx: pg.PoolClient, cat: Catalog, table: Table) => Promise<unknown>) =>
    create(req, (mine) => { for (const f of req.body.fields ?? []) if (f.linkTable !== undefined && f.linkTable !== req.body.name.trim()) mine.table(f.linkTable) }, async (tx, cat) => {
      const { fields } = req.body
      const created = await schemaOps.createTable(tx, cat, req.body.name, !fields?.length)
      for (const field of fields ?? []) {
        const now = await Catalog.load(tx, cat.schema, cat.meta)
        await schemaOps.addField(tx, now, now.table(created), field)
      }
      if (after) { const now = await Catalog.load(tx, cat.schema, cat.meta); await after(tx, now, now.table(created)) }
      return { result: { name: created }, name: created }
    })
  /** 改回草稿會影響到的事。owner 是管理資料庫的人，只有他知道每個人看得到什麼。 */
  const stageOf = async (db: string, target: Db, cat: Catalog, name: string, me: string, /** 要給他看的那個人自己的。 */ mine: Catalog): Promise<TableStage> => {
    const table = checkStage(cat, name), owner = await databases.owner(db), whole = me === owner
    const draft = (await cat.meta.drafts()).find((d) => d.name === name), saved = await cat.meta.savedLimits(name), roles = await cat.meta.roles()
    const { rows: people } = await pool.query<{ user: string; email: string; username: string | null; share: string | null; own: boolean }>(
      `select u.id::text as user, u.email, m.username, m.share_id::text as share, m.access is null and m.share_id is null as own from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.active and u.id <> $2 order by u.email`, [db, owner])
    const outside = await outsiders(target, cat, name, people.filter((p) => p.own))
    const entry = (user: string, title: string, role: string, group: boolean) => {
      const limit = saved.find((l) => l.user === role)?.limit
      const later = !limit ? 'all' as const : limit.hidden ? 'none' as const : 'part' as const
      return { user, name: title, group, sees: draft ? draft.open.includes(user) && later !== 'none' : later !== 'none', ...(whole && { will: later }) }
    }
    const groups = roles.filter((r) => r.user.startsWith(GROUP)), apps = await databases.appsOf(target, cat, name)
    const views = (await cat.meta.views(name)).filter((v) => v.kind !== 'base').map((v) => ({ ...v, name: seenName(mine, mine.table(name), v) }))
    const { rows: [n] } = await pool.query<{ n: number }>(`select count(distinct user_id)::int as n from tabloom.history where database_id = $1 and table_oid = $2 and user_id <> $3 and at > now() - interval '30 days'`, [db, await tableOid(target, cat, table), me])
    return {
      draft: draft ? { by: draft.by, at: draft.at, guests: draft.guests } : null, owner: (await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [owner])).rows[0]!.email,
      people: [...groups.map((g) => entry(g.user, g.email, g.user, true)), ...people.filter((p) => !p.own && p.user !== me).map((p) => entry(p.user, p.email, p.share ? GROUP + p.share : p.user, false))],
      outside, apps: { count: apps.length, names: whole ? apps : [] }, linked: linkedDrafts(cat, name),
      stops: views.flatMap((v) => (v.config.anyone ? [`開放大家填的「${v.name}」`] : v.teams !== null || v.delivery ? [`定時送出的「${v.name}」`] : [])),
      from: [...new Set(cat.incomingLinks(name).filter((l) => l.table.name !== name && !l.table.draft).map((l) => l.table.name))], busy: n!.n,
    }
  }
  /** 名單與影響要看得到整個結構才算得出來；能建立新表的同事由管理者的連線代查，只給他自己那張表的。 */
  const stager = async (req: DbRequest) => {
    const { db, table } = req.params as TableParams, { target, cat } = await load(req)
    own(req, cat)
    const manager = await databases.asManager(db, req.me!.id)
    const all = manager && await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    const stage = await stageOf(db, manager?.pool ?? target, all ?? cat, table, req.me!.id, cat), sees = new Set(cat.tables.map((t) => t.name))
    const mine = (names: string[]) => names.filter((n) => sees.has(n))
    return { cat, stage: { ...stage, linked: mine(stage.linked).filter((n) => cat.table(n).can.alter), from: mine(stage.from) } }
  }
  const setStage = async (req: DbRequest & StageBody) => {
    const { stage } = await stager(req), { draft, guests, also = [], agreed } = req.body, { db, table } = req.params
    // 只能邀請名單上的人；已經離開的留在原本的名單裡也不算。
    const invited = guests && [...new Set(guests)].filter((g) => stage.people.some((p) => p.user === g))
    if (guests && invited!.length < new Set(guests).size) throw new UserError('有人已經不在這個資料庫，請重新打開再選一次。', 409)
    const barred = stage.people.filter((p) => draft && invited?.includes(p.user) && p.will === 'none').map((p) => p.name)
    if (barred.length) throw new UserError(`${barred.join('、')} 在「邀請同事、設定權限」裡設定成看不到「${table}」，請先開放再邀請。`, 409)
    if (draft && !stage.draft && !agreed && (stage.apps.count || stage.stops.length || stage.people.some((p) => p.sees && !invited?.includes(p.user)))) throw new UserError(`「${table}」已經有人看得到，改回草稿後他們就看不到了。請確認後再試一次。`, 409)
    if (!draft && also.some((n) => !stage.linked.includes(n))) throw new UserError('一起變成正式的表已經改過，請重新打開再試一次。', 409)
    if (!draft && !stage.draft) return {}
    return alter(req, (mine) => { for (const n of [table, ...also]) if (!mine.table(n).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
      checkStage(cat, table)
      const now = (await cat.meta.drafts()).find((d) => d.name === table)
      if (!!now !== !!stage.draft) throw new UserError('剛才有人改過，請重新打開再試一次。', 409)
      if (!draft) await databases.setStage(tx, cat, [table, ...also], null)
      else if (!now) await databases.setStage(tx, cat, [table], { user: req.me!.id, guests: invited ?? [] })
      else if (invited) { await cat.meta.setGuests(table, invited); await settle(tx, await Catalog.load(tx, cat.schema, cat.meta), [table]) }
      await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
      return {}
    }).then((r) => { fresh.touch(db); return r })
  }
  /** 給人打開的首頁。放在平台時，網址有平台給的路徑。 */
  const home = site.href
  const linkTo = (db: string, table: string, query: Record<string, string> = {}) => {
    const to = new URL(home)
    const said = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    to.hash = [db, table].map(encodeURIComponent).join('/') + (said && `?${said}`)
    return to.href
  }
  const rowLink = (db: string) => (table: string, row?: string, answer?: string, bom?: Record<string, string>) => linkTo(db, table, bom && row !== undefined ? { bom: bom.bom!, row, ...bom } : row !== undefined ? { row } : answer !== undefined ? { answer } : {})

  /** 負責這張表、也能改內容的人。 */
  const makes = (t: Table) => t.can.alter && t.can.update && !!t.primaryKey
  /** 刪除會動到他看不到的資料時擋下來。 */
  const checkRemoval = async (req: DbRequest, target: pg.Pool, access: Access | null, table: Table, remove: string[]) => {
    // 能完整復原的表格，連過來的資料他都看得到。
    if (!access || !remove.length || !table.primaryKey || !table.can.delete || table.restorable) return
    const { db } = req.params as DatabaseParams
    const { pool: manager, schema, user } = await databases.manager(db)
    const all = await Catalog.load(manager, schema, metaOf(pool, db, user))
    if (await touchesUnseen(manager, target, all, all.table(table.name), remove)) {
      throw new UserError(`還有你看不到的資料連到${remove.length > 1 ? '其中幾筆' : '這一筆'}，刪除會動到它們，所以不能刪除。請管理者處理。`, 409)
    }
  }

  // 沒有標明時區的時間，用使用者瀏覽器的時區解讀與輸出。
  const useTimeZone = async (tx: pg.PoolClient, timeZone: string) => {
    checkZone(timeZone)
    await tx.query(`select set_config('timezone', $1, true)`, [timeZone])
  }

  /** 逐批送出 CSV；make 是用這個交易讀出內容的方法。 */
  const sendCsv = async (reply: FastifyReply, target: pg.Pool, timeZone: string, make: (tx: pg.PoolClient) => AsyncGenerator<string, number>, /** 全部送完之後，一共幾筆。 */ done: (count: number) => Promise<unknown>) => {
    async function* csv() {
      const tx = await target.connect()
      let finished = false
      try {
        await begin(tx, 'read only')
        await useTimeZone(tx, timeZone)
        // 裡面會提早提交，網路慢的人下載時才不會擋住別人調整表格。
        const count = yield* make(tx)
        finished = true
        await done(count)
      } finally {
        // 中途失敗或使用者取消時，直接關閉這條連線。
        tx.release(!finished)
      }
    }
    // 先取得第一段，查詢有錯時才能回傳正常的錯誤訊息。
    const stream = csv()
    const first = await stream.next()
    return reply.type('text/csv; charset=utf-8').send(Readable.from((async function* () {
      try {
        for (let part = first; !part.done; part = await stream.next()) {
          // 對方停住不收時中斷，不要一直占著連線。
          const stalled = setTimeout(() => reply.raw.destroy(), STALLED)
          try { yield part.value } finally { clearTimeout(stalled) }
        }
      } finally {
        await stream.return(undefined)
      }
    })()))
  }

  const checkArrange = (table: Table) => {
    rows.checkOpen(table)
    if (!canArrange(table)) throw new UserError('只有可以修改資料的人能調整大家看到的畫面。', 403)
  }

  const viewName = (raw: string) => {
    if (!raw.trim()) throw new UserError('請輸入名稱。')
    return raw.trim()
  }

  /** 只有能修改的人知道內容對不對，也只有他們能約定與確認。 */
  const checkable = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const table = cat.table((req.params as TableParams).table)
    if (!canKeep(table)) throw new UserError('只有可以修改、也看得到全部資料的人能確認內容。', 403)
    return { target, cat, meta: cat.meta, table: table.name }
  }

  /** 用某個人自己的帳號看。 */
  const seatOf = (db: string) => async (user: string) => {
    const { pool: target, schema, access } = await databases.connect(db, user)
    const cat = await Catalog.load(target, schema, metaOf(pool, db, user))
    return { db: target, cat, ...(access === null && { narrowed: await narrowedIn(target, cat) }) }
  }
  /** all 是管理者看到的，用來比對他少看到哪些；他就是管理者時是同一個。 */
  const seats = async (req: DbRequest) => {
    const { db } = req.params as DatabaseParams
    const mine = await seatOf(db)(req.me!.id)
    const all = async () => {
      const m = await databases.manager(db)
      return m.user === req.me!.id ? mine : { db: m.pool, cat: await Catalog.load(m.pool, m.schema, metaOf(pool, db, m.user)) }
    }
    return { mine, all, open: seatOf(db) }
  }

  /** 看不到那張表的人也不能動它的檢視。 */
  const viewMeta = async (req: { params: unknown; me: Me | null }) => {
    const { cat } = await load(req)
    const view = await cat.meta.view((req.params as { id: string }).id)
    const table = cat.tables.find((t) => t.name === view?.table_name)
    if (!table) throw new UserError('這個畫面已經被刪除。', 404)
    if (!view!.mine) checkArrange(table)
    return { meta: cat.meta, cat, table, saved: view!.config, mine: view!.mine, called: view!.name, /** 他看到的名稱。 */ known: seenName(cat, table, view!) }
  }
  const knownZone = (timeZone: string) => { try { new Intl.DateTimeFormat('sv', { timeZone }); return timeZone } catch { throw new UserError('不認得這個時區。') } }

  return {
    home, rowLink, load, mentionsUnseen, writeLogged, checkRemoval, guard, followAll, automate, changed, propose, setStage, linkTo, canCreate, canUpload, newTable,
    makes, change, isManager, owner, checkArrange, viewName, alter, own, stager, seats, seatOf, create, useTimeZone, write, checkable, UNSEEN, hushed,
    FROZEN, viewer, knownZone, rescuer, viewMeta, follow, STALLED, sendCsv,
  }
}

/** 每個功能的 API 拿到的東西；只取自己要用的。 */
export type Context = Base & ReturnType<typeof createEditing> & ReturnType<typeof createSharing>
