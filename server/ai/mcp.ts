import type { IncomingHttpHeaders } from 'node:http'
import { promptOf, promptsOf } from './choosing.ts'
import { guideFor, LISTS, spanning, TOOLS, toolsFor, type Caller, type Tool } from './data.ts'
import { asking, ASKS, withAsk, type Form, type Seal } from './eliciting.ts'
import { draws, DRAWN, page, PAGE, TIMELINE, UI, type Seen } from './inChat.ts'
import type { UserError } from '../errors.ts'
import type { Shown } from './filing.ts'

// MCP（Model Context Protocol）：AI 助理連接工具的標準。每個請求各自獨立，不保留工作階段。
// 2026-07-28 版把版本寫在每個請求裡；更早的版本先用 initialize 打招呼。各家 AI 平台更新的速度不同，所以兩種都支援。

const MODERN = ['2026-07-28']
// 2024-11-05 的標準沒有這種連線方式，但不少用戶端用新的連線方式、報的仍是這個版本；回別的版本它們會直接斷線。
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const META = 'io.modelcontextprotocol/'

export interface RpcBody {
  jsonrpc?: unknown
  id?: string | number | null
  method?: unknown
  params?: Record<string, unknown> & { _meta?: Record<string, unknown> }
}

/** 沒有列出來的功能，硬要呼叫時。 */
export const NOT_ALLOWED = '這把金鑰不能做這件事。要開放的話，請本人在 tabloom 的「我的 AI 金鑰」勾選。'
/** 共用的金鑰開放的是現在的內容，以前的內容可能是後來才改掉的。 */
export const NO_HISTORY = '共用的金鑰只能查現在的內容，查不到以前改過什麼。要查的話，請用本人在 tabloom「讓我的 AI 幫忙」開的金鑰，或在那張表的「最近改了什麼」看。'

/** 共用的金鑰不屬於誰，維護的人不知道要回覆誰。 */
export const NOBODY = '共用的金鑰不是某個人，不能替人送出。請對話的人在 tabloom 打開那一筆，按「這筆有錯」。'
/** 檔案是某個人傳的，不屬於誰的金鑰不知道該給誰的。 */
export const NO_FILES = '這把金鑰不是某個人，所以不能用傳上來的檔案。請用本人在 tabloom「讓我的 AI 幫忙」開的金鑰。'
/** 從平台來的 AI 沒有金鑰，說法不同。 */
export const NOT_OPENED = '本人還沒有開放這件事。要開放的話，請他到 tabloom 的「讓我的 AI 幫忙」打開；某一筆有錯或缺資料時，可以先用 tell_keeper 告訴維護的人。'

/** 步驟是某個人教的。 */
export const NO_SKILLS = '這把金鑰不是某個人，所以沒有教過的步驟。請用本人在 tabloom「讓我的 AI 幫忙」開的金鑰。'

/** 申請要記在某個人名下。 */
export const NO_CONNECT = '共用的金鑰不是某個人，不能替人準備對接。請對話的人打開 tabloom，在資料庫選項的「系統對接」申請。'

/** 整理意見要由管理員打開，而且只認他的 AI。 */
export const NOT_SORTER = '只有在 tabloom 的「大家的意見」打開「讓 AI 整理」的管理員，他的 AI 才能整理意見。'

/** 要另外開放，但只是看的。 */
const READS = new Set<string>(['history', 'files'])

type Reply = { status: number; body?: object; headers?: Record<string, string> }
/** 檢查參數，不符合時回傳原因。 */
type Check = (schema: object, input: unknown) => string | null

const serverInfo = { name: 'tabloom', title: 'tabloom', version: '1' }
/** 較早的版本只在打招呼時說畫不畫得出來，之後靠這個代號記得；裡面沒有別的內容，也不必存。 */
const SESSION = 'ui'
/** 有教過步驟的人才有選單；畫得出來的才說有畫面。 */
const capabilitiesOf = (caller: Caller, drawn: boolean) => ({ tools: {}, ...(caller.can.skills && { prompts: {} }), ...(drawn && { resources: {}, extensions: { [UI]: {} } }) })
/** 表單只有寫明支援，或照舊寫法沒有細分的才能用。 */
const canFill = (capabilities: unknown) => { const e = (capabilities as { elicitation?: object } | undefined)?.elicitation; return !!e && ('form' in e || !Object.keys(e).length) }
/** 清單只有在 tabloom 更新時才會變；個人金鑰的還會跟著勾選的內容變，所以不能共用，也不能留太久。 */
const cachedFor = ({ personal }: Caller, /** 清單照對方的軟體做得到什麼而不同，也不能共用。 */ apart = false) => (personal || apart ? { ttlMs: 60_000, cacheScope: 'private' } : { ttlMs: 3_600_000, cacheScope: 'public' })

/** 不能直接放進標頭的名稱會用 base64 包起來。 */
function headerText(raw: string | string[] | undefined) {
  if (typeof raw !== 'string') return undefined
  const [, encoded] = /^=\?base64\?(.*)\?=$/.exec(raw) ?? []
  return encoded === undefined ? raw : Buffer.from(encoded, 'base64').toString()
}

/** 平台補上的占位參數：不認得、也沒有內容。有內容的照樣拒絕，不然少看一個條件會答錯。 */
const BLANK = new Set(['""', '"{}"', '"[]"', 'null', '{}', '[]'])
const withoutBlanks = (args: unknown, { properties = {} }: { properties?: object }) => (typeof args !== 'object' || args === null || Array.isArray(args) ? args
  : Object.fromEntries(Object.entries(args).filter(([key, value]) => key in properties || !BLANK.has(JSON.stringify(value)))))

export async function mcp(body: RpcBody, headers: IncomingHttpHeaders, caller: Caller, check: Check, explain: (e: unknown) => UserError | null, /** 平台要求的錯誤欄位。 */ failure?: (status: number, message: string, code?: string) => object, /** 反問的狀態怎麼加密；沒有就不反問。 */ sealFor?: (user: string) => Seal): Promise<Reply> {
  const { id, method, params = {} } = body && typeof body === 'object' && !Array.isArray(body) ? body : {} as RpcBody
  const fail = (status: number, code: number, message: string, data?: object, said?: string): Reply =>
    ({ status, body: { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...((data || failure) && { data: { ...failure?.(status === 200 ? 400 : status, said ?? message, said && 'UNKNOWN_TOOL'), ...data } }) } } })
  if (body?.jsonrpc !== '2.0' || typeof method !== 'string' || typeof params !== 'object' || params === null) return fail(400, -32600, 'Invalid Request')

  const header = headerText(headers['mcp-protocol-version'])
  const declared = params._meta?.[`${META}protocolVersion`]
  const modern = declared !== undefined || (header !== undefined && !LEGACY.includes(header))
  if (modern) {
    if (declared !== undefined && declared !== header) return fail(400, -32020, 'Header mismatch: MCP-Protocol-Version')
    if (!MODERN.includes(header!)) return fail(400, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: header })
    if (declared === undefined) return fail(400, -32020, 'Header mismatch: MCP-Protocol-Version')
    if (headerText(headers['mcp-method']) !== method) return fail(400, -32020, 'Header mismatch: Mcp-Method')
    if (((method === 'tools/call' || method === 'prompts/get') && headerText(headers['mcp-name']) !== params.name) || (method === 'resources/read' && headerText(headers['mcp-name']) !== params.uri)) return fail(400, -32020, 'Header mismatch: Mcp-Name')
  }
  // 通知不需要回覆。
  if (id === undefined) return { status: 202 }

  const done = (result: { _meta?: object; [key: string]: unknown }, extra: object = {}): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result: {
    ...result, ...(modern && { ...extra, resultType: 'complete', _meta: { ...result._meta, [`${META}serverInfo`]: serverInfo } }) } } })
  // 對方沒有說做得到的，就和沒有這些功能時一模一樣。
  const able = modern ? params._meta?.[`${META}clientCapabilities`] : method === 'initialize' ? params.capabilities : undefined
  const drawn = modern || method === 'initialize' ? draws(able) : headers['mcp-session-id'] === SESSION, fills = modern && !!sealFor && canFill(able)
  const capabilities = capabilitiesOf(caller, drawn)

  const needs = ({ message, schema, state }: Form): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result: {
    resultType: 'input_required', inputRequests: { fill: { method: 'elicitation/create', params: { mode: 'form', message, requestedSchema: schema } } }, requestState: state, _meta: { [`${META}serverInfo`]: serverInfo } } } })
  const schemaOf = (tool: Pick<Tool, 'name' | 'apart'>, schema: object) => { const s = fills && ASKS.includes(tool.name) ? withAsk(schema) : schema; return caller.spans ? spanning(tool, s) : s }

  switch (method) {
    case 'initialize': {
      if (modern) break
      const wanted = params.protocolVersion
      return { ...done({ protocolVersion: LEGACY.find((v) => v === wanted) ?? LEGACY[0], capabilities, serverInfo, instructions: guideFor(caller.can) }), ...(drawn && { headers: { 'mcp-session-id': SESSION } }) }
    }
    case 'ping':
      if (modern) break
      return done({})
    case 'server/discover':
      if (!modern) break
      return done({ supportedVersions: [...MODERN, ...LEGACY], capabilities, instructions: guideFor(caller.can) }, cachedFor(caller, drawn || fills))
    case 'tools/list':
      return done({ tools: [...toolsFor(caller.can), ...(drawn ? [TIMELINE] : [])].map(({ run: _, accepts: __, apart: ___, needs, ...t }) => ({ ...t, ...((caller.spans || (fills && ASKS.includes(t.name))) && { inputSchema: schemaOf({ name: t.name, apart: ___ }, t.inputSchema) }), ...(drawn && DRAWN.includes(t.name) && { _meta: { ui: { resourceUri: PAGE.uri } } }), annotations: { readOnlyHint: !needs || READS.has(needs) || t.name === 'connect_guide' || t.name === 'use_skill', ...(needs && !READS.has(needs) && { destructiveHint: t.name === 'update_rows' }), openWorldHint: false } })) }, cachedFor(caller, drawn || fills))
    case 'prompts/list':
      if (!caller.can.skills) break
      // 剛教的、剛停用的，下次打開選單就要對。
      return done({ prompts: await promptsOf(caller) }, { ttlMs: 0, cacheScope: 'private' })
    case 'prompts/get': {
      if (!caller.can.skills) break
      try { return done(await promptOf(caller, params.name, params.arguments)) } catch (e) {
        const known = explain(e)
        return fail(modern ? known?.status ?? 500 : 200, known ? -32602 : -32603, known?.message ?? '伺服器發生錯誤，請稍後再試。')
      }
    }
    case 'resources/list':
      if (!drawn) break
      return done({ resources: [PAGE] }, { ttlMs: 3_600_000, cacheScope: 'public' })
    case 'resources/templates/list':
      if (!drawn) break
      return done({ resourceTemplates: [] }, { ttlMs: 3_600_000, cacheScope: 'public' })
    case 'resources/read':
      if (!drawn) break
      return params.uri === PAGE.uri ? done(page(), { ttlMs: 3_600_000, cacheScope: 'public' }) : fail(modern ? 400 : 200, modern ? -32602 : -32002, `Resource not found: ${String(params.uri)}`)
    case 'tools/call': {
      const tool = drawn && params.name === TIMELINE.name ? TIMELINE : TOOLS.find((t) => t.name === params.name)
      if (!tool) return fail(modern ? 400 : 200, -32602, `Unknown tool: ${String(params.name)}`, undefined, '沒有這個功能，請改用清單上的工具。')
      // 寫錯時說明原因，AI 會自己改正再試一次。
      const refuse = (message: string, status = 400) => {
        const detail = failure?.(status, message)
        return done({ content: [{ type: 'text', text: detail ? JSON.stringify(detail) : message }], ...(detail && { structuredContent: detail }), isError: true })
      }
      if (tool.needs && !caller.can[tool.needs]) return refuse(tool.needs === 'history' ? NO_HISTORY : tool.needs === 'tell' ? NOBODY : tool.needs === 'connect' ? NO_CONNECT : tool.needs === 'files' ? NO_FILES : tool.needs === 'skills' ? NO_SKILLS : tool.needs === 'sort' ? NOT_SORTER : caller.platform ? NOT_OPENED : NOT_ALLOWED, 403)
      const schema = schemaOf(tool, tool.accepts ?? tool.inputSchema)
      const args = withoutBlanks(params.arguments ?? {}, schema), wrong = check(schema, args)
      if (wrong) return refuse(`參數不正確：${wrong}`)
      try {
        const { database, ...rest } = args as { database?: string }, spans = caller.at && !LISTS.includes(tool.name) && !tool.apart
        const c = spans ? await caller.at!(rest, database) : caller, input = spans ? rest : args
        let result: object, filled: string[] = []
        if (fills && c.user !== undefined && ASKS.includes(tool.name)) {
          const asked = await asking(c, tool.name, input as never, args, sealFor!(c.user), { state: params.requestState, responses: params.inputResponses }, (i) => tool.run(c, i as never))
          if ('stop' in asked) return refuse(asked.stop)
          if ('ask' in asked) return needs(asked.ask)
          ;({ result, filled } = asked)
        } else result = await tool.run(c, input as never)
        // 圖片另外放，AI 才看得到圖，文字也不會夾著很長的編碼；畫面要的只給畫面。
        const { pictures, look, ...plain } = result as object & Shown & Seen, said = { ...plain, ...(filled.length && { filled, filledNote: '這幾項是本人剛在表單填的，不是你填的。' }), ...(tool === TIMELINE && database !== undefined && { database }) }
        // 畫面只是多的，準備不出來時照樣給文字與連結。
        const view = drawn && look ? await look().catch((e: unknown) => (explain(e) ?? console.error(e), null)) : null
        return done({ content: [{ type: 'text', text: JSON.stringify(said) }, ...(pictures ?? []).map((p) => ({ type: 'image', ...p }))], structuredContent: said, ...(view && { _meta: { 'tabloom/view': { ...view, ...(database !== undefined && { database }) } } }) })
      } catch (e) {
        const known = explain(e)
        return refuse(known?.message ?? '伺服器發生錯誤，請稍後再試。', known?.status ?? 500)
      }
    }
  }
  return fail(modern ? 404 : 200, -32601, `Method not found: ${method}`)
}
