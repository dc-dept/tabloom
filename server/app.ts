// 把各功能的 API 接起來。這裡只放每個要求都會經過的檢查；API 寫在各資料夾的 *Routes.ts。
import { coveredBy } from './access/grades.ts'
import { COVERED_HEADER, type CoveredNotice } from '../shared/access/grades.ts'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import { ProblemsError } from './ai/programs.ts'
import { withDoing } from './access/trail.ts'
import { explainConnectError, isPgError, UserError } from './errors.ts'
import * as rows from './row/rows.ts'
import { explainViolation } from './table/rules.ts'
import { checkRefs, hasRefs } from './access/seen.ts'
import { DOING } from '../shared/platform/usage.ts'
import type { TableParams, DatabaseParams } from './formats.ts'
import { createBase, type AppOptions } from './context.ts'
import { createEditing, type Context } from './editing.ts'
import { outsideRoutes } from './ai/outsideRoutes.ts'
import { signInRoutes } from './account/signInRoutes.ts'
import { hostedRoutes } from './platform/hostedRoutes.ts'
import { peopleRoutes } from './account/peopleRoutes.ts'
import { orgRoutes } from './account/orgRoutes.ts'
import { reviewRoutes } from './access/reviewRoutes.ts'
import { restoredRoutes } from './platform/restoredRoutes.ts'
import { usageRoutes } from './platform/usageRoutes.ts'
import { feedbackRoutes } from './platform/feedbackRoutes.ts'
import { sproutRoutes } from './learn/sproutRoutes.ts'
import { databaseRoutes } from './database/databaseRoutes.ts'
import { playgroundRoutes } from './learn/playgroundRoutes.ts'
import { orderRoutes } from './database/orderRoutes.ts'
import { gradeRoutes } from './access/gradeRoutes.ts'
import { createSharing } from './access/sharing.ts'
import { sharingRoutes } from './access/sharingRoutes.ts'
import { memberRoutes } from './access/memberRoutes.ts'
import { accountRoutes } from './ai/accountRoutes.ts'
import { automationRoutes } from './notify/automationRoutes.ts'
import { tableRoutes } from './table/tableRoutes.ts'
import { stageRoutes } from './access/stageRoutes.ts'
import { templateRoutes } from './learn/templateRoutes.ts'
import { practiceRoutes } from './learn/practiceRoutes.ts'
import { careRoutes } from './care/careRoutes.ts'
import { fieldRoutes } from './table/fieldRoutes.ts'
import { projectionRoutes } from './table/projectionRoutes.ts'
import { reshapeRoutes } from './table/reshapeRoutes.ts'
import { watchRoutes } from './notify/watchRoutes.ts'
import { ruleRoutes } from './table/ruleRoutes.ts'
import { rowRoutes } from './row/rowRoutes.ts'
import { askRoutes } from './ask/askRoutes.ts'
import { viewRoutes } from './view/viewRoutes.ts'
import { changeRoutes } from './ai/changeRoutes.ts'
import { keyRoutes } from './ai/keyRoutes.ts'
import { integrationRoutes } from './ai/integrationRoutes.ts'
import { programRoutes } from './ai/programRoutes.ts'
import { fileRoutes } from './row/fileRoutes.ts'
import { originalRoutes } from './row/originalRoutes.ts'
import { wideRoutes } from './view/wideRoutes.ts'
import { importRoutes } from './import/importRoutes.ts'
import { historyRoutes } from './row/historyRoutes.ts'
import { familyRoutes } from './view/familyRoutes.ts'
import { bomRoutes } from './view/bomRoutes.ts'
import { pinRoutes } from './row/pinRoutes.ts'
import { acrossRoutes } from './view/acrossRoutes.ts'
import { signRoutes } from './row/signRoutes.ts'
import { handoffRoutes } from './care/handoffRoutes.ts'
import { confirmRoutes } from './notify/confirmRoutes.ts'
import { gateRoutes } from './access/gateRoutes.ts'
import { sealRoutes } from './access/sealRoutes.ts'
import { missingRoutes } from './ai/missingRoutes.ts'
import { measureRoutes } from './measure/measureRoutes.ts'
import { skillRoutes } from './ai/skillRoutes.ts'
import { commentRoutes } from './notify/commentRoutes.ts'
import { formRoutes } from './view/formRoutes.ts'
import { deliveryRoutes } from './notify/deliveryRoutes.ts'

export type { AppOptions }

/** 做完以後，有人看得到的表格、欄位或資料列可能不一樣的 API。 */
const SIGHT = /\/(members|credentials|owner|groups|requests|review)\b|\/(tables|fields|formulas|lookups|rollups|connect|disconnect|reconnect|split|undo|spread|unspread|cells|import|projections)$|\/projections\/:id$|\/(tables\/:table|fields\/:field)$|^\/api\/databases\/:db$/
/** 由平台登入時，不能再用密碼進來。 */
const PASSWORD_ROUTES = ['/api/login', '/api/invite/check', '/api/invite/accept']

const ROUTES = [
  outsideRoutes, signInRoutes, hostedRoutes, peopleRoutes, orgRoutes, reviewRoutes, usageRoutes, restoredRoutes, feedbackRoutes, sproutRoutes, databaseRoutes,
  playgroundRoutes, orderRoutes, memberRoutes, sharingRoutes, gradeRoutes, accountRoutes, automationRoutes, tableRoutes, stageRoutes, templateRoutes, practiceRoutes, careRoutes,
  fieldRoutes, projectionRoutes, reshapeRoutes, watchRoutes, ruleRoutes, rowRoutes, askRoutes, viewRoutes, changeRoutes, keyRoutes, programRoutes, integrationRoutes,
  fileRoutes, originalRoutes, wideRoutes, importRoutes, historyRoutes, familyRoutes, bomRoutes, pinRoutes, acrossRoutes, signRoutes, handoffRoutes, confirmRoutes, gateRoutes, sealRoutes,
  missingRoutes, measureRoutes, skillRoutes, commentRoutes, formRoutes, deliveryRoutes,
]

export async function createApp(options: AppOptions) {
  const base = await createBase(options), editing = { ...base, ...createEditing(base) }, context: Context = { ...editing, ...createSharing(editing) }
  const {
    logger, pool, backup, app, registrar, idle, usage, sprouts, fresh, platform, publicHost, sessionToken, auth, explainError, databases, history,
    CONFLICTS, dist, open, version, playground, oidc, teams, deliveries, watches, hooks, purgeTables, purgePractice, remindStale, remindAsked, tellPeople, tidyWide, FROZEN, load, home,
  } = context

  app.decorateRequest('me', null)
  app.decorateRequest('doing')
  // 讀完內容之後會換一個執行的脈絡，所以要再接一次。
  app.addHook('onRequest', (req, _reply, done) => { req.doing = { by: null, why: null }; withDoing(req.doing, done) })
  app.addHook('preValidation', (req, _reply, done) => withDoing(req.doing, done))
  app.addHook('onResponse', async (req, reply) => {
    // 只算畫面送出的；加入示範資料時也會呼叫這些 API。
    const route = req.routeOptions.url ?? ''
    registrar.finished(req.method, route, reply.statusCode, reply.elapsedTime)
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    if (req.me && db && table && reply.statusCode === 200) idle.finished(db, table, req.me.id, req.method, route)
    if (req.me && db && route.startsWith('/api/databases/:db/') && reply.statusCode === 200) registrar.opened(db, req.me.id, route)
    if (req.me && req.headers['x-time-zone']) {
      const event = usage.finished(req.me.id, req.method, req.routeOptions.url, req.body, reply.statusCode, req.headers[DOING])
      if (event && reply.statusCode === 200 && req.method !== 'DELETE') sprouts.tried(req.me.id, event)
    }
  })

  // 這次調整讓一些看起來敏感的欄位先對群組收起來了：不管是哪一種調整，都告訴做的人（畫面讀這個標頭）。
  app.addHook('onSend', async (req, reply) => {
    const covered = coveredBy.get(req)
    if (!covered || reply.statusCode !== 200) return
    const fields = Object.entries(covered).flatMap(([table, columns]) => Object.entries(columns).map(([field, how]) => ({ table, field, how })))
    reply.header(COVERED_HEADER, encodeURIComponent(JSON.stringify({ count: fields.length, first: fields[0]! } satisfies CoveredNotice)))
  })

  // 回覆之前就記下來，改完馬上問的人才會知道。欄位改了也算，不然十秒後會把自己加的欄位說成別人改的。
  app.addHook('onSend', async (req, reply) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    const url = req.routeOptions.url ?? '', done = reply.statusCode === 200
    if (db && done) {
      const made = req.method === 'POST' && /\/:db\/(tables|import)$/.test(url)
      const content = /\/(rows|changes|paste|import|merge|cells)$/.test(url) && !made
      if (made || table && (content || /\/(fields|formulas|links|connect|disconnect|notes|rules|split|undo|spread|unspread|tidied)$/.test(url) || /^(PATCH|DELETE)$/.test(req.method))) { fresh.touch(db, !content); if (table) registrar.opened(db, null, url, true) }
      // 誰看得到什麼可能變了，同事在哪一格也要跟著重新判斷。
      if (req.method !== 'GET' && SIGHT.test(url)) fresh.forget(db)
    }
    // 群組換了人，用到這個群組的每個資料庫都算。
    if (!db && req.method !== 'GET' && /^\/api\/(groups|org)/.test(url)) fresh.forget()
  })

  app.addHook('onRequest', async (req) => {
    if (platform && PASSWORD_ROUTES.includes(req.routeOptions.url ?? '')) throw new UserError('請從平台打開 tabloom，不用另外登入。', 404)
    // 只有平台連得到 tabloom，送來的主機名稱是平台內部的，所以不檢查。
    if (!platform && req.hostname !== publicHost) throw new UserError('不允許的主機名稱。', 403)
    // 別的網站不能借用使用者的登入狀態送出修改。
    const { origin, host } = req.headers
    if (!platform && origin && !['GET', 'HEAD'].includes(req.method) && (!URL.canParse(origin) || new URL(origin).host !== host)) {
      throw new UserError('不允許從其他網站送出的請求。', 403)
    }
    if (!req.routeOptions.url?.startsWith('/api/')) return
    const token = sessionToken(req)
    if (token) req.me = await auth.user(token)
    if (req.me && req.headers['x-time-zone']) sprouts.here(req.me.id, String(req.headers['x-time-zone']))
    if (req.me) req.doing.by = req.me.email
    if (!req.me && !(req.routeOptions.config as { public?: boolean }).public) throw new UserError('請先登入。', 401)
  })

  const fail = (req: FastifyRequest, reply: FastifyReply, status: number, error: string, more?: object) => reply.code(status).send({ error, ...more, ...platform?.failure(req.headers, status, error) })
  app.setErrorHandler(async (error: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    const known = error instanceof UserError ? error : await violation(req, error) ?? explainError(error)
    // 其他系統只看狀態碼：連不上資料庫是這邊的問題，不是對方寫錯，所以一律是 503（docs/contract.md）。
    if (req.routeOptions.url?.startsWith('/api/v1/') && explainConnectError(error)) return fail(req, reply, 503, 'tabloom 現在連不到資料庫，請稍後再試。')
    const { db } = (req.params ?? {}) as Partial<DatabaseParams>
    // 停用之後每一種修改都會被擋，原因各有不同的說法；一律說真正的原因。
    if (known && db && req.method !== 'GET' && [403, 503].includes(known.status) && databases.isFrozen(db)) return fail(req, reply, 409, FROZEN)
    if (known) return fail(req, reply, known.status, known.message, known instanceof ProblemsError ? { problems: known.problems } : undefined)
    if (error.statusCode === 413) return fail(req, reply, 413, '內容太多，請分成幾次進行。')
    if (error.statusCode && error.statusCode < 500) return fail(req, reply, error.statusCode, `請求格式不正確：${error.message}`)
    req.log.error(error)
    if (!logger) console.error(error)
    return fail(req, reply, 500, '伺服器發生錯誤，請稍後再試。')
  })
  if (platform) app.setNotFoundHandler((req, reply) => fail(req, reply, 404, '找不到這個網址，請確認路徑。'))

  /** 收進封存區的表還能做的：查詢、只影響自己的、拿回來，以及設定裡自己會檢查的。沒有列在這裡的都擋下來，以後新加的也一樣。 */
  const ON_SHELF = new Set(['PUT /idle', 'DELETE ', 'PUT /pin', 'PUT /last', 'POST /views', 'POST /query', 'POST /answer', 'POST /chart', 'POST /wide', 'POST /links', 'POST /attached/read', 'POST /compare', 'POST /past', 'POST /narrow',
    'POST /across', 'POST /across/groups', 'POST /across/export', 'POST /projections/marks', 'POST /suspects', 'POST /handed'])
  const OF_TABLE = '/api/databases/:db/tables/:table'
  app.addHook('preValidation', async (req) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>, { url: route = '' } = req.routeOptions
    if (!db || !table || !req.me || !/^\d{1,18}$/.test(db) || req.method === 'GET' || req.method === 'HEAD' || !route.startsWith(OF_TABLE) || ON_SHELF.has(`${req.method} ${route.slice(OF_TABLE.length)}`)) return
    const { rows: shelf } = await pool.query<{ name: string }>('select table_name as name from tabloom.table_use where database_id = $1 and archived_at is not null', [db])
    if (!shelf.some((t) => t.name === table)) return
    // 用他自己看得到的來看，看不到的照舊說找不到。
    const at = (await load(req)).cat.tables.find((t) => t.name === table)
    if (at) rows.checkOpen(at)
  })

  // 路徑裡有資料庫的，每一個會寫入的都先看內容裡的圖片與檔案；用金鑰的在 personal。
  app.addHook('preHandler', async (req) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    if (!db || !req.me || req.method === 'GET' || !hasRefs(req.body)) return
    // 匯入前的檢查什麼都不會寫進去，那時圖片還沒上傳。
    if (req.routeOptions.url!.endsWith('/import') && (req.body as { check?: boolean }).check === true) return
    // 不是成員的人也能填，他本來就不能放圖片。
    if (req.routeOptions.url === '/api/databases/:db/forms/:id') throw new UserError('這份表單不能放圖片或檔案。')
    const { target, cat } = await load(req)
    await checkRefs({ settings: pool, db: target, cat, history, database: db, user: req.me.id }, req.body, table)
  })

  /** 違反規則時，說出是哪條規則、和哪一筆衝突。查不出來就用一般的說明。 */
  const violation = async (req: FastifyRequest, error: Error) => {
    const { table } = (req.params ?? {}) as Partial<TableParams>
    if (!table || !isPgError(error) || !CONFLICTS.includes(error.code)) return null
    try {
      const { target, cat } = await load(req)
      return await explainViolation(target, cat, cat.table(table), error, String(req.headers['x-time-zone'] ?? 'UTC'))
    } catch {
      return null
    }
  }
  // 沒有工作階段，也不會主動通知，所以只接受 POST。
  app.route({ method: ['GET', 'DELETE'], url: '/mcp', handler: async (req, reply) => fail(req, reply.header('allow', 'POST'), 405, '這個網址給 AI 助理用 MCP 連線，請用 POST。') })

  for (const routes of ROUTES) routes(context)
  const later = setInterval(() => { context.sharing.late().catch((e: Error) => console.error(`沒有檢查完等著的申請：${e.message}`)) }, 3_600_000).unref()
  app.addHook('onClose', async () => { clearInterval(later) })

  // assets 裡的檔名會跟著內容變，可以一直留著；網頁本身每次都要問，更新後才拿得到新的。
  const setHeaders = (reply: FastifyReply, path: string) => { if (path.startsWith(join(dist, 'assets'))) void reply.header('cache-control', 'public, max-age=31536000, immutable') }
  // 開著的畫面每分鐘問一次；只有畫面真的不一樣時，才請人更新（web/src/platform/version.ts）。
  app.get('/api/version', { config: open }, async (_req, reply) => { void reply.header('cache-control', 'no-store'); return { version } })
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, setHeaders, ...(platform && { index: false }) })
    if (platform) {
      // 畫面要知道票放在哪個參數，以及給同事的網址；它自己的網址是平台內部用的。
      const about = JSON.stringify({ launch: platform.launch, home, backup: backup !== null, ...(platform.expert && { expert: platform.expert }), ...(platform.sameAccess && { sameAccess: true }) }).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
      const page = readFileSync(join(dist, 'index.html'), 'utf8').replace('</head>', `  <meta name="tabloom-platform" content="${about}" />\n  </head>`)
      app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page))
    }
  }
  return { app, auth, restored: context.restored, playground, oidc, teams, registrar, idle, deliveries, watches, hooks, sprouts, purgeTables, purgePractice, remindStale, remindAsked, tellPeople, tidyWide, sharing: context.sharing, reviews: context.reviews, tidyGone: () => databases.tidyGone() }
}
