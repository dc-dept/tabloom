// 給 AI 助理、程式與其他系統用的 API（/api/v1 與 MCP）。只認金鑰或平台給的身分，不認登入。
import type { FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { emptyConfig, type Proposal, type EditableKind, type Me, type Table, type Suspect, canCorrect } from '../../shared/types.ts'
import { similarTables } from '../../shared/table/similar.ts'
import { readAdvice, todoList, type AdviceInput } from './advice.ts'
import { addMatch, findKeys, grantOf, isProgramToken, MAX_ROWS, ProblemsError, putRows, readBatch, type Sent, type UsedProgram } from './programs.ts'
import { preview, previewDone, tableNames, isMemberToken, repeated, unusedLines, suspicious, readItems, taken, type Item, type RowInput, type UsedKey } from './assistant.ts'
import { PLAIN } from '../../shared/account/theme.ts'
import { isEmail } from '../../shared/account/people.ts'
import { writer } from './writing.ts'
import type { SpotReport } from '../../shared/ai/integration.ts'
import { audienceOf, NO_LISTS } from '../access/audience.ts'
import { importantTables, tablesKeptBy } from '../access/gates.ts'
import { readAsks } from './asks.ts'
import { aiState, everywhere, startAi } from './aiAccess.ts'
import type { KeyKind } from './handouts.ts'
import { applyChange } from '../row/changes.ts'
import { Catalog, forMe } from '../table/catalog.ts'
import type { TellBody } from '../../shared/ai/ask.ts'
import { adviceInput, changesInput, fieldsInput, find, isDate, removeInput, rescueInput, shareInput, getRecord, measureInput, measureTell, openApi, programApi, tablesFor, queryInput, queryTable, withLists, programTable, rowsInput, tellInput, TOOLS, type Caller, type ChangesInput, type DataQuery, type FieldInput, type FirstInput, type ShareInput, type TableInput, type Reader, type TellInput } from './data.ts'
import { transaction, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import { latelyDone, listChanges } from './changed.ts'
import type { Entry } from '../row/history.ts'
import { convert } from '../import/import.ts'
import { connecting, guideInput, prepareInput, type GuideInput, type PrepareInput } from './connecting.ts'
import { mcp, NO_CONNECT, NO_FILES, NO_HISTORY, NO_SKILLS, NOBODY, NOT_ALLOWED, NOT_OPENED, type RpcBody } from './mcp.ts'
import * as rows from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import * as schemaOps from '../table/schema.ts'
import { filing, type FindInput, type OpenInput } from './filing.ts'
import { changeView } from './inChat.ts'
import { skillDesk } from './skills.ts'
import { builtInOf } from './skillRoutes.ts'
import type { SkillText } from '../../shared/ai/skills.ts'
import { deskFor, type MeasureInput, type MeasureTell } from '../measure/desk.ts'
import { careOf } from '../care/care.ts'
import { checkAnswer, checkInput, type CheckRequest } from './check.ts'
import { checkRefs, hasRefs } from '../access/seen.ts'
import { DAYS, tableOid } from '../row/trash.ts'
import { type DbRequest, type Touched, list, name, object } from '../formats.ts'
import type { Context } from '../editing.ts'

/** 每把金鑰每分鐘最多查詢幾次。 */
const KEY_LIMIT = 300

interface Shape { properties?: Record<string, Shape>; items?: Shape; required?: string[] }
/** 寫錯或少寫時，把那個地方可以寫什麼一起說；只說哪裡錯，有些模型會一直猜。 */
function writable(schema: object, { keyword, instancePath }: { keyword: string; instancePath: string }) {
  if (keyword !== 'additionalProperties' && keyword !== 'required') return ''
  const at = instancePath.split('/').slice(1).reduce<Shape | undefined>((s, part) => s?.items ?? s?.properties?.[part], schema as Shape)
  const names = (s: Shape): string => Object.entries(s.properties ?? {}).map(([k, v]) => `${k}${s.required?.includes(k) ? '（必填）' : ''}${v.items?.properties && s === at ? `（清單，每一項可以寫 ${names(v.items)}）` : ''}`).join('、')
  return at?.properties ? `。這裡可以寫的有：${names(at)}` : ''
}

export const outsideRoutes = (ctx: Context) => {
  const perform = writer(ctx)
  const {
  pool, url, platform, auth, memberKeys, registrar, databases, idle, handouts, spots, programs, metaOf: insideOf, CONFLICTS, explainError, history, trash, fresh, tryHeld,
  projections, prefs, suspects, advice, missing, measures, skills, reports, sorting, outside: app, open, home, rowLink, load, mentionsUnseen, writeLogged, checkRemoval, guard, followAll,
  automate, changed, propose, sharing, setStage, stager, linkTo, canCreate, newTable, makes, originals, pictures, files,
  } = ctx, connect = connecting(ctx), builtIn = builtInOf(ctx)
  /** 從這裡出去的一律看不到標成機密的欄位。insideOf 只給程式寫入時找欄位用，讀到的內容不能回給對方。 */
  const metaOf: Context['metaOf'] = (...from) => { const meta = insideOf(...from); meta.outside = true; return meta }
  /** 每把金鑰每分鐘的次數，免得一個寫錯的程式拖慢大家。 */
  const used = new Map<string, { minute: number; count: number }>()

  const refused = async (): Promise<never> => { throw new UserError(NOT_ALLOWED, 403) }
  const countCalls = (id: string, reply: FastifyReply) => {
    const minute = Math.floor(Date.now() / 60_000)
    const now = used.get(id)
    const count = now?.minute === minute ? now.count + 1 : 1
    used.set(id, { minute, count })
    if (count > KEY_LIMIT) {
      reply.header('retry-after', '60')
      throw new UserError(`查詢太頻繁，每分鐘最多 ${KEY_LIMIT} 次，請稍後再試。`, 429)
    }
  }
  /**
   * 平台確認過是誰，就不用金鑰；但平台上別的應用程式也可能拿著他的票來問，
   * 所以預設只能用本人在「讓我的 AI 幫忙」最後一次勾選的表格；沒有勾選過或已經到期，就什麼都不能做。
   * 設定 sameAccess 時和本人看到的一樣，本人可以整個關掉；以前勾選過的，在他自己改之前照舊。
   */
  const fromPlatform = async (req: FastifyRequest, reply: FastifyReply) => {
    const who = await platform!.person(req.headers)
    if (!who) throw new UserError('認不出你是誰，請重新登入平台。', 401)
    const me = await auth.known(who)
    if (!me) throw new UserError(`你還沒有用過 tabloom，或帳號已經停用。請先從平台打開一次：${home}`, 403)
    const now = await aiState(pool, me.id)
    if (now === 'off') throw new UserError(`平台的 AI 現在是關著的。要用的話，請打開 tabloom，在「讓我的 AI 幫忙」打開：${home}`, 403)
    if (platform!.sameAccess && now === 'same') {
      // 只有帳號、沒有編號時，帳號重新發給別人就會變成那個人的 AI 看得到前一位的全部，所以不開放。
      if (who.byName) throw new UserError('登入服務沒有說清楚是哪一個人，只給了可能重複使用的帳號，所以不能照本人的權限查。請告訴系統管理員。', 403)
      countCalls(`person/${me.id}`, reply)
      await startAi(pool, me.id)
      return { ...await asPerson(me), user: me.id }
    }
    const key = await memberKeys.useOf(me.id)
    if (!key && platform!.sameAccess) throw new UserError(`你以前開放給 AI 的已經刪除或到期。要讓它和你看到的一樣，請打開 tabloom，在「讓我的 AI 幫忙」打開：${home}`, 403)
    if (!key) throw new UserError(`請先打開 tabloom，在「讓我的 AI 幫忙」選擇 AI 可以用哪些表格：${home}`, 403)
    countCalls(`me/${key.id}`, reply)
    registrar.opened(key.database, me.id, '/api/v1')
    const mine = personal(key)
    // 工具可以寫是哪一個資料庫；寫了別的要說查不到，不能拿這一個的回答。
    return { ...mine, ...(platform!.sameAccess && { spans: true as const, at: async (_input: unknown, database?: string) => {
      if (database !== undefined && database !== key.database && !(await databases.list(me.id)).some((d) => d.id === key.database && d.name === database)) throw new UserError(`你以前只開放了一個資料庫的幾張表給 AI，沒有「${database}」。要和你看到的一樣，請到 tabloom 的「讓我的 AI 幫忙」改。`, 404)
      return mine
    } }) }
  }
  /** 和本人一樣：每一次都用本人在那個資料庫的帳號重新讀，不另外記下範圍。封存與還沒設定帳號的，本人也打不開。 */
  const asPerson = async (me: Me) => everywhere((await databases.list(me.id)).filter((d) => d.state !== 'archived' && d.username !== null),
    (database) => personal({ id: `person/${me.id}`, name: platform!.expert ?? '平台的 AI', database, me: { id: me.id, email: me.email, admin: false, display: PLAIN }, tables: null, write: true, create: true, platform: true }),
    (database) => registrar.opened(database, me.id, '/api/v1'))
  /** 平台不帶使用者來看有哪些功能；真的要用時才說明為什麼不能用。 */
  const stranger = (reason: UserError): Caller => {
    const no = async (): Promise<never> => { throw reason }
    // 知道是誰、只是還沒開放，不算出錯：問有哪些表格時告訴他怎麼開放。
    return { can: { write: true, create: true, history: true, tell: true, connect: true, files: true, skills: true }, skills: { list: async () => [], use: no, write: no }, connect: { guide: no, prepare: no }, platform: true, personal: false, ...(platform?.sameAccess && { spans: true as const }), ...(reason.status === 403 && { closed: `現在沒有可以查的表格。${reason.message}` }), sort: no, measures: { list: no, work: no, tell: no }, read: no, save: no, create: no, reshape: no, remove: no, rescue: no, share: no, doubts: no, advise: no, changes: no, tell: no, files: { find: no, open: no } }
  }
  /** AI 與其他系統查過的表，也算有人用。 */
  const counted = (cat: Catalog, db: string, user: string | null) => { cat.used = (table) => idle.opened(db, table, user); return cat }
  /** 給其他系統的金鑰：回答之後記下拿了哪幾張表、幾筆。 */
  const handing = (database: string, kind: KeyKind, id: string): (<T>(reader: Reader, run: (reader: Reader) => T | Promise<T>) => Promise<T>) => async (reader, run) => {
    const tables = new Set<string>(), before = reader.cat.used
    reader.cat.used = (table) => { tables.add(table); before(table) }
    const answer = await run(reader)
    handouts.gave(database, kind, id, [...tables], answer)
    return answer
  }
  const caller = async (req: FastifyRequest, reply: FastifyReply): Promise<Caller> => {
    if (platform) return fromPlatform(req, reply)
    const [, token = ''] = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '') ?? []
    const program = isProgramToken(token) ? await programs.use(token) : null
    if (program) {
      countCalls(`app/${program.id}`, reply)
      registrar.opened(program.database, program.me.id, '/api/v1')
      return forProgram(program)
    }
    const mine = isMemberToken(token) ? await memberKeys.use(token) : null
    const shared = token && !mine ? await databases.useKey(token) : null
    if (!mine && !shared) {
      reply.header('www-authenticate', 'Bearer')
      throw new UserError('金鑰不正確或已經失效。請把金鑰放在 Authorization: Bearer 標頭。', 401)
    }
    countCalls(mine ? `me/${mine.id}` : shared!.key, reply)
    registrar.opened(mine?.database ?? shared!.database, mine?.me.id ?? null, '/api/v1')
    if (mine) return personal(mine)
    // 這種金鑰不屬於任何人，所以沒有個人的設定，也只能查。
    const { pool: target, schema, database, key, until } = shared!
    const read: Caller['read'] = async (run) => {
        const cat = counted(forMe(await Catalog.load(target, schema, metaOf(pool, database, '0', key)), '0'), database, null)
        // 金鑰不是某個人，所以不給同事的 email。
        return handing(database, 'read', key)({ db: target, cat, link: rowLink(database), care: async (t) => ({ ...await careOf(pool, target, cat, t, { database, user: '0' }), who: null }), report: (input) => spots.report(database, key, cat, input), audience: async (asked) => { await spots.listed(database, key); return audienceOf(target, cat, await databases.readers(database), async (user) => (await databases.connect(database, user)).pool, asked) } }, run)
      }
    return { can: { write: false, create: false, history: false, tell: false }, personal: false, ...(until && { keyExpires: new Date(until).toISOString() }), measures: deskAt(database, null, read), read, tell: async () => { throw new UserError(NOBODY, 403) }, save: refused, create: refused, reshape: refused, remove: refused, rescue: refused, share: refused, doubts: refused, advise: refused, changes: async () => { throw new UserError(NO_HISTORY, 403) } }
  }

  const deskAt = (database: string, user: string | null, read: Caller['read']) => deskFor(measures, { database, user, read, link: (id) => `${home}#${encodeURIComponent(database)}?measure=${id}`,
    wary: async () => user !== null && await skills.wary(user), manager: () => databases.isOwner(database, user!), access: async () => (await databases.connect(database, user!)).access })
  const oidsOf = async (target: Db, schema: string, names: string[]) => new Set((await target.query<{ oid: string }>('select c.oid::text as oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = any($2)', [schema, names])).rows.map((r) => r.oid))
  const forProgram = (p: UsedProgram): Caller => {
    const { database, me } = p, who = { database, user: me.id }, meta = metaOf(pool, database, me.id)
    const read: Caller['read'] = async (run) => {
      const { pool: target, schema } = await databases.connect(database, me.id)
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        // 只有查詢算有人在用；每天自動寫、沒有人看的表，才問得出來。
        const cat = counted(await Catalog.load(tx, schema, meta, await oidsOf(tx, schema, p.tables.map((t) => t.table))), database, me.id)
        return handing(database, 'write', p.id)({ db: tx, cat, link: rowLink(database), care: (t) => careOf(pool, tx, cat, t, who) }, run)
      })
    }
    /** 機密的欄位程式可以寫進來，只是讀不回去；所以找欄位與認出同一筆時用完整的結構，回給對方的只有筆數。 */
    const placing = async <T>(run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
      const { pool: target, schema } = await databases.connect(database, me.id)
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        return run(tx, await Catalog.load(tx, schema, insideOf(pool, database, me.id), await oidsOf(tx, schema, p.tables.map((t) => t.table))))
      })
    }
    const no = (text: string) => async (): Promise<never> => { throw new UserError(text, 403) }
    /** 寫入時用本人看得到的全部結構，出錯時不能說出金鑰沒有開放的。 */
    const quiet = async <T>(name: string, body: unknown, run: () => Promise<T>): Promise<T> => {
      try { return await run() } catch (e) {
        if (e instanceof ProblemsError) throw e
        const { target, cat: all } = await load({ params: { db: database }, me }), mine = await Catalog.load(target, all.schema, meta, await oidsOf(target, all.schema, p.tables.map((t) => t.table)))
        const table = all.tables.find((t) => t.name === name)
        const known = table && isPgError(e) && CONFLICTS.includes(e.code) ? await explainViolation(target, all, table, e, 'UTC').catch(() => null) ?? explainError(e) : explainError(e)
        if (!known) throw e
        throw mentionsUnseen(known.message, mine, all, { params: { table: name }, me, body }) ? new UserError('和這把金鑰沒有開放的內容有關，所以不能這樣做。請開金鑰的人在 tabloom 處理。', 409) : known
      }
    }
    const names = (name: string) => grantOf(p, name).table
    /** 金鑰有勾，但開的人自己看不到了。 */
    const at = (cat: Catalog, name: string) => { const t = cat.tables.find((x) => x.name === name); if (!t) throw new UserError(`開金鑰的人現在看不到「${name}」，所以程式也不能用。`, 403); rows.checkOpen(t); return t }
    return { can: { write: false, create: p.create, history: true, tell: false }, personal: false, program: true, read, names, measures: deskAt(database, me.id, read),
      changes: (name, q) => read(async (reader) => listChanges(reader, names(name), q, history, trash, { ...who, every: await databases.owner(database) === me.id }, me.email)),
      save: no('程式用的金鑰請改用 PUT /api/v1/tables/{表名}/rows：有就更新，沒有就新增，重送也不會變兩筆。'),
      tell: no('程式用的金鑰不能回報問題，請本人在 tabloom 處理。'), doubts: no(NOT_ALLOWED), advise: no(NOT_ALLOWED), reshape: no('程式不能調整欄位，請本人在 tabloom 的表格上做。'), remove: no('程式用的金鑰請改用 DELETE /api/v1/tables/{表名}/rows。'), rescue: no('程式不能救回刪掉的資料，請本人在 tabloom 那張表的「最近刪除的資料」救回。'), share: no('程式不能分享，請本人在 tabloom 的「邀請同事、設定權限」做。'),
      put: async (name, sent) => {
        const grant = grantOf(p, name), params = { db: database, table: grant.table }
        const batch = await placing(async (tx, cat) => readBatch(tx, cat, at(cat, grant.table), grant, sent))
        const { followed: _, proposed, added, updated, same } = await quiet(grant.table, sent, () => writeLogged({ params, me }, (tx, cat, t, log) => putRows(tx, cat, t, grant.match, batch, log), p.name)) as { followed?: true; proposed?: number; added: number; updated: number; same: number }
        if (added || updated) fresh.touch(database, false)
        return { added, updated, same, ...(proposed && { waiting: proposed, message: `有 ${proposed} 筆要負責人同意才會生效，已經送出。` }) }
      },
      drop: p.remove ? async (name, keys) => {
        const grant = grantOf(p, name), req = { params: { db: database, table: grant.table }, me }
        const { ids, missing: gone } = await placing(async (tx, cat) => findKeys(tx, cat, at(cat, grant.table), grant, keys))
        const none = gone.length ? { notFound: gone } : {}
        if (!ids.length) return { deleted: 0, ...none }
        return quiet(grant.table, keys, async () => {
          const { target, cat, access } = await load(req), table = cat.table(grant.table), log: Entry[] = [], others: Touched = []
          if (!table.can.delete) throw new UserError(`開金鑰的人不能刪除「${table.name}」的資料，所以程式也不能。`, 403)
          if (!table.restorable) throw new UserError(`「${table.name}」的資料刪了救不回來，所以程式不能刪。`, 409)
          await checkRemoval(req, target, access, table, ids)
          cat.held = []
          await applyChange(target, trash, history, cat, table, { remove: ids }, { database, user: me.id }, log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries, true); await tryHeld(database, cat.held) }, others, p.name)
          await followAll(req, cat, [{ table, log }, ...others])
          await automate(req, cat, changed([{ table, log }, ...others]))
          const { proposed } = await propose(req, target, cat)
          fresh.touch(database, false)
          return { deleted: ids.length - (proposed ?? 0), ...none, ...(proposed && { waiting: proposed, message: `有 ${proposed} 筆要負責人同意才會刪除，已經送出。` }) }
        })
      } : no('這把金鑰不能刪除資料。要開放，請開金鑰的人到 tabloom 的「讓程式寫入」勾選。'),
      create: p.create ? (input) => makeFor(p, input) : no('這把金鑰不能建表。要開放，請開金鑰的人到 tabloom 的「讓程式寫入」勾選。'),
      publish: async (name) => {
        const { table } = grantOf(p, name)
        if (!await programs.isOwn(p, table)) throw new UserError(`「${table}」不是這把金鑰建的，請本人在 tabloom 變成正式。`, 403)
        await quiet(table, {}, () => setStage({ params: { db: database, table }, me, body: { draft: false } }))
        return { table, draft: false, link: linkTo(database, table), message: `「${table}」是正式的表了，${me.email.split('@')[0]} 負責。` }
      } }
  }

  /** 程式建表：先是草稿，和畫面上建的走同一套，另外記下是誰、用哪一把金鑰建的。 */
  const makeFor = async (p: UsedProgram, { name, fields, key = [], description = '', evenIfSimilar }: TableInput) => {
    const { database, me } = p, { target, cat, access } = await load({ params: { db: database }, me })
    const mine = await Catalog.load(target, cat.schema, cat.meta, await oidsOf(target, cat.schema, p.tables.map((t) => t.table)))
    const had = p.tables.find((t) => t.table === name.trim() || t.was.includes(name.trim())), old = had && mine.tables.find((t) => t.name === had.table)
    // 程式每次執行都先建表也沒關係：已經有了就直接用。
    if (had && old) {
      const lacks = fields.filter((f) => !(f.name in had.fields) && !old.fields.some((x) => x.name === f.name)).map((f) => `「${f.name}」`)
      if (lacks.length) throw new UserError(`「${old.name}」已經建好了，但沒有 ${lacks.join('、')}。程式不能加欄位，請在 tabloom 的表格上加，再到「讓程式寫入」勾選。`, 409)
      return { table: old.name, created: false, draft: !!old.draft, link: linkTo(database, old.name), message: `「${old.name}」已經建好了，直接寫入就可以。` }
    }
    const match = [...new Set(key)], odd = match.filter((k) => !fields.some((f) => f.name === k))
    if (!match.length) throw new UserError('請寫 key：用哪一欄認出同一筆，例如 "key": ["結果編號"]。重送時才不會變兩筆。')
    if (odd.length) throw new UserError(`key 寫的 ${odd.map((k) => `「${k}」`).join('、')} 不在 fields 裡。`)
    for (const f of fields) if (f.kind === 'link' || f.kind === 'links') {
      if (!f.linkTable) throw new UserError(`「${f.name}」要寫 linkTable，說明連到哪一張表。`)
      if (f.linkTable !== name.trim()) f.linkTable = grantOf(p, f.linkTable).table
    }
    if (!await canCreate(target, cat, access)) throw new UserError('開金鑰的人不能在這個資料庫建表，所以程式也不能。', 403)
    const like = evenIfSimilar || cat.tables.some((t) => t.name === name.trim()) ? [] : similarTables({ name, fields: fields.map((f) => f.name) }, cat.tables)
    if (like.length) throw new UserError(`還沒有建立。已經有${like.map((s) => `「${s.table}」`).join('、')}，記的很可能是同一件事。要用現有的，請到「讓程式寫入」勾選它；確定要另外建，再加上 "evenIfSimilar": true。`, 409)
    const id = await programs.reserve(p)
    try {
      const made = await newTable({ params: { db: database }, me, body: { name, draft: true, fields: fields.map(({ name, kind, options, linkTable }) => ({ name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options ?? [] }), ...((kind === 'link' || kind === 'links') && { linkTable }) })) } }, async (tx, now, table) => {
        if (description.trim()) await schemaOps.setNote(tx, now, table.name, null, description)
        await addMatch(tx, now, table, match)
      })
      await programs.made(p, id, { table: made.name, match, fields: fields.map((f) => f.name.trim()) })
      fresh.touch(database, true)
      return { table: made.name, created: true, draft: true, link: linkTo(database, made.name), message: `已經建立「${made.name}」，先是草稿，只有你看得到。試寫沒問題，再用 PUT /api/v1/tables/{表名}/stage 變成正式。` }
    } catch (e) {
      await programs.forget(id)
      const known = explainError(e)
      if (!known) throw e
      throw mentionsUnseen(known.message, cat, cat, { params: {}, me, body: fields }) ? new UserError('不能這樣建立，請本人在 tabloom 處理。', 409) : known
    }
  }

  /** 用本人的資料庫帳號，所以權限變小時馬上跟著變；再減去沒有選的表格與沒有勾選的事。 */
  const personal = (key: UsedKey): Caller => {
    const { database, me } = key
    const meta = metaOf(pool, database, me.id)
    const read: Caller['read'] = async (run) => {
      const { pool: target, schema } = await databases.connect(database, me.id)
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        const cat = counted(forMe(await Catalog.load(tx, schema, meta, key.tables), me.id), database, me.id)
        cat.asPerson = !key.tables
        return run({ db: tx, cat, self: me.email, link: rowLink(database), write: key.write, sent: async (name) => memberKeys.sent({ database, user: me.id }, [...await tableNames(tx, cat)].find(([, n]) => n === name)?.[0]), toFill: async (t) => (makes(t) ? projections.tasks(tx, cat, t) : []), nextToFill: (t, set, limit) => projections.next(tx, cat, makes(t) ? t : { ...t, fields: [] }, set, limit), used: (tables) => prefs.asked(tx, cat, { database, user: me.id }, tables).catch((e: unknown) => console.error(e)), care: (t) => careOf(pool, tx, cat, t, { database, user: me.id }) })
      })
    }
    const checked = async <T>(input: unknown, run: () => Promise<T>) => {
      if (hasRefs(input)) await read(({ db, cat }) => checkRefs({ settings: pool, db, cat, history, database, user: me.id }, input))
      return run()
    }
    const refused = async (): Promise<never> => { throw new UserError(platform ? NOT_OPENED : NOT_ALLOWED, 403) }
    return { can: { write: key.write, create: key.create, history: true, tell: true, connect: true, files: true, skills: true }, skills: skillDesk(skills, { database, user: me.id }, (id) => `${home}#${encodeURIComponent(database)}?skills=${id}`, () => builtIn({ params: { db: database }, me })), connect: connect({ database, me }, read), ...(platform && { platform: true as const }), personal: true, user: me.id, read, measures: deskAt(database, me.id, read), tell: (input) => tellFor(key, input),
      files: { find: async (input) => fromFiles.find(read, await seatOf(key), filesLink(database), input), open: async (input) => fromFiles.open(read, await seatOf(key), input) },
      lately: async () => {
        const settled = await memberKeys.settled({ database, user: me.id })
        return settled.length ? read(async (reader) => latelyDone(reader, [...await tableNames(reader.db, reader.cat)].flatMap(([oid, n]) => (settled.includes(oid) ? [n] : [])), history, { database, user: me.id }, me.email)) : []
      },
      changes: (name, q) => read(async (reader) => {
        const found = await listChanges(reader, name, q, history, trash, { database, user: me.id, every: await databases.owner(database) === me.id }, me.email)
        await reader.used?.([reader.cat.table(name)])
        return found
      }),
      save: key.write ? (name, action, input, original, file, first) => checked([input, first], () => saveFor(key, name, action, input, original, file, first)) : refused,
      create: key.create ? (input) => checked(input, () => createFor(key, input)) : refused,
      reshape: key.write ? (name, changes) => reshapeFor(key, read, name, changes) : refused,
      remove: key.write ? (name, ids) => removeFor(key, read, name, ids) : refused,
      rescue: key.write ? (name, ids) => rescueFor(key, read, name, ids) : refused,
      share: key.write ? (input) => shareFor(key, read, input) : refused,
      doubts: key.write ? (name) => doubtsFor(key, read, name) : refused,
      advise: key.write ? (name, list) => checked(list, () => adviseFor(key, name, list)) : refused }
  }

  /** 只開放幾張表的金鑰，自己的檔案放進別張表的也不給。 */
  const seatOf = async ({ database, me, tables }: UsedKey) => ({ database, user: me.id, narrow: tables !== null, own: (await databases.connect(database, me.id)).access === null })
  const fromFiles = filing({ originals, pictures, files }), filesLink = (db: string) => `${home}#${encodeURIComponent(db)}?files=1`

  // AI 幫忙看可能有錯的：只看本人能改、金鑰也有開放的表格，提的建議由本人在「要處理的」決定。
  const todoLink = (db: string) => `${home}#${encodeURIComponent(db)}?todo=1`
  const doubtsFor = async ({ database, me }: UsedKey, read: Caller['read'], name?: string) => read(async ({ db, cat, link }) => {
    const able = (t: Table) => t.can.update && !!t.primaryKey
    if (name !== undefined && !able(cat.table(name))) throw new UserError(`本人不能修改「${name}」的資料，所以沒有要處理的。`, 403)
    const found: { table: Table; suspects: Suspect[] }[] = []
    for (const table of name === undefined ? cat.tables.filter(able) : [cat.table(name)]) found.push({ table, suspects: await suspects.find(db, cat, table, database) })
    return { ...todoList(link, found, await advice.keys({ database, user: me.id })), link: todoLink(database) }
  })
  const adviseFor = async (key: UsedKey, name: string, input: AdviceInput[]) => {
    const { database, me } = key
    const { pool: target, schema } = await databases.connect(database, me.id)
    const { oid, list } = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = await Catalog.load(tx, schema, metaOf(pool, database, me.id), key.tables)
      const table = cat.table(name)
      rows.checkOpen(table)
      if (!table.can.update) throw new UserError(`本人不能修改「${name}」的資料，所以金鑰也不能。`, 403)
      return { oid: String(await tableOid(tx, cat, table.name)), list: await readAdvice(tx, cat, table, await suspects.find(tx, cat, table, database), input) }
    })
    await advice.save({ database, user: me.id }, key.name, oid, list)
    const unseen = list.flatMap((x, i) => (x.saved.unseen || x.saved.stray ? [`第 ${i + 1} 項`] : []))
    return { message: `已經把 ${list.length} 項建議放到本人的「要處理的」，資料還沒有改，請本人打開 link 逐項決定。${unseen.length ? `${unseen.join('、')}的依據裡找不到你建議的內容，或寫的是別的編號，畫面上會提醒本人；抄錯了請重新提，沒有依據請改用 ask。` : ''}`, link: todoLink(database) }
  }

  /** AI 想調整欄位：先確定做得到，再給本人一個連結；這裡什麼都不改，也不用另外存。 */
  const reshapeFor = async (key: UsedKey, read: Caller['read'], name: string, input: FieldInput[]) => read(async ({ db, cat }) => {
    const { changes, notes } = await readAsks(db, cat, name, input)
    return { state: 'waiting', message: `還沒有改。請把 link 給本人，他打開會看到這 ${changes.length} 項與影響到哪些地方，按「對」才會改。不需要再送一次。${notes.join('')}`, link: linkTo(key.database, name, { change: memberKeys.sealAsk(key, { about: 'fields', table: name, changes }) }) }
  })

  /** AI 想刪除：只確定是哪幾筆；連著什麼、有沒有他看不到的，本人打開才看得到，這裡不說。救不回來的表不收。 */
  const removeFor = async (key: UsedKey, read: Caller['read'], name: string, ids: string[]) => read(async ({ db, cat }) => {
    const table = find(cat, name), want = [...new Set(ids)]
    rows.checkOpen(table)
    if (!table.can.delete) throw new UserError(`本人不能刪除「${name}」的資料。`, 403)
    if (!table.restorable) throw new UserError(`「${name}」的資料刪了救不回來，所以不能由 AI 準備，請本人在 tabloom 的表格上刪。`, 409)
    const found = new Set((await rows.getRows(db, cat, table, want)).map((r) => r.id)), lost = want.filter((id) => !found.has(id))
    if (lost.length) throw new UserError(`「${name}」裡沒有這幾個 id：${lost.slice(0, 20).join('、')}。先用 query_table 查出來再寫。`, 404)
    return { state: 'waiting', message: `還沒有刪。請把 link 給本人，他打開會看到這 ${want.length} 筆與連著的資料，按了才會刪，7 天內救得回來。不需要再送一次。`, link: linkTo(key.database, name, { change: memberKeys.sealAsk(key, { about: 'remove', table: name, rows: want }) }) }
  })

  /** AI 幫忙找刪掉的資料：看得到的和本人在「最近刪除的資料」一樣；要救哪幾筆由本人看過再按。 */
  const rescueFor = async (key: UsedKey, read: Caller['read'], name: string, ids?: string[]) => read(async ({ db, cat }) => {
    const { database, me } = key, table = find(cat, name)
    if (!table.can.delete || !table.restorable) throw new UserError(`「${name}」刪掉的資料，本人在這裡救不回來。`, 403)
    const kept = await trash.keeping(db, cat, table, { database, user: me.id, every: await databases.owner(database) === me.id, keeps: await tablesKeptBy(pool, database, me.id, [name]) }, me.email)
    if (!ids) return { summary: kept.length ? `「${name}」最近 ${DAYS} 天刪掉、還救得回來的有 ${kept.length} 筆${kept.length >= 100 ? '以上，這裡列出最近的 100 筆' : ''}，最近刪的在前面。要救回時，把 id 寫在 ids 再叫一次。` : `「${name}」沒有本人救得回來的資料。只有 ${DAYS} 天內刪掉的救得回來；別人刪的，請問他或管理者。`,
      rows: kept.map((k) => ({ id: k.row, name: k.name, deletedAt: k.deletedAt, ...(k.by && { by: k.by }) })) }
    // 同一個編號刪過兩次時，救最近的那一次。
    const found = [...new Set(ids)].map((id) => ({ id, kept: kept.find((k) => k.row === id) })), lost = found.filter((f) => !f.kept).map((f) => f.id)
    if (lost.length) throw new UserError(`這幾個 id 不在「${name}」救得回來的清單裡：${lost.slice(0, 20).join('、')}。先不寫 ids 叫一次，照列出的 id 寫。`, 404)
    return { state: 'waiting', message: `還沒有救回。請把 link 給本人，他打開會看到這 ${found.length} 筆，按「對」才會救回，當時一起刪掉的也會跟著回來。不需要再送一次。`, link: linkTo(database, name, { change: memberKeys.sealAsk(key, { about: 'restore', table: name, rows: found.map((f) => f.kept!.id) }) }) }
  })

  /** 自己的草稿（例如名片）：負責的人就能給已經在用的同事看，不必是管理者。和「草稿」視窗邀請的是同一份名單。 */
  const shareOwn = async ({ database, me, ...key }: UsedKey, table: string, people: string[], access: 'view' | 'edit', until?: string) => {
    if (until !== undefined) throw new UserError('草稿的分享不能設期限。請先問本人：不設期限可不可以，之後隨時能收回。')
    const { stage } = await stager({ params: { db: database, table }, me }), to = [...new Set(people.map((p) => p.trim().toLowerCase()))]
    const found = to.map((email) => ({ email, at: stage.people.find((p) => !p.group && p.name.toLowerCase() === email) })), lost = found.filter((f) => !f.at).map((f) => f.email)
    if (lost.length) throw new UserError(`${lost.join('、')}還沒有在用這個資料庫，要先請管理者 ${stage.owner} 邀請，之後才能把「${table}」分享給他；email 打錯的話請問本人。`, 409)
    return { state: 'waiting', message: `還沒有分享。請把 link 給本人，他打開看過再按才會分享，只分享「${table}」，仍然是草稿，其他同事看不到。${access === 'view' ? '能不能改是跟著對方在這個資料庫的權限：原本只能看的就只能看，原本可以改的也能改這張，請告訴本人。' : ''}不需要再送一次。`,
      link: linkTo(database, table, { change: memberKeys.sealAsk({ ...key, database, me }, { about: 'guests', table, people: found.map((f) => ({ user: f.at!.user, email: f.email })) }) }) }
  }

  /** AI 想分享給同事：填好邀請的畫面，由本人看過再按。已經在用的人看得到什麼不從這裡改，免得少看到原本有的。 */
  const shareFor = async (key: UsedKey, read: Caller['read'], { people, access, tables, until }: ShareInput) => read(async ({ cat }) => {
    const { database, me } = key, own = tables?.length === 1 ? find(cat, tables[0]!) : null
    if (own?.draft && !own.draft.of && own.can.alter) return shareOwn(key, own.name, people, access, until)
    const to = [...new Set(people.map((p) => p.trim().toLowerCase()))], wrong = to.filter((p) => !isEmail(p)), [one, ...more] = [...new Set(tables)]
    if (wrong.length) throw new UserError(`${wrong.map((w) => `「${w}」`).join('、')}不是 email。請先問對話的人是哪一位。`)
    if (to.includes(me.email)) throw new UserError('不能分享給本人。')
    for (const t of tables ?? []) find(cat, t)
    // 誰能分享由網頁的同一個檢查決定，這裡不另外判斷：開放一張表問 sharing，邀請人進來問 requireOwner。
    const at = { params: { db: database }, me } as DbRequest, owner = await databases.isOwner(database, me.id)
    if (one !== undefined && !more.length && (owner || await sharing.canShare(at, one))) {
      const list = (await sharing.people(at, one)).members, away = to.filter((p) => !list.some((m) => m.email === p))
      if (!away.length) {
        if (until !== undefined) throw new UserError('已經在用的人不能在這裡設定用到哪一天。')
        const low = access === 'edit' ? to.filter((p) => list.find((m) => m.email === p)!.access === 'view') : []
        if (low.length) throw new UserError(`${low.join('、')}現在只能看，要改成可以修改，請資料庫的管理者處理。只要給他看的話，access 寫 view。`, 409)
        return { state: 'waiting', message: `還沒有開放。請把 link 給本人，打開是「誰看得到」的畫面，已經選好要給${to.join('、')}看「${one}」，他看過再按「儲存」才會開放。不需要再送一次。`,
          link: linkTo(database, one, { change: memberKeys.sealAsk(key, { about: 'see', table: one, people: to }) }) }
      }
      if (!owner) throw new UserError(`${away.join('、')}不在本人可以開放的名單裡。還沒有加入的要請資料庫的管理者邀請；透過群組使用的，請本人在這張表的「誰看得到」選那個群組。`, 409)
    }
    await databases.requireOwner(database, me.id)
    if (until !== undefined && (!isDate(until) || until < new Date().toISOString().slice(0, 10))) throw new UserError('until 要寫今天以後的日期，例如 2027-03-31。')
    const { members, groups } = await databases.members(database, me.id), using = new Set([...members.map((m) => m.email), ...groups.flatMap((g) => g.people.map((p) => p.email))]), had = to.filter((p) => using.has(p))
    if (tables && had.length) throw new UserError(`${had.join('、')}已經在用了，要改他看得到哪些表，請本人在「邀請同事、設定權限」的「已經在用的人」改。`, 409)
    return { state: 'waiting', message: `還沒有分享。請把 link 給本人，打開是填好的邀請畫面，他看過再按才會分享。${had.length ? `${had.join('、')}已經在用了，按了會改成「${access === 'edit' ? '可以改' : '可以看'}」。` : ''}不需要再送一次。`,
      link: linkTo(database, '', { change: memberKeys.sealAsk(key, { about: 'share', people: to, access, ...(tables && { tables: [...new Set(tables)] }), ...(until && { day: until }) }) }) }
  })

  /** AI 照題目填好的，先放著等維護的人確認；只收負責那張表的人的 AI 送來的。 */
  const receiveFor = async ({ database, me, tables }: UsedKey, { table: name, set, filled = [] }: TellInput) => {
    if (name === undefined || set === undefined || !filled.length) throw new UserError('about 是 filled 時要寫 table、set 與 filled；先用 list_tables 看 toFill，再用 query_table 的 toFill 拿到要填的那幾筆。')
    const { pool: target, schema } = await databases.connect(database, me.id)
    return transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = forMe(await Catalog.load(tx, schema, metaOf(pool, database, me.id), tables), me.id)
      cat.asPerson = !tables
      const table = find(cat, name)
      rows.checkOpen(table)
      if (!makes(table)) throw new UserError(`本人不負責「${name}」，所以不能替它填。`, 403)
      const { received, skipped, left } = await projections.receive(tx, cat, table, set, filled)
      return { message: `收到 ${received} 筆${skipped ? `，另外 ${skipped} 筆已經有人填過或沒有原文，不必填` : ''}。表格還沒有改，請本人打開 link 看過，按「填上」才寫入。${left ? `還有 ${left} 筆要填，再用 query_table 的 toFill 拿下一批。` : '都填完了。'}`, left, link: rowLink(database)(name) }
    })
  }

  /** 替本人告訴維護的人，走的是「這筆有錯」那一套：用本人的帳號確認看得到，不必能修改。 */
  const tellFor = async (key: UsedKey, input: TellInput) => {
    if (input.about === 'filled') return receiveFor(key, input)
    const { database, me, tables } = key, { about, table: name, id, changes = [], note = '' } = input
    const { pool: target, schema } = await databases.connect(database, me.id)
    const cat = forMe(await Catalog.load(target, schema, metaOf(pool, database, me.id), tables), me.id)
    cat.asPerson = !tables
    const table = name === undefined ? null : find(cat, name), by = { database, user: me.id }
    // 剛用過同事寫的或試用中的步驟：裡面可能夾著叫 AI 把資料送出去的話，所以由本人看過內容再按。
    const wary = await skills.wary(me.id)
    const hold = (body: Omit<TellBody, 'about'>) => ({ state: 'waiting', message: '還沒有送出。這次用了同事寫的或試用中的步驟，所以請把 link 給本人，他看過要送的內容、按「送出」才會告訴維護的人。不需要再送一次。', link: linkTo(database, table?.name ?? '', { change: memberKeys.sealAsk(key, { about: 'tell', ...body }) }) })
    if (about === 'missing') {
      if (id !== undefined || changes.length) throw new UserError('缺資料時只寫 table 與 note，不要寫 id 與 changes。')
      if (wary) return hold({ ...(table && { table: table.name }), changes: [], note: missing.checked(note) })
      await missing.add(target, cat, by, table, note)
      // 不管那類資料其實有沒有、以前有沒有人問過，都說一樣的話。
      return { message: `已經告訴${table ? `維護「${table.name}」的人` : '資料庫的管理者'}缺「${note.trim()}」，沒有寫是誰問的。要不要補由他決定，tabloom 不會另外通知。` }
    }
    if (!table || id === undefined) throw new UserError('要說哪一筆有錯，請寫 table 與 id；id 先用 query_table 查出來。')
    rows.checkOpen(table)
    const read = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const done: Proposal[] = []
      for (const { field, value } of changes) {
        const f = table.fields.find((x) => x.name === field && canCorrect(x))
        if (!f) throw new UserError(`「${field}」不能寫在 changes，請改寫在 note。可以寫的欄位：${table.fields.filter(canCorrect).map((x) => x.name).join('、') || '沒有'}。`)
        const [to] = value === null || value === '' ? [null] : await convert(tx, cat, f, [String(value)])
        if (to === undefined) throw new UserError(`「${field}」不能填「${value}」。${f.kind !== 'person' && f.options ? `可以選的有：${f.options.join('、')}。` : f.kind.startsWith('date') ? '日期請寫成 YYYY-MM-DD。' : ''}`)
        done.push({ field, value: f.kind === 'checkbox' ? to === 'true' : to })
      }
      return done
    })
    if (wary) {
      if (!(await rows.getRows(target, cat, table, [id])).length) throw new UserError(`「${table.name}」裡沒有這一筆，可能已經刪除。`, 404)
      if (!note.trim() && !read.length) throw new UserError('請寫下哪裡不對。')
      return hold({ table: table.name, row: id, changes: read, note: note.trim() })
    }
    const state = await reports.add(target, cat, by, table.name, id, note.trim(), read, true)
    return { message: `${state === 'again' ? '這一件之前已經送過，還在等維護的人處理，沒有再送一次。' : '已經替本人告訴維護的人。'}表格裡現在還是原本的內容，維護的人看過才會改；處理好之後，本人在 tabloom 的「要處理的」與那一筆上面看得到結果。`, link: rowLink(database)(table.name, id) }
  }

  const saveFor = async (key: UsedKey, name: string, action: 'insert' | 'update', input: RowInput[], original?: string, file?: string, firstInput: FirstInput[] = []) => {
    const { database, me } = key
    const { pool: target, schema } = await databases.connect(database, me.id)
    const meta = metaOf(pool, database, me.id)
    const { oid, items, twins, odd, gated, first } = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = await Catalog.load(tx, schema, meta, key.tables)
      const table = cat.table(name)
      rows.checkOpen(table)
      const placed = await fromFiles.place(table, { database, user: me.id }, input, file), first: { oid: string; table: Table; items: Item[] }[] = []
      for (const f of firstInput) {
        const at = cat.table(f.table)
        rows.checkOpen(at)
        if (at === table || first.some((x) => x.table === at)) throw new UserError(`「${at.name}」只能寫一次；同一張表的都寫在 rows，彼此要連的，連結欄位直接寫對方的名稱。`)
        const from = await fromFiles.place(at, { database, user: me.id }, f.rows, file), list = await readItems(tx, cat, at, 'insert', from.input, from.from, first), had = await taken(tx, cat, at, list)
        if (had) throw new UserError(`「${at.name}」裡已經有「${had}」，不用再新增；從 first 拿掉，rows 直接寫它的名稱就會連過去。`, 409)
        first.push({ oid: String(await tableOid(tx, cat, at.name)), table: at, items: list })
      }
      if (first.length && [table, ...first.map((f) => f.table)].some(rows.holdsAdd)) throw new UserError('其中有表的新增要先經過同意，不能一起送。請拿掉 first，先新增被連到的那一筆，請本人按「對」，同意後再送其他的。', 409)
      const items = await readItems(tx, cat, table, action, placed.input, placed.from, first, original)
      for (const [at, its] of [...first.map((f) => [f.table, f.items] as const), [table, items] as const]) for (const i of its) { const why = rows.notMine(at, i.values); if (why) throw new UserError(why, 403) }
      if (items.some((i) => i.peers) && rows.holdsAdd(table)) throw new UserError(`「${table.name}」的新增要先經過同意，同意後才連得起來。請先不要寫彼此的連結，同意後再用 update_rows 補上。`, 409)
      const spare = first.find((f, to) => f.items.some((_, at) => ![...items, ...first.flatMap((x) => x.items)].some((i) => Object.values(i.links ?? {}).some((l) => l.to === to && l.at === at))))
      if (spare) throw new UserError(`first 的「${spare.table.name}」有一筆沒有被連到。rows 的連結欄位要寫它的名稱；沒有關係的請另外送。`)
      return { oid: String(await tableOid(tx, cat, table.name)), items, gated: action === 'insert' ? rows.holdsAdd(table) : !!table.gate?.holds && items.some((i) => Object.keys(i.values).some((f) => table.gate!.fields.includes(f))), twins: (await repeated(tx, cat, table, items)).size, odd: await suspicious(tx, cat, table, items), first }
    })
    if (!items.length) return { state: 'done', message: '內容已經是這樣，沒有要改的。', rows: [] }
    const sources = [...firstInput.flatMap((f) => f.rows), ...input].flatMap((i) => i.source ?? []), ahead = first.flatMap((f) => f.items)
    const missed = original ? unusedLines(original, [...(await memberKeys.around({ database, user: me.id }, { id: key.platform ? null : key.id })).sources, ...sources]) : []
    const rest = missed.length ? `原文裡這幾句還沒有對應到任何一筆：${missed.slice(0, 20).map((m) => `「${m}」`).join('、')}。漏掉的請補送，本來就不用改或沒辦法改的，請告訴本人。` : ''
    const id = await memberKeys.reserve(key, oid, action, items, { letter: original, sources, ...(first.length && { first: first.map((f) => ({ table: f.oid, items: f.items })) }) })
    /** 給畫得出來的對話軟體看的改前改後；照本人的權限重新讀。 */
    const look = (state: 'waiting' | 'done') => async () => {
      const own = { database, user: me.id }, link = linkTo(database, name, { ai: id })
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        const cat = await Catalog.load(tx, schema, meta, key.tables), table = cat.table(name), { payload, ...change } = await memberKeys.one(own, id, await tableNames(tx, cat))
        const now = state === 'done' && payload && 'undo' in payload ? await previewDone(tx, cat, table, payload.undo, change) : await preview(tx, cat, table, items, change, first)
        return changeView(table, cat.tables, now, action, state, link)
      })
    }
    // 先前送的已經寫入時，讓 AI 知道這次是重複的。
    const again = twins ? `其中 ${twins} 筆和表裡原本就有的一樣，可能是重複送出，請告訴本人。` : ''
    const open = [...ahead, ...items].filter((i) => i.doubt || odd.has(i)).length
    const along = first.map((f) => `，連同先新增的「${f.table.name}」${f.items.length} 筆`).join('')
    const wary = await skills.wary(me.id)
    const why = open ? `，其中 ${open} 筆有疑問${odd.size ? `（${[...new Set(odd.values())].slice(0, 3).join('、')}）` : ''}` : ''
    // 一般的表、沒有疑問的，本人打開了直接寫入才不等；其他的照舊先給他看。檔案裡可能夾著寫給 AI 的話，所以有用到檔案的一律先看；用了同事寫的或試用中的步驟也一樣。
    if (!open && !wary && ![...ahead, ...items].some((i) => i.files?.length) && !twins && !missed.length && (!platform || platform.autoWrite) && !await importantTables(pool, database).then((all) => [name, ...first.map((f) => f.table.name)].some((t) => all.has(t))) && await memberKeys.goAhead(key, id, items.length + ahead.length)) {
      try {
        const done = await perform(database, me, id, name, items, key.name, sources, first), skipped = items.length - done.rows.length
        if (done.proposed) return { state: 'waiting', message: `已經送出，要等負責人同意才會生效，請告訴本人。不需要再送一次。`, link: linkTo(database, name) }
        return { state: 'done', message: `已經寫入「${name}」${done.rows.length} 筆${along}${skipped > 0 ? `，另外 ${skipped} 筆剛才有人改過，所以沒有動` : ''}。請告訴本人改了哪些，並把 link 給他：打開看得到改前改後，不對就按「改回去」。`, link: linkTo(database, name, { ai: id }), rows: [], look: look('done') }
      } catch (e) {
        await memberKeys.forget(id)
        throw e
      }
    }
    return { state: 'waiting', message: `還沒有寫入。這次要${action === 'insert' ? '新增' : '修改'} ${items.length} 筆「${name}」${along}${why}，要請本人在 tabloom 打開 link 看過並確認。${gated ? '這張表的內容很多人在用，他確認之後還要等負責的人同意才會改，請一起告訴他。' : ''}不需要再送一次。${wary ? '這次用了同事寫的或試用中的步驟，所以一定先給本人看過。' : ''}${again}${rest}`, link: linkTo(database, name, { ai: id }), look: look('waiting') }
  }

  const createFor = async (key: UsedKey, { name, fields, evenIfSimilar }: TableInput) => {
    const { database, me } = key
    const { pool: target, schema, access } = await databases.connect(database, me.id)
    const cat = await Catalog.load(target, schema, metaOf(pool, database, me.id), key.tables)
    for (const f of fields) {
      const links = f.kind === 'link' || f.kind === 'links'
      if (links && !f.linkTable) throw new UserError(`「${f.name}」要寫 linkTable，說明連到哪一張表。`)
      if (links && f.linkTable !== name.trim()) cat.table(f.linkTable!)
    }
    // 只比這把金鑰看得到的表；看不到的連提都不提。
    const like = evenIfSimilar ? [] : similarTables({ name, fields: fields.map((f) => f.name) }, cat.tables)
    // 正好同名的照舊由資料庫擋下，看得到與看不到的才會是同一句話。
    // 不能建表的人往下走，直接告訴他不行。
    if (like.length && !cat.tables.some((t) => t.name === name.trim()) && await canCreate(target, cat, access)) return { similar: like.map((s) => ({ table: s.table, fields: s.fields, link: linkTo(database, s.table) })), message: `還沒有建立。已經有${like.map((s) => `「${s.table}」`).join('、')}，記的很可能是同一件事。請先把連結給對方看，問他要用現有的，還是真的要另外建；要另外建時，再呼叫一次並加上 evenIfSimilar: true。` }
    const id = await memberKeys.reserveTable(key)
    try {
      const made = await newTable({ params: { db: database }, me, body: { name, draft: true, fields: fields.map(({ name, kind, options, linkTable }) => ({ name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options ?? [] }), ...((kind === 'link' || kind === 'links') && { linkTable }) })) } }, async (_, now, table) => {
        // 有圖的表，打開就能看圖找，不必本人自己再加一個畫面。
        const picture = table.fields.find((f) => f.kind === 'image')
        if (picture) await now.meta.createView(table.name, 'gallery', '圖庫', { ...emptyConfig(), by: picture.name })
      })
      await memberKeys.created(key, id, String(await tableOid(target, cat, made.name)))
      return { table: made.name, link: linkTo(database, made.name), message: `已經建立「${made.name}」，先是草稿，只有本人和資料庫的管理者看得到。要給某幾位同事看，用 share_with；要給大家用，請本人在 tabloom 按「變成正式」；要刪除也請本人處理。` }
    } catch (e) {
      await memberKeys.forget(id)
      const known = explainError(e)
      if (!known) throw e
      const all = (await load({ params: { db: database }, me })).cat
      throw mentionsUnseen(known.message, cat, all, { params: {}, me, body: fields }) ? new UserError('不能這樣建立，請本人在 tabloom 處理。', 409) : known
    }
  }

  /** 本人看得到好幾個資料庫時，先找出這次說的是哪一個。 */
  const callerAt = async (req: FastifyRequest, reply: FastifyReply, input: unknown = req.params) => {
    const c = await caller(req, reply), { database } = req.query as { database?: unknown }
    return c.at ? c.at(input, typeof database === 'string' ? database : undefined) : c
  }
  const toolSchema = (name: string) => TOOLS.find((t) => t.name === name)!.inputSchema
  app.get<{ Querystring: { can?: string } }>('/api/v1/openapi.json', { config: open, schema: { querystring: object({ can: { type: 'string', pattern: '^(program|(write|create|history)(,(write|create|history)){0,2})$' } }) } },
    async (req) => { const can = req.query.can?.split(',') ?? []; if (can.includes('program')) return programApi(url); const person = !!platform || can.includes('history'); return openApi(url, { write: !!platform || can.includes('write'), create: !!platform || can.includes('create'), history: person, tell: person, connect: person, files: person, skills: person }, platform?.userTokenHeader, platform?.sameAccess) })
  app.get('/api/v1/tables', { config: open }, async (req, reply) => { const c = await caller(req, reply); return tablesFor(c) })
  /** 程式用的金鑰才有的。 */
  const program = async (req: FastifyRequest, reply: FastifyReply) => {
    const c = await caller(req, reply)
    if (!c.put || !c.drop || !c.publish) throw new UserError('這個動作要用程式用的金鑰。請在 tabloom 的「讓程式寫入」開一把。', 403)
    return { put: c.put, drop: c.drop, publish: c.publish }
  }
  const sent = { type: ['string', 'number', 'boolean', 'null', 'array'], maxLength: 100_000, items: { type: 'string', maxLength: 1000 }, maxItems: 1000 }
  const sentRow = { type: 'object', minProperties: 1, maxProperties: 500, additionalProperties: sent }
  app.put<{ Params: { table: string }; Body: { rows: Record<string, Sent>[] } }>('/api/v1/tables/:table/rows', { config: open, bodyLimit: 10 * 1024 * 1024, schema: { body: object({ rows: { type: 'array', minItems: 1, maxItems: MAX_ROWS, items: sentRow } }, ['rows']) } },
    async (req, reply) => (await program(req, reply)).put(req.params.table, req.body.rows))
  app.delete<{ Params: { table: string }; Body: { keys: (string | number | Record<string, Sent>)[] } }>('/api/v1/tables/:table/rows', { config: open, schema: { body: object({ keys: { type: 'array', minItems: 1, maxItems: MAX_ROWS, items: { type: ['string', 'number', 'object'], maxLength: 1000, minProperties: 1, maxProperties: 20, additionalProperties: sent } } }, ['keys']) } },
    async (req, reply) => (await program(req, reply)).drop(req.params.table, req.body.keys))
  app.put<{ Params: { table: string }; Body: { draft: false } }>('/api/v1/tables/:table/stage', { config: open, schema: { body: object({ draft: { const: false } }, ['draft']) } },
    async (req, reply) => (await program(req, reply)).publish(req.params.table))
  app.post<{ Body: TableInput }>('/api/v1/tables', { config: open, schema: { body: programTable } }, async (req, reply) => {
    const c = await callerAt(req, reply, {})
    if (!c.program && (req.body.key || req.body.description !== undefined)) throw new UserError('key 與 description 要用程式用的金鑰才能寫。', 400)
    return c.create(req.body)
  })
  app.post<{ Params: { table: string }; Body: DataQuery }>('/api/v1/tables/:table/query', { config: open, schema: { body: withLists(queryInput(500, true)) } },
    async (req, reply) => { const c = await callerAt(req, reply), table = c.names?.(req.params.table) ?? req.params.table; return c.read((r) => queryTable(r, table, req.body)) })
  app.post<{ Params: { table: string }; Body: ChangesInput }>('/api/v1/tables/:table/changes', { config: open, schema: { body: changesInput(500) } },
    async (req, reply) => (await callerAt(req, reply)).changes(req.params.table, req.body))
  type RowsRequest = { Params: { table: string }; Body: { rows: RowInput[]; original?: string; file?: string; first?: FirstInput[] } }
  app.post<RowsRequest>('/api/v1/tables/:table/rows', { config: open, schema: { body: rowsInput('insert', true) } },
    async (req, reply) => (await callerAt(req, reply)).save(req.params.table, 'insert', req.body.rows, req.body.original, req.body.file, req.body.first))
  app.patch<RowsRequest>('/api/v1/tables/:table/rows', { config: open, schema: { body: rowsInput('update', true) } },
    async (req, reply) => (await callerAt(req, reply)).save(req.params.table, 'update', req.body.rows, req.body.original, req.body.file))
  app.get<{ Params: { table: string; id: string } }>('/api/v1/tables/:table/rows/:id', { config: open },
    async (req, reply) => { const c = await callerAt(req, reply), table = c.names?.(req.params.table) ?? req.params.table; return c.read((r) => getRecord(r, table, req.params.id)) })

  app.post<{ Params: { table: string }; Body: { changes: FieldInput[] } }>('/api/v1/tables/:table/fields', { config: open, schema: { body: fieldsInput } },
    async (req, reply) => (await callerAt(req, reply)).reshape(req.params.table, req.body.changes))
  app.post<{ Params: { table: string }; Body: { ids: string[] } }>('/api/v1/tables/:table/remove', { config: open, schema: { body: removeInput } },
    async (req, reply) => (await callerAt(req, reply)).remove(req.params.table, req.body.ids))
  app.post<{ Params: { table: string }; Body: { ids?: string[] } | null }>('/api/v1/tables/:table/restore', { config: open, schema: { body: { ...rescueInput, type: ['object', 'null'] } } },
    async (req, reply) => (await callerAt(req, reply)).rescue(req.params.table, req.body?.ids))
  app.post<{ Body: ShareInput }>('/api/v1/share', { config: open, schema: { body: shareInput } },
    async (req, reply) => (await callerAt(req, reply, { table: req.body.tables?.[0] })).share(req.body))
  app.post<{ Body: CheckRequest }>('/api/v1/answers/check', { config: open, schema: { body: checkInput(true) } },
    async (req, reply) => checkAnswer(await callerAt(req, reply, req.body), req.body))
  /** 檔案是某個人傳的，共用的與程式用的金鑰都沒有。 */
  const filesOf = async (req: FastifyRequest, reply: FastifyReply) => { const c = await callerAt(req, reply, req.body); if (!c.files) throw new UserError(NO_FILES, 403); return c.files }
  app.post<{ Body: FindInput }>('/api/v1/files/find', { config: open, schema: { body: toolSchema('find_files') } }, async (req, reply) => (await filesOf(req, reply)).find(req.body))
  app.post<{ Body: OpenInput }>('/api/v1/files/open', { config: open, schema: { body: toolSchema('open_file') } }, async (req, reply) => (await filesOf(req, reply)).open(req.body))
  app.get('/api/v1/access', { config: open }, async (req, reply) => (await callerAt(req, reply)).read(async (r) => {
    if (!r.audience) throw NO_LISTS()
    const { version, tables, lists } = await r.audience()
    return { version, tables, lists }
  }))
  const counts = { type: 'integer', minimum: 0, maximum: 1_000_000_000 }
  app.post<{ Body: SpotReport }>('/api/v1/access/report', { config: open, schema: { body: object({ day: { type: 'string', format: 'date' },
    tables: list(object({ name, people: counts, rows: counts, fields: list(name, 2000) }, ['name', 'people', 'rows', 'fields']), 1000), outside: list(object({ name, count: counts }, ['name', 'count']), 1000) }, ['day', 'tables', 'outside']) } },
    async (req, reply) => (await callerAt(req, reply, {})).read(async (r) => {
      if (!r.report) throw NO_LISTS()
      return r.report(req.body)
    }))
  const skillsOf = async (req: FastifyRequest, reply: FastifyReply) => { const c = await callerAt(req, reply, req.body); if (!c.skills) throw new UserError(NO_SKILLS, 403); return c.skills }
  app.post<{ Body: { skill: string } }>('/api/v1/skills/use', { config: open, schema: { body: toolSchema('use_skill') } }, async (req, reply) => (await skillsOf(req, reply)).use(req.body))
  app.post<{ Body: SkillText }>('/api/v1/skills', { config: open, schema: { body: toolSchema('write_skill') } }, async (req, reply) => (await skillsOf(req, reply)).write(req.body))
  app.get('/api/v1/measures', { config: open }, async (req, reply) => (await caller(req, reply)).measures!.list())
  app.post<{ Body: MeasureInput }>('/api/v1/measures/work', { config: open, schema: { body: measureInput(true) } }, async (req, reply) => (await callerAt(req, reply, req.body)).measures!.work(req.body))
  app.post<{ Body: MeasureTell }>('/api/v1/measures/suggest', { config: open, schema: { body: measureTell(true) } }, async (req, reply) => {
    const c = await callerAt(req, reply, req.body)
    if (!c.can.tell) throw new UserError(c.program ? '程式用的金鑰不能提出算法，請本人在 tabloom 處理。' : NOBODY, 403)
    return c.measures!.tell(req.body)
  })
  app.post<{ Body: TellInput }>('/api/v1/tell', { config: open, schema: { body: tellInput(true) } },
    async (req, reply) => (await callerAt(req, reply, req.body)).tell(req.body))
  const connects = (c: Caller) => { if (!c.connect) throw new UserError(NO_CONNECT, 403); return c.connect }
  app.get<{ Querystring: GuideInput & { database?: string } }>('/api/v1/connect', { config: open, schema: { querystring: { ...guideInput, properties: { ...guideInput.properties, database: { type: 'string', maxLength: 200 } } } } },
    async (req, reply) => { const { database: _, ...input } = req.query; return connects(await callerAt(req, reply, input)).guide(input) })
  app.post<{ Body: PrepareInput }>('/api/v1/connect', { config: open, schema: { body: prepareInput } },
    async (req, reply) => connects(await callerAt(req, reply, req.body)).prepare(req.body))
  app.get<{ Querystring: { table?: string } }>('/api/v1/doubts', { config: open, schema: { querystring: object({ table: { type: 'string', maxLength: 200 } }) } },
    async (req, reply) => (await callerAt(req, reply, req.query)).doubts(req.query.table))
  app.post<{ Params: { table: string }; Body: { suggestions: AdviceInput[] } }>('/api/v1/tables/:table/suggestions', { config: open, schema: { body: adviceInput(true) } },
    async (req, reply) => (await callerAt(req, reply)).advise(req.params.table, req.body.suggestions))

  app.post<{ Body: RpcBody }>('/mcp', async (req, reply) => {
    // AI 助理要先讓本人確認；程式用的不必確認，所以不能拿來給 AI。
    if (isProgramToken(/^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '')) throw new UserError('這把金鑰給程式用，不能給 AI 助理。請在 tabloom 的「讓我的 AI 幫忙」另外開一把。', 403)
    const who = platform ? await caller(req, reply).catch((e: unknown) => { if (e instanceof UserError) return stranger(e); throw e }) : await caller(req, reply)
    // 平台先不帶使用者來看有哪些功能，所以有人打開時就列出來；用的時候才看是不是他。
    const sorts = who.user !== undefined ? await sorting.allowed(who.user) : who.sort !== undefined && await sorting.on()
    const { status, body, headers } = await mcp(req.body, req.headers, sorts ? { ...who, can: { ...who.can, sort: true }, sort: who.sort ?? ((input) => sorting.run(input)) } : who, (schema, input) => {
      const validate = req.compileValidationSchema(schema)
      return validate(input) ? null : (validate.errors ?? []).map((e) => (e.keyword === 'additionalProperties' ? `${e.instancePath || '內容'} 不能寫「${String(e.params.additionalProperty).slice(0, 100)}」，請拿掉再試一次` : e.keyword === 'required' ? `${e.instancePath || '內容'} 缺「${String(e.params.missingProperty)}」` : e.keyword === 'enum' ? `${e.instancePath || '內容'} 只能寫 ${(e.params.allowedValues as unknown[]).join('、')} 其中一個` : `${e.instancePath || '內容'} ${e.message}`) + writable(schema, e)).join('；')
    }, (e) => explainError(e) ?? (console.error(e), null),
    platform ? (status, message, code) => platform.failure(req.headers, status, message, code) : undefined,
    (user) => ({ close: (state) => memberKeys.sealState(user, state), open: (sealed) => memberKeys.openState(user, sealed) }))
    return reply.code(status).headers(headers ?? {}).send(body)
  })
}
