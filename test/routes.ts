// 每個網址誰能用。新增網址時，leaks.test.ts 與 reach.test.ts 會照這裡檢查有沒有試過越權。
import { serverCode } from './serverCode.ts'

export const routes = () => [...serverCode().matchAll(/\bapp\.(get|post|put|patch|delete)\b(?:(?!\bapp\.)[\s\S])*?\(\s*'(\/[^']+)'/g)].map((m) => `${m[1]!.toUpperCase()} ${m[2]}`)

/** 和某個資料庫有關、但 leaks.test.ts 不試的，在 reach.test.ts 試。 */
export const SEPARATE = ['GET /api/databases/:db/requests/mine', 'POST /api/databases/:db/requests', 'DELETE /api/databases/:db/requests/mine', 'DELETE /api/databases/:db', 'DELETE /api/databases/:db/views/:id']

/** 和資料庫無關的 API：誰能用。admin 是只有系統管理員，me 是登入的人，open 是還沒登入也能用，key 是只認金鑰，登入了也不能用（內容見 data.test.ts）。 */
export const OTHERS: Record<string, ['admin' | 'me' | 'open' | 'key', object?]> = {
  'GET /api/version': ['open'],
  'GET /api/v1/access': ['key'], 'POST /api/v1/access/report': ['key', { day: '2027-01-01', tables: [], outside: [] }], 'GET /api/v1/connect': ['key'], 'POST /api/v1/connect': ['key', { way: 'account', system: 'x', purpose: 'x' }],
  'GET /api/me': ['open'], 'PUT /api/me/display': ['me', { mode: 'dark', size: 100, density: 'normal', theme: null }], 'PUT /api/me/toured': ['me', { chapter: null }], 'GET /api/me/ai': ['me'], 'PUT /api/me/ai': ['me', { on: false }], 'PUT /api/brand': ['admin', { name: '', color: null, logo: null }], 'POST /api/login': ['open'], 'GET /api/auth/oidc/login': ['open'],
  'GET /api/playground': ['admin'], 'POST /api/playground/reset': ['admin', { tables: [] }],
  'GET /api/restored': ['me'], 'POST /api/restored': ['me', { give: [], leave: [] }],
  'GET /api/backup': ['admin'], 'PUT /api/backup': ['admin'],
  'GET /health': ['open'], 'GET /assistant.json': ['open'], 'POST /api/auth/launch': ['open'], 'POST /api/invite/check': ['open'], 'POST /api/invite/accept': ['open'],
  'GET /api/users': ['admin'], 'POST /api/users/invite': ['admin', { email: 'owner@example.com', admin: true }], 'GET /api/users/:id/duties': ['admin'], 'PATCH /api/users/:id': ['admin', { active: false, admin: true }],
  'GET /api/groups': ['me'], 'POST /api/groups': ['admin', { name: 'x' }], 'PATCH /api/groups/:id': ['admin', { name: 'x' }], 'DELETE /api/groups/:id': ['admin'],
  'POST /api/groups/codes': ['admin', { rows: [{ code: 'X1', name: 'x' }] }], 'GET /api/groups/:id/peek': ['admin'],
  'GET /api/groups/:id/people': ['admin'], 'POST /api/groups/:id/people': ['admin', { emails: ['stranger@example.com'] }], 'DELETE /api/groups/:id/people/:user': ['admin'],
  'GET /api/grade-policy': ['admin'], 'PUT /api/grade-policy': ['admin', { topics: [], words: [] }],
  'GET /api/org': ['admin'], 'POST /api/org/accept': ['admin', { claim: 'x', change: 'gain' }], 'POST /api/org/follow': ['admin', { group: '1', claim: 'x' }], 'GET /api/org/events': ['admin'],
  'POST /api/org/roster/preview': ['admin', { rows: [{ email: 'stranger@example.com', groups: ['x'], gone: false }], create: ['x'] }], 'POST /api/org/roster': ['admin', { rows: [{ email: 'stranger@example.com', groups: ['x'], gone: false }], create: ['x'], seen: 'x', sure: true }],
  'POST /api/org/regroup/start': ['admin', { from: ['1'] }], 'POST /api/org/regroup/preview': ['admin', { from: ['1'], to: [{ name: 'x', claim: null, people: null }], shares: [] }], 'POST /api/org/regroup': ['admin', { from: ['1'], to: [{ name: 'x', claim: null, people: null }], shares: [], seen: 'x' }],
  'GET /api/access/todo': ['me'], 'GET /api/access/whom': ['me'],
  'GET /api/v1/openapi.json': ['open'], 'GET /api/v1/tables': ['key'], 'POST /api/v1/tables/:table/query': ['key', {}], 'POST /api/v1/tables': ['key', { name: 'x', fields: [{ name: 'x', kind: 'text' }] }],
  'POST /api/v1/tables/:table/rows': ['key', { rows: [{ values: [{ field: 'x', value: 'x' }] }] }], 'PATCH /api/v1/tables/:table/rows': ['key', { rows: [{ id: '1', values: [{ field: 'x', value: 'x' }] }] }], 'GET /api/v1/tables/:table/rows/:id': ['key'],
  'POST /api/v1/tables/:table/changes': ['key', { from: '2026-01-01T00:00:00Z' }],
  'GET /api/v1/doubts': ['key'], 'POST /api/v1/tables/:table/suggestions': ['key', { suggestions: [{ item: 'x', do: 'ask', basis: 'x' }] }],
  'POST /api/v1/tables/:table/fields': ['key', { changes: [{ do: 'add', field: 'x', kind: 'text' }] }], 'POST /api/v1/tables/:table/restore': ['key', {}], 'POST /api/v1/tables/:table/remove': ['key', { ids: ['1'] }], 'POST /api/v1/share': ['key', { people: ['x@example.com'], access: 'view' }],
  'POST /api/v1/answers/check': ['key', { answer: 'x' }], 'POST /api/v1/tell': ['key', { about: 'missing', note: 'x' }],
  'POST /api/v1/skills/use': ['key', { skill: 'x' }], 'POST /api/v1/skills': ['key', { name: 'xx', when: 'x', steps: 'x' }],
  'GET /api/v1/measures': ['key'], 'POST /api/v1/measures/work': ['key', { name: 'x' }], 'POST /api/v1/measures/suggest': ['key', { do: 'wrong', name: 'x' }],
  'PUT /api/v1/tables/:table/rows': ['key', { rows: [{ x: 1 }] }], 'DELETE /api/v1/tables/:table/rows': ['key', { keys: ['x'] }], 'PUT /api/v1/tables/:table/stage': ['key', { draft: false }],
  'POST /api/v1/files/find': ['key', {}], 'POST /api/v1/files/open': ['key', { file: '1' }],
  'POST /mcp': ['key', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
  'GET /api/registry': ['admin'], 'POST /api/registry/check': ['admin'], 'POST /api/registry/drill': ['admin', { note: 'x' }], 'GET /api/questions': ['me'],
  'PUT /api/registry/policy': ['admin', { idle: 180, readonly: 30, archived: 90, table: 180, notice: 30, drill: 180 }],
  'GET /api/sprout': ['me'], 'GET /api/sprout/months': ['me'], 'POST /api/sprout/furniture': ['me', { item: 'x' }], 'PUT /api/sprout/room': ['me', {}], 'GET /api/sprout/thanks': ['me'], 'POST /api/sprout/thanks': ['me', { to: '1', why: 'found' }], 'POST /api/sprout/skins': ['me', { skin: 'x' }], 'PUT /api/sprout/worn': ['me', {}], 'PUT /api/sprout/off': ['me', { off: true }],
  'POST /api/usage': ['me', { items: [] }], 'GET /api/usage': ['admin'], 'GET /api/host': ['admin'], 'POST /api/feedback': ['me', { text: 'x', screen: 'x', named: false }], 'GET /api/feedback': ['me'], 'GET /api/feedback/pool': ['me'], 'POST /api/feedback/seen': ['me'], 'GET /api/feedback/:id/shots/:n': ['me'],
  'GET /api/feedback/inbox': ['admin'], 'POST /api/feedback/answer': ['admin', { ids: ['1'], state: 'done', reply: '' }], 'POST /api/feedback/sort': ['admin', { ids: ['1'], kind: 'polish' }], 'GET /api/feedback/ideas': ['me'], 'POST /api/feedback/ideas/:id/want': ['me', { on: true }], 'POST /api/feedback/ideas/:id/shown': ['admin', { on: true }], 'POST /api/feedback/:id/open': ['me', { on: true }], 'POST /api/feedback/:id/solved': ['me', { solved: true, more: '' }], 'POST /api/feedback/sorter': ['admin', { on: true }], 'POST /api/feedback/todos/:id/title': ['admin', { title: 'x' }], 'POST /api/feedback/apart': ['admin', { ids: ['1'] }], 'POST /api/feedback/keys': ['admin', { name: 'x' }], 'DELETE /api/feedback/keys/:id': ['admin'],
  'POST /api/v1/feedback': ['key', { text: 'x' }], 'GET /api/v1/feedback/:id': ['key'],
  'GET /api/orders/mine': ['me'], 'POST /api/orders': ['me', { dept: 'x', name: 'x', purpose: 'x', secrecy: null }], 'DELETE /api/orders/:id': ['me'],
  // 找同事：系統管理員，或管理某個資料庫的人（這裡試的人都沒有管理）；names 只答和自己同一個資料庫的，在 people.test.ts。
  'POST /api/people/search': ['admin', { q: 'x' }], 'POST /api/people/find': ['admin', { items: ['x'] }], 'POST /api/people/names': ['me', { emails: ['stranger@example.com'] }],
  'GET /api/people/book': ['admin'], 'POST /api/people/book': ['admin', { people: [] }], 'DELETE /api/people/book': ['admin'],
  'GET /api/orders': ['admin'], 'POST /api/orders/:id/approve': ['admin', {}], 'POST /api/orders/:id/refuse': ['admin', { reply: '' }],
}
