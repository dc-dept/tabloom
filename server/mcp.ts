import type { IncomingHttpHeaders } from 'node:http'
import { GUIDE, TOOLS, type Reader } from './data.ts'
import type { UserError } from './errors.ts'

// MCP（Model Context Protocol）：AI 助理連接工具的標準。只有查詢功能，每個請求各自獨立，不保留工作階段。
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

type Reply = { status: number; body?: object }
/** 檢查參數，不符合時回傳原因。 */
type Check = (schema: object, input: unknown) => string | null

const serverInfo = { name: 'tabloom', title: 'tabloom', version: '1' }
const capabilities = { tools: {} }
/** 清單只有在 tabloom 更新時才會變。 */
const cached = { ttlMs: 3_600_000, cacheScope: 'public' }

/** 不能直接放進標頭的名稱會用 base64 包起來。 */
function headerText(raw: string | string[] | undefined) {
  if (typeof raw !== 'string') return undefined
  const [, encoded] = /^=\?base64\?(.*)\?=$/.exec(raw) ?? []
  return encoded === undefined ? raw : Buffer.from(encoded, 'base64').toString()
}

export async function mcp(body: RpcBody, headers: IncomingHttpHeaders, reader: Reader, check: Check, explain: (e: unknown) => UserError | null): Promise<Reply> {
  const { id, method, params = {} } = body && typeof body === 'object' && !Array.isArray(body) ? body : {} as RpcBody
  const fail = (status: number, code: number, message: string, data?: object): Reply =>
    ({ status, body: { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data && { data }) } } })
  if (body?.jsonrpc !== '2.0' || typeof method !== 'string' || typeof params !== 'object' || params === null) return fail(400, -32600, 'Invalid Request')

  const header = headerText(headers['mcp-protocol-version'])
  const declared = params._meta?.[`${META}protocolVersion`]
  const modern = declared !== undefined || (header !== undefined && !LEGACY.includes(header))
  if (modern) {
    if (declared !== undefined && declared !== header) return fail(400, -32020, 'Header mismatch: MCP-Protocol-Version')
    if (!MODERN.includes(header!)) return fail(400, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: header })
    if (declared === undefined) return fail(400, -32020, 'Header mismatch: MCP-Protocol-Version')
    if (headerText(headers['mcp-method']) !== method) return fail(400, -32020, 'Header mismatch: Mcp-Method')
    if (method === 'tools/call' && headerText(headers['mcp-name']) !== params.name) return fail(400, -32020, 'Header mismatch: Mcp-Name')
  }
  // 通知不需要回覆。
  if (id === undefined) return { status: 202 }

  const done = (result: object, extra: object = {}): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result: {
    ...result, ...(modern && { ...extra, resultType: 'complete', _meta: { [`${META}serverInfo`]: serverInfo } }) } } })

  switch (method) {
    case 'initialize': {
      if (modern) break
      const wanted = params.protocolVersion
      return done({ protocolVersion: LEGACY.find((v) => v === wanted) ?? LEGACY[0], capabilities, serverInfo, instructions: GUIDE })
    }
    case 'ping':
      if (modern) break
      return done({})
    case 'server/discover':
      if (!modern) break
      return done({ supportedVersions: [...MODERN, ...LEGACY], capabilities, instructions: GUIDE }, cached)
    case 'tools/list':
      return done({ tools: TOOLS.map(({ run: _, accepts: __, ...t }) => ({ ...t, annotations: { readOnlyHint: true, openWorldHint: false } })) }, cached)
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params.name)
      if (!tool) return fail(modern ? 400 : 200, -32602, `Unknown tool: ${String(params.name)}`)
      const args = params.arguments ?? {}
      // 寫錯時說明原因，AI 會自己改正再試一次。
      const refuse = (message: string) => done({ content: [{ type: 'text', text: message }], isError: true })
      const wrong = check(tool.accepts ?? tool.inputSchema, args)
      if (wrong) return refuse(`參數不正確：${wrong}`)
      try {
        const result = await tool.run(reader, args as never)
        return done({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result })
      } catch (e) {
        return refuse(explain(e)?.message ?? '伺服器發生錯誤，請稍後再試。')
      }
    }
  }
  return fail(modern ? 404 : 200, -32601, `Method not found: ${method}`)
}
