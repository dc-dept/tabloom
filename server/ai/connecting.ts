// 給 AI 用的系統對接：說明怎麼接、準備申請。做事的是 integrations.ts，和網頁同一份。
// 這裡拿不到金鑰，也不能送出、核可或停用；送出由本人在網頁按，金鑰只在網頁交給本人。
import { ASK_KINDS, emptyAsk, keyAt, LINK_STATES, WAYS, WAY_HINT, type AskKind } from '../../shared/ai/integration.ts'
import { NO_TOKEN, readSample, writeSample } from '../../shared/ai/howto.ts'
import { KEY_DAYS, type ProgramTable, type Table } from '../../shared/types.ts'
import { closableFields } from '../access/limits.ts'
import { UserError } from '../errors.ts'
import type { Context } from '../editing.ts'
import type { Caller } from './data.ts'
import { integrating, type Who } from './integrations.ts'
import { canSend } from './programs.ts'

export interface GuideInput { way?: AskKind; table?: string }
export interface PrepareInput { way: AskKind; system: string; purpose: string; days?: number; tables?: { table: string; fields?: string[]; match?: string[] }[]; create?: boolean; remove?: boolean; edit?: boolean }

const way = { type: 'string', enum: ASK_KINDS, description: 'read 是對方來查，write 是對方把資料寫進來，account 是報表工具直接連資料庫' }
const name = { type: 'string', minLength: 1, maxLength: 200 }
export const guideInput = { type: 'object', additionalProperties: false, properties: { way, table: { ...name, description: '要接哪一張表，範例就照它的欄位寫；還不知道就不要寫' } } }
export const prepareInput = { type: 'object', additionalProperties: false, required: ['way', 'system', 'purpose'], properties: {
  way, system: { type: 'string', minLength: 1, maxLength: 100, description: '哪個系統，例如「每晚速度測試」' },
  purpose: { type: 'string', minLength: 1, maxLength: 500, description: '要用來做什麼，照對話的人說的寫；核可的人會看到' },
  days: { type: 'integer', enum: KEY_DAYS, description: '從拿到金鑰那天起可以用幾天，沒有說就不要寫，會用 90 天' },
  tables: { type: 'array', maxItems: 50, description: 'read 與 write 要選哪些表；account 不用寫', items: { type: 'object', additionalProperties: false, required: ['table'], properties: {
    table: { ...name, description: '照 list_tables 列出的寫' },
    fields: { type: 'array', maxItems: 500, items: name, description: '能看或能寫哪幾欄，只選用得到的。read 不寫就是全部；write 一定要寫' },
    match: { type: 'array', maxItems: 5, items: name, description: 'write 一定要寫：用哪幾欄認出同一筆，例如編號' } } } },
  create: { type: 'boolean', description: 'write 時能不能建立新表' }, remove: { type: 'boolean', description: 'write 時能不能刪除資料' }, edit: { type: 'boolean', description: 'account 時能不能修改；這種修改沒有紀錄' },
} }

export const connecting = (ctx: Context) => {
  const links = integrating(ctx), { home, databases, platform } = ctx
  /** 只在網頁上做的那幾步，給本人打開。 */
  const linkOf = (database: string, at: string) => `${home}#${encodeURIComponent(database)}?links=${encodeURIComponent(at)}`
  const sendable = (t: Table) => t.fields.filter((f) => canSend(f)).map((f) => f.name)

  const guide = async (w: Who, read: Caller['read'], { way: kind, table: name }: GuideInput) => {
    const table = name === undefined ? null : await read(({ cat }) => cat.table(name)), now = await links.list(w)
    const match = table?.rules.flatMap((r) => (r.kind === 'unique' && r.fields.every((f) => sendable(table).includes(f)) ? [r.fields] : []))[0] ?? (table ? sendable(table).slice(0, 1) : [])
    const sample = (k: AskKind) => (k === 'read' ? readSample('你的系統', NO_TOKEN, home)
      : k === 'write' ? writeSample({ name: '你的系統', create: !table, remove: false, tables: table ? [{ table: table.name, match, fields: sendable(table).filter((f) => !match.includes(f)) }] : [] }, NO_TOKEN, table ? [table] : [], home)
        : '核可後，本人在網頁一次拿到主機、連接埠、資料庫、帳號與密碼，貼到報表工具的 PostgreSQL 連線設定。')
    return {
      ways: ASK_KINDS.filter((k) => now.kinds.includes(k) && (!kind || k === kind)).map((k) => ({ way: k, name: WAYS[k], what: WAY_HINT[k], approval: k === 'account' || (k === 'read' && !now.measured) ? '要資料的管理者核可' : '用到重要的表才要那張表的負責人核可，其他的送出後馬上能用', example: sample(k) })),
      ...(platform && { limit: '從公司平台打開時，金鑰送不到 tabloom，所以現在只能申請資料庫帳號。' }),
      steps: ['和對話的人確認哪個系統、做什麼、哪幾張表與欄位，用 prepare_connection 準備', '本人打開 link 看過再送出', '需要核可的，由負責的人在網頁核可', '本人在網頁拿金鑰，直接放進對方的系統'],
      mine: now.links.filter((l) => l.mine && l.kind !== 'hook').map((l) => ({ system: l.system, way: l.kind, state: LINK_STATES[l.state], ...(l.expiresAt && l.state !== 'fresh' && { expiresAt: l.expiresAt }), ...(l.usedAt && { usedAt: l.usedAt }), link: linkOf(w.database, l.state === 'fresh' ? keyAt(l.kind, l.id) : 'list') })),
      waiting: now.requests.filter((r) => r.mine).map((r) => ({ system: r.system, way: r.kind, state: r.state === 'draft' ? '還沒送出' : r.state === 'refused' ? '沒有核可' : '等人核可', ...(r.reply && { reply: r.reply }), link: linkOf(w.database, r.state === 'waiting' ? 'list' : r.id) })),
      link: linkOf(w.database, 'list'), message: '金鑰與密碼只在網頁交給本人。不要請他貼到對話裡；他貼了就提醒他到 link 換一把。換、停用、延長也都在 link。',
    }
  }

  const prepare = async (w: Who, read: Caller['read'], input: PrepareInput) => {
    // 先用 AI 看得到的範圍檢查，才不會說出沒有開放給它的表與欄位。
    const tables = input.way === 'account' ? [] : await read(({ cat }) => (input.tables ?? []).map((t): ProgramTable => {
      const table = cat.table(t.table), named = [...(t.fields ?? []), ...(t.match ?? [])]
      for (const f of named) cat.field(table, f)
      if (input.way === 'read') return { table: table.name, match: [], fields: t.fields?.length ? t.fields : closableFields(table).map((f) => f.name) }
      if (!t.match?.length || !t.fields?.length) throw new UserError(`「${table.name}」要寫 match（用哪一欄認出同一筆）與 fields（能寫哪幾欄）。能寫的有：${sendable(table).join('、') || '沒有'}。`)
      return { table: table.name, match: t.match, fields: t.fields.filter((f) => !t.match!.includes(f)) }
    }))
    const ask = { ...emptyAsk(input.way), system: input.system, purpose: input.purpose, tables, ...(input.days && { days: input.days }), ...(input.way === 'write' && { create: !!input.create, remove: !!input.remove }), ...(input.way === 'account' && { access: input.edit ? 'edit' as const : 'view' as const }) }
    // 同一個系統再準備一次，就是改原本那一份。
    const before = (await links.list(w)).requests.find((r) => r.mine && r.byAi && r.state === 'draft' && !r.of && r.system === ask.system.trim())
    const { id } = await links.save(w, ask, { id: before?.id ?? null, draft: true, byAi: true })
    const made = (await links.list(w)).requests.find((r) => r.id === id), wait = made?.approvals.filter((a) => a.by === null && !a.who.includes(w.me.email)) ?? []
    return { state: 'draft', link: linkOf(w.database, id), approvers: [...new Set(wait.flatMap((a) => a.who))],
      message: `申請準備好了，還沒有送出。請本人打開 link 看過再按「送出」。${wait.length ? '送出後等負責的人核可，核可後本人在網頁拿金鑰。' : '不必等人，送出後馬上在網頁看到金鑰。'}金鑰不會出現在對話裡。` }
  }

  return (w: Who, read: Caller['read']) => ({
    guide: (input: GuideInput) => guide(w, read, input),
    prepare: async (input: PrepareInput) => { await databases.requireMember(w.database, w.me.id); return prepare(w, read, input) },
  })
}
