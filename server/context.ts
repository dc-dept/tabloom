import type { Server } from './formats.ts'
// 啟動時建立的東西：每個功能的物件、定時的工作與 Fastify。
import { versionIn } from '../shared/platform/version.ts'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import type { FastifyRequest } from 'fastify'
import type pg from 'pg'
import type { Me } from '../shared/types.ts'
import type { AiOptions } from './ask/ask.ts'
import type { VoiceOptions } from './ask/voice.ts'
import { AdviceBook } from './ai/advice.ts'
import { Programs } from './ai/programs.ts'
import { closeLapsed } from './ai/integrations.ts'
import { MemberKeys } from './ai/assistant.ts'
import { Auth } from './account/auth.ts'
import { Idle } from './care/idle.ts'
import { Handouts } from './ai/handouts.ts'
import { SpotChecks } from './ai/spotChecks.ts'
import * as gone from './table/gone.ts'
import { Plans } from './table/plans.ts'
import { TidyWide } from './table/tidyWide.ts'
import { markBefore } from './ai/aiAccess.ts'
import * as practice from './learn/practice.ts'
import { Catalog, type Held, forMe } from './table/catalog.ts'
import { Databases } from './database/databases.ts'
import { restructure, transaction, type Db } from './db.ts'
import { trace } from './access/trail.ts'
import { explainConnectError, explainPgError, UserError } from './errors.ts'
import { Suspects } from './care/suspects.ts'
import { Missions } from './care/missions.ts'
import { RowHistory } from './row/history.ts'
import { Fresh } from './notify/fresh.ts'
import { Presence } from './account/presence.ts'
import { remindDrafts } from './access/drafts.ts'
import { readMasks } from './access/masks.ts'
import { Meta } from './table/meta.ts'
import { siteOf } from './site.ts'
import { Oidc, type Identity, type OidcOptions } from './account/oidc.ts'
import { Platform, type PlatformOptions } from './platform/platform.ts'
import { Wishes, type WishesOptions } from './platform/wishes.ts'
import type { Backup } from './platform/backup.ts'
import { Playground } from './learn/playground.ts'
import { Projections } from './table/projections.ts'
import { ensureSettings } from './settings.ts'
import { Handoff } from './care/handoff.ts'
import { Pins } from './row/pins.ts'
import { Files } from './row/files.ts'
import { Originals, type OriginalsOptions } from './row/originals.ts'
import { Pictures } from './row/pictures.ts'
import { Comments } from './notify/comments.ts'
import { MissingData } from './ai/missing.ts'
import { Measures } from './measure/store.ts'
import { Skills } from './ai/skills.ts'
import { canSee } from './measure/work.ts'
import { Reports } from './care/reports.ts'
import { Orders } from './database/orders.ts'
import type { Provisioner } from './database/provision.ts'
import { Requests } from './database/requests.ts'
import { Directory, type DirectoryOptions } from './account/directory.ts'
import { Groups } from './account/groups.ts'
import { People } from './account/people.ts'
import { Org } from './account/org.ts'
import { Reviews } from './access/review.ts'
import { Proposals, rehearse } from './access/proposals.ts'
import { Prefs } from './account/prefs.ts'
import { PRACTICE_DAYS } from '../shared/learn/practice.ts'
import { Trash } from './row/trash.ts'
import { IdeaBoard } from './platform/ideas.ts'
import { Sorting } from './platform/sorting.ts'
import { FeedbackBox } from './platform/feedback.ts'
import { Usage } from './platform/usage.ts'
import { Sprouts } from './learn/sprout.ts'
import { Restored } from './platform/restored.ts'
import { Registrar } from './database/registry.ts'
import type { Shared } from './notify/deliver.ts'
import { Teams } from './notify/teams.ts'
import { Channels, type Message, Sender, type MailOptions, type Post } from './notify/deliver.ts'
import { Deliveries } from './notify/deliveries.ts'
import { remindAsked as mailAsked } from './access/askMail.ts'
import { notice } from './notify/notice.ts'
import { Watches } from './notify/watches.ts'
import { Automations } from './notify/automate.ts'
import { Hooks, type Send } from './notify/hooks.ts'

/** 違反規則的錯誤，可以再查出是哪一條、和哪一筆衝突。 */
const CONFLICTS = ['23505', '23P01', '22000']

const explainError = (e: unknown) => (e instanceof UserError ? e : explainConnectError(e) ?? explainPgError(e))

const COOKIE = 'tabloom_session'
const SESSION_HEADER = 'x-tabloom-session'

declare module 'fastify' {
  interface FastifyRequest { me: Me | null; /** 權限變動的紀錄要寫是誰（trail.ts）。 */ doing: { by: string | null; why: null } }
}

export interface AppOptions {
  /** tabloom 自己的設定資料庫。 */
  pool: pg.Pool
  /** 用來加密使用者的資料庫密碼。 */
  secret: string
  /** 使用者看到的網址，例如 https://tabloom.example.com。 */
  url: string
  /** 允許連線的資料庫主機；以 . 開頭表示整個網域。null 表示不限制。 */
  databaseHosts?: string[] | null
  /** 一般人不能自己加入資料庫，要申請，由系統管理員核准（docs/provision.md）。 */
  ordering?: boolean
  /** 核准之後由誰建立資料庫；null 表示由管理員填連線。 */
  provisioner?: Provisioner | null
  /** 前面有反向代理時，從 X-Forwarded-For 取得使用者的 IP。只有代理連得到時才能開啟。 */
  trustProxy?: boolean
  /** 用公司帳號登入；null 表示只用 tabloom 的密碼。 */
  oidc?: OidcOptions | null
  /** 放在公司的應用程式平台裡執行；null 表示自己有網址。 */
  platform?: PlatformOptions | null
  /** 平台上專門收需求的服務，意見改放到那裡；null 表示 tabloom 自己收。 */
  wishes?: WishesOptions | null
  /** 布在哪裡，例如「測試區」；附在意見後面。 */
  siteName?: string | null
  /** 從公司的登入服務查同事；null 表示只找用過 tabloom 的人與名冊。 */
  directory?: DirectoryOptions | null
  /** 平台的 AI 助手要讀的設定，放在 /assistant.json，不用登入。 */
  assistant?: object | null
  /** 能從畫面備份與還原的資料庫；null 表示備份由別的方法負責。 */
  backup?: Backup | null
  /** 還原之後重新啟動自己。 */
  restart?: () => void
  /** 測試區：大家共用、每天重建的示範資料放在哪個資料庫（連線字串）。null 是正式區，這些功能完全不存在。 */
  playground?: string | null
  /** 測試區要不要每天自動重建；false 只在管理員按「現在重建」時才重建。 */
  playgroundDaily?: boolean
  /** 用一句話問資料時負責解讀的模型；null 表示用內建的規則。 */
  ai?: AiOptions | null
  /** 語音轉文字的服務；沒有設定就不出現語音按鈕。 */
  voice?: VoiceOptions | null
  /** 原檔放哪裡、每人多少，以及用意思找時的模型；沒有寫就放設定資料庫、只用字找。 */
  originals?: OriginalsOptions
  /** VM 留下備份紀錄的檔案（deploy/tabloom）；null 表示不是裝在 VM。 */
  hostFile?: string | null
  /** 自動化可以通知的內部主機（WEBHOOK_HOSTS）。 */
  hookHosts?: string[]
  sendHook?: Send
  /** 表的負責人能不能自己決定那張表給誰看（TABLE_OWNERS_SHARE）；false 時只有資料庫的管理者可以。 */
  keepersShare?: boolean
  /** 送出 Teams 訊息的方法；測試時換掉。 */
  post?: Post
  /** 公司的郵件伺服器；null 表示不能寄 email。 */
  mail?: MailOptions | null
  logger?: boolean
}

export const createBase = async ({ pool, secret, url, databaseHosts = null, ordering = false, keepersShare = true, provisioner = null, trustProxy = false, oidc: oidcOptions = null, platform: platformOptions = null, directory: directoryOptions = null, wishes: wishesOptions = null, siteName = null, assistant = null, backup = null, restart, playground: playgroundUrl = null, playgroundDaily = true, ai = null, voice = null, originals: originalsOptions = {}, hostFile = null, post, mail = null, hookHosts = [], sendHook, logger = false }: AppOptions) => {
  if (secret.length < 32) throw new Error('TABLOOM_SECRET 至少要 32 個字元。')
  const oidc = oidcOptions && new Oidc(oidcOptions, secret, url)
  await ensureSettings(pool)
  trace(pool, transaction)
  const platform = platformOptions && new Platform(platformOptions)
  const wishes = platform && wishesOptions && new Wishes(wishesOptions, platform, url)
  const auth = new Auth(pool, oidc !== null || platform !== null, !platform)
  const databases = new Databases(pool, secret, databaseHosts)
  /** 每一次讀結構都從這裡開始，遮住的欄位才補得上內容。 */
  const metaOf = (settings: Db, db: string, user: string, key: string | null = null) => {
    const meta = new Meta(settings, db, user, key, async (table, ids) => readMasks(await databases.manager(db), table, ids))
    meta.frozen = databases.isFrozen(db)
    return meta
  }
  // 剛還原過時，先收好還原前已經收回的，才讓人進來、才開始送通知。
  const restored = new Restored(pool, auth, databases, metaOf)
  await restored.settle()
  const trash = new Trash(pool, secret, async (db) => {
    const manager = await databases.manager(db)
    return { pool: manager.pool, cat: await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)) }
  })
  const sprouts = new Sprouts(pool, secret)
  const history = new RowHistory(pool, secret, (by, what) => sprouts.cared(by.user, what))
  const fresh = new Fresh()
  const presence = new Presence()
  const suspects = new Suspects(pool, secret, history)
  const missions = new Missions(pool, secret, suspects, sprouts)
  const projections = new Projections(pool, secret)
  const pins = new Pins(pool)
  const plans = new Plans(pool)
  const pictures = new Pictures(pool), files = new Files(pool), originals = new Originals(pool, originalsOptions, (db) => managed(db))
  const managed = async (db: string) => {
    const manager = await databases.manager(db)
    return { ...manager, cat: await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)) }
  }
  const reports = new Reports(pool, secret)
  const missing = new MissingData(pool, secret)
  const sender = new Sender(post, mail)
  const measures = new Measures(pool, secret, async (database) => {
    const { pool: db, schema, user } = await databases.manager(database)
    return { database, user, db, cat: await Catalog.load(db, schema, metaOf(pool, database, user)), access: null, manager: true }
  }, sender.mails ? async (database, users, measure, title, lines) => {
    // 看不到用到的表的人不知道有這個算法，信裡也不能說。
    const sees = await Promise.all(users.map((u) => openAs(database, u).then(({ cat }) => canSee(cat, measure.recipe), () => false)))
    return (await tellPeople(database, users.filter((_, i) => sees[i]), { title, lines: lines.map((text) => ({ text })), more: '這封信由 tabloom 自動寄出。', link: { text: '看算法', url: `${url.replace(/\/+$/, '')}/#${database}?measure=${measure.id}` } })).length
  } : null)
  const comments = new Comments(pool, secret), skills = new Skills(pool)
  const requests = new Requests(pool)
  const orders = new Orders(pool)
  const groups = new Groups(pool)
  const staff = new People(pool, directoryOptions && new Directory(directoryOptions))
  const proposals = new Proposals(pool, secret)
  const prefs = new Prefs(pool)
  const usage = new Usage(pool)
  const feedback = new FeedbackBox(pool)
  const ideas = new IdeaBoard(pool)
  const sorting = new Sorting(pool, platform !== null)
  const registrar = new Registrar(pool, databases)
  const handoff = new Handoff(pool, prefs)
  const spots = new SpotChecks(pool)
  const handouts = new Handouts(pool)
  const idle = new Idle(pool, managed, () => registrar.policy(), sender.mails ? async (user, db, message) => {
    const { rows: [u] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1 and active', [user])
    if (u) await sender.email(u.email, message(`${url.replace(/\/+$/, '')}/#${db}`), [2_000, 10_000])
  } : null)
  const channels = new Channels(pool, secret)
  /** shared 是要送到大家都看得到的地方，所以還是草稿的表都當作沒有。whole 是管理者確定頻道裡都是該看的人，照他自己看得到的讀。 */
  const openAs = async (db: string, user: string, shared: Shared = false) => {
    // 分享給全公司的資料庫，送到大家都看得到的地方時用全公司的帳號讀：收起來的表、遮住的欄位都不會出現。
    const { pool: target, schema } = (shared === true ? await databases.connectEveryone(db) : null) ?? await databases.connect(db, user), meta = metaOf(pool, db, user)
    meta.forEveryone = !!shared
    const { rows: [u] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [user])
    return { db: target, cat: forMe(await Catalog.load(target, schema, meta), user), email: u!.email }
  }
  const org = new Org(pool, databases, auth), reviews = new Reviews(pool, databases, sender, url)
  const teams = new Teams(pool, secret, url, openAs, sender)
  const deliveries = new Deliveries(pool, url, openAs, sender, channels, history)
  const watches = new Watches(pool, url, openAs, sender, history)
  const hooks = new Hooks(pool, secret, hookHosts, sendHook)
  const automations = new Automations(pool, history, hooks, async (db, user) => {
    const { pool: target, schema } = await databases.connect(db, user)
    return { pool: target, cat: await Catalog.load(target, schema, metaOf(pool, db, user)), owner: await databases.isOwner(db, user) }
  }, (db) => fresh.touch(db), async (target, cat, held, by) => { const ids: string[] = []; await tryHeld(by.database, held); await proposals.add(target, cat, held, by, ids); return ids })
  const memberKeys = new MemberKeys(pool, secret)
  // 設定改變或還原備份之後重新啟動時，也不會把以前開放過範圍的人當成沒選過。
  if (platform) await markBefore(pool)
  const programs = new Programs(pool)
  const advice = new AdviceBook(pool, secret)
  const purgeAll = async () => { await memberKeys.purge(); await advice.purge(); await projections.purge(); await trash.purge(); await history.purge(); await comments.purge(); await watches.purge(); await usage.purge(); await feedback.purge(); await registrar.purge(); await proposals.purge(); await automations.purge(); await sprouts.purge(); await plans.purge(); await reports.purge(); await missing.purge(); await missions.purge(); await org.purge(); await handouts.purge(); await spots.purge() }
  await purgeAll()
  /** 刪除超過 7 天的表格這時才真的刪除；連不上、還有別的程式用到的，下次再試。 */
  const purgeTables = async () => {
    const { rows } = await pool.query<{ db: string }>(`select distinct v.database_id::text as db from tabloom.views v join tabloom.databases d on d.id = v.database_id
      where v.kind = 'base' and d.state = 'active' and (v.config -> 'deleted' ->> 'at')::timestamptz < now() - make_interval(days => $1)`, [gone.KEPT_DAYS])
    for (const { db } of rows) try {
      const manager = await databases.manager(db)
      for (const id of gone.overdue(await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)))) {
        await transaction(pool, (settings) => restructure(manager.pool, async (tx) => gone.dropForGood(tx, await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), id, manager.user, true)))
          .catch((e: Error) => console.error(`刪除的表格沒有清掉：${e.message}`))
      }
    } catch (e) { console.error(`刪除的表格沒有清掉：${(e as Error).message}`) }
  }
  /** 練習的表格放太久就清掉；有自己的表連到它的先留著。 */
  const purgePractice = async () => {
    const { rows } = await pool.query<{ db: string }>(`select distinct v.database_id::text as db from tabloom.views v join tabloom.databases d on d.id = v.database_id
      where v.kind = 'base' and d.state = 'active' and (v.config #>> '{sample,practice,at}')::timestamptz < now() - make_interval(days => $1)`, [PRACTICE_DAYS])
    for (const { db } of rows) try {
      const manager = await databases.manager(db)
      const old = new Set((await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))).tables.flatMap((t) => (t.practice && practice.isStale(t.practice) ? [t.practice.user] : [])))
      for (const user of old) await transaction(pool, (settings) => restructure(manager.pool, async (tx) => practice.clear(tx, () => Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), (p) => p.user === user && practice.isStale(p))))
        .catch((e: Error) => console.error(`練習的表格沒有清掉：${e.message}`))
    } catch (e) { console.error(`練習的表格沒有清掉：${(e as Error).message}`) }
  }
  // 期限到了、公司帳號太久沒登入的，一小時整理一次；能不能用不必等整理。
  const purge = setInterval(() => { void databases.expire().catch(() => {}).then(() => databases.sync({})).then(() => reviews.mail()).catch(() => {}); purgeAll().catch(() => {}); purgeTables().catch(() => {}); purgePractice().catch(() => {}); closeLapsed(pool, databases).catch(() => {}); measures.tidy().catch(() => {}) }, 3_600_000).unref()
  const flush = setInterval(() => { usage.flush().catch(() => {}) }, 60_000).unref()
  const beat = setInterval(() => { registrar.beat().then(() => registrar.flush()).then(() => idle.flush()).catch(() => {}); handouts.flush().catch((e: Error) => console.error(`給出去的紀錄還沒寫進去：${e.message}`)) }, 60_000).unref()
  /** 負責的人離開了，寄信給能決定的人；沒有郵件伺服器時只在畫面上提醒。 */
  const remindLeft = async () => { if (sender.mails) await handoff.remind((email, db, message) => sender.email(email, message(`${url.replace(/\/+$/, '')}/#${db}`), [2_000, 10_000])) }
  /** 草稿放了一陣子，寄信問負責的人；沒有郵件伺服器時只在畫面上問。連結打開就是那張草稿。 */
  const remindStale = async () => { if (sender.mails) await remindDrafts(pool, openAs, (email, db, message) => sender.email(email, message((table) => `${url.replace(/\/+$/, '')}/#${db}${table === undefined ? '' : `/${encodeURIComponent(table)}?stage=1`}`), [2_000, 10_000])) }
  /** 有修改在等同意，寄信給可以同意的人。 */
  const remindAsked = async (now = new Date(), pauses = [5_000, 30_000]) => { if (sender.mails) await mailAsked(pool, url, (email, message) => sender.email(email, message, pauses), now) }
  /** 把不是改資料的事告訴幾位同事，回傳信寄到了誰。 */
  const tellPeople = (database: string, people: string[], message: Message, pauses = [5_000, 30_000]) => notice(pool, sender.mails ? (email, m) => sender.email(email, m, pauses) : null, database, people, message)
  const tidyWide = new TidyWide({ pool, databases, metaOf, history, touch: (db) => { fresh.touch(db, true); fresh.forget(db) }, tell: tellPeople, link: (db, table) => `${url.replace(/\/+$/, '')}/#${db}/${encodeURIComponent(table)}` })
  let tidyingWide: Promise<unknown> | null = null
  // 剛啟動時不做：常常更新版本時，不必每次都看一遍。
  const sweepWide = setInterval(() => { tidyingWide ??= tidyWide.sweep().catch((e: Error) => console.error(`沒有檢查完要整理的寬表：${e.message}`)).finally(() => { tidyingWide = null }) }, 3_600_000).unref()
  const inspect = () => {
    registrar.check().catch((e: Error) => console.error(`沒有檢查完資料庫的狀況：${e.message}`)).then(() => idle.check()).catch((e: Error) => console.error(`沒有檢查完哪些表沒人用：${e.message}`))
    databases.tidyGone().catch((e: Error) => console.error(`無法收回刪除的表格的權限：${e.message}`))
    remindLeft().catch((e: Error) => console.error(`沒有檢查完誰離開了：${e.message}`))
    remindStale().catch((e: Error) => console.error(`沒有檢查完放著的草稿：${e.message}`))
  }
  // 剛啟動時先讓等著的人用。
  const firstLook = setTimeout(inspect, 30_000).unref(), nextLook = setInterval(inspect, 3_600_000).unref()
  const resettle = setInterval(() => { if (databases.unsettled.size) restored.settle().catch((e: Error) => console.error(`還原後的權限還沒有整理好：${e.message}`)) }, 60_000).unref()
  let sending: Promise<unknown> | null = null, tidying: Promise<unknown> | null = null
  const notify = setInterval(() => { sending ??= Promise.allSettled([teams.tick(), deliveries.tick(), watches.tick(), remindAsked().catch((e: Error) => console.error(`沒有檢查完等同意的修改：${e.message}`))]).finally(() => { sending = null }) }, 60_000).unref()
  const keepFiles = setInterval(() => { tidying ??= originals.tick().catch((e: Error) => console.error(`原檔沒有整理完：${e.message}`)).finally(() => { tidying = null }) }, 60_000).unref()
  const deliver = setInterval(() => { hooks.tick().catch(() => {}) }, 60_000).unref()
  const { hostname: publicHost, protocol } = new URL(url)
  const secure = protocol === 'https:'
  const site = siteOf(url)

  // 不自動轉型，否則空字串或數字會在驗證時被悄悄改成別的值。
  // 重新啟動時，把已經收到的要求做完；之後的由 Caddy 等新的一份啟動（deploy/Caddyfile）。
  const app = Fastify({ logger, trustProxy, return503OnClosing: false, ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allowUnionTypes: true } } })

  const playground = playgroundUrl ? new Playground({ app, auth }, pool, url, playgroundUrl, databases, registrar, (db) => { fresh.touch(db, true); fresh.forget(db) }) : null
  const daily = playground && playgroundDaily && setInterval(() => { void playground.tick() }, 60_000).unref()
  app.addHook('onClose', async () => { clearInterval(purge); clearInterval(resettle); clearInterval(flush); if (daily) clearInterval(daily); clearInterval(notify); clearInterval(keepFiles); clearInterval(deliver); clearInterval(beat); clearTimeout(firstLook); clearInterval(nextLook); clearInterval(sweepWide); await tidyingWide; sender.close(); await hooks.close(); await usage.flush().catch(() => {}); await sprouts.settled(); await tidying; await originals.settled(); await registrar.flush().catch(() => {}); await idle.flush().catch(() => {}); await handouts.flush().catch(() => {}); await databases.close() })

  const readCookie = (req: FastifyRequest, name: string) =>
    req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
  // 平台上的應用程式都在同一個網站，cookie 會跟著別的應用程式送來的請求一起送出，所以改用只放在畫面記憶體裡的代碼。
  const sessionToken = (req: FastifyRequest) => (platform ? req.headers[SESSION_HEADER] as string | undefined : readCookie(req, COOKIE))

  /** 登入時帶來的姓名、帳號與部門記下來，大家才能用名字找到他。記不下來也照樣登入。 */
  const remember = async (token: string, { name, account, dept }: Identity) => {
    const me = name || account || dept ? await auth.user(token) : null
    if (me) await staff.remember([{ email: me.email, name: name ?? null, account: account ?? null, dept: dept ?? null }]).catch((e: Error) => console.error(`記不下姓名：${e.message}`))
  }

  const open = { public: true }
  const adminOnly = async (req: FastifyRequest) => { if (!req.me!.admin) throw new UserError('只有管理員可以執行這個動作。', 403) }

  const dist = fileURLToPath(new URL('../web/dist', import.meta.url))
  const version = existsSync(join(dist, 'index.html')) ? versionIn(readFileSync(join(dist, 'index.html'), 'utf8')) : null

  /** 送出要負責人同意的修改之前先試寫一次，有問題的馬上說。 */
  const tryHeld = async (db: string, held: Held[] | null) => {
    if (!held?.length) return
    const manager = await databases.manager(db)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    class Enough extends Error {}
    await transaction(manager.pool, async (tx) => { await rehearse(tx, cat, held); throw new Enough() }).catch((e: unknown) => { if (!(e instanceof Enough)) throw e })
  }

  return {
    platform, auth, memberKeys, registrar, databases, idle, handouts, spots, programs, metaOf, CONFLICTS, explainError, history, trash, fresh, tryHeld, projections, prefs,
    suspects, missions, advice, missing, measures, skills, reports, app: app as unknown as Server, /** 給外部程式用的 API，不在 shared/api.ts。 */ outside: app, open, pool, url, COOKIE, secure, oidc, sprouts, adminOnly, sessionToken, readCookie, site, remember, ordering,
    voice, wishes, siteName, assistant, backup, restart, staff, handoff, groups, org, reviews, usage, hostFile, version, feedback, sorting, ideas, playground, playgroundDaily,
    restored, provisioner, orders, requests, automations, hooks, plans, comments, proposals, pictures, files, originals, presence, watches, openAs, ai, deliveries, teams, pins,
    publicHost, dist, tidyWide, purgeTables, purgePractice, remindStale, remindAsked, tellPeople, keepersShare, logger,
  }
}
export type Base = Awaited<ReturnType<typeof createBase>>
