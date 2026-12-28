/** 建立壓力測試的表格與同事：LOAD_URL=… LOAD_INVITE=管理員的邀請碼 LOAD_DATABASE=postgres://… node load/setup.ts */
import { Browser, BASE, canEdit, DEPARTMENTS, deviceRow, email, FIELDS, isLimited, PASSWORD, PEOPLE, random, ROWS, STAFF, staffName, STATES } from './world.ts'

const admin = new Browser()
if (process.env.LOAD_INVITE) await admin.send('POST', '/invite/accept', { token: process.env.LOAD_INVITE, password: PASSWORD })
else await admin.login('admin@example.com')

const target = new URL(process.env.LOAD_DATABASE!)
const { id: db } = await admin.send('POST', '/databases', {
  name: '設備管理', host: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1), schema: 'public', ssl: 'disable', username: target.username, password: target.password,
})
const at = (path: string) => `/databases/${db}${path}`
const table = (name: string) => at(`/tables/${encodeURIComponent(name)}`)
const step = async (name: string, run: () => Promise<unknown>) => { const t = performance.now(); await run(); console.log(`${name}：${((performance.now() - t) / 1000).toFixed(1)} 秒`) }
const load = { check: false, timeZone: 'Asia/Taipei', acceptLoss: 0 }
/** 分批匯入，就像使用者把大檔案分成幾份。 */
const fill = async (name: string, fields: string[], rows: string[][]) => {
  for (let i = 0; i < rows.length; i += 25_000) await admin.send('POST', `${table(name)}/import`, { ...load, fields, rows: rows.slice(i, i + 25_000) })
}

await step('部門與人員', async () => {
  await admin.send('POST', at('/import'), { ...load, name: '部門', fields: ['名稱', '分機'], kinds: ['text', 'text'], rows: DEPARTMENTS.map((d, i) => [d, String(2000 + i)]) })
  await admin.send('POST', at('/import'), { ...load, name: '人員', fields: ['姓名', '分機', '信箱'], kinds: ['text', 'text', 'text'], rows: Array.from({ length: STAFF }, (_, i) => [staffName(i), String(3000 + i), `staff${i}@example.com`]) })
})
await step(`設備 ${ROWS} 筆`, async () => {
  const kinds: Record<string, object> = {
    類別: { kind: 'select' }, 狀態: { kind: 'select', options: STATES }, 地點: { kind: 'select' }, 部門: { kind: 'link', linkTable: '部門' }, 保管人: { kind: 'link', linkTable: '人員' },
    數量: { kind: 'number' }, 單價: { kind: 'number' }, 購入日期: { kind: 'date' }, 下次校正: { kind: 'date' }, 盤點過: { kind: 'checkbox' }, 備註: { kind: 'longtext' },
  }
  const rows = Array.from({ length: ROWS }, (_, i) => deviceRow(i))
  const fields = FIELDS.map((name, c) => ({ name, kind: 'text', ...kinds[name], ...(['類別', '地點'].includes(name) && { options: [...new Set(rows.map((r) => r[c]!))] }) }))
  await admin.send('POST', at('/tables'), { name: '設備', fields })
  await fill('設備', FIELDS, rows)
})
await step('借用紀錄', async () => {
  await admin.send('POST', at('/tables'), { name: '借用', fields: [{ name: '單號', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備' }, { name: '借用人', kind: 'link', linkTable: '人員' }, { name: '借出', kind: 'date' }, { name: '歸還', kind: 'date' }] })
  const r = random(42)
  await fill('借用', ['單號', '設備', '借用人', '借出', '歸還'], Array.from({ length: ROWS / 2 }, (_, i) => {
    const day = `2026-${String(1 + r(12)).padStart(2, '0')}-${String(1 + r(28)).padStart(2, '0')}`
    return [`L${i}`, deviceRow(r(ROWS))[1]!, staffName(r(STAFF)), day, r(5) ? day : '']
  }))
})
await step('帶出、統計與自動計算', async () => {
  await admin.send('PUT', `${table('設備')}/fields/${encodeURIComponent('保管人')}/lookups`, { fields: ['分機'] })
  await admin.send('PUT', `${table('設備')}/rollups`, { name: '借用次數', rollup: { table: '借用', link: '設備' } })
  await admin.send('PUT', `${table('設備')}/formulas`, { name: '小計', formula: { first: '數量', steps: [{ op: '*', field: '單價' }] } })
})
await step('檢視與提醒', async () => {
  const view = (kind: string, name: string, config: object) => admin.send('POST', `${table('設備')}/views`, { kind, name, config: { match: 'all', filters: [], sorts: [], hidden: [], ...config } })
  await view('grid', '快到期的校正', { filters: [{ field: '下次校正', op: 'within', value: '30' }], sorts: [{ field: '下次校正', desc: false }], remind: true })
  await view('grid', '維修中', { filters: [{ field: '狀態', op: 'is', value: '維修中' }] })
  await view('kanban', '依狀態', { by: '狀態' })
})
await step(`${PEOPLE} 位同事`, async () => {
  for (let i = 0; i < PEOPLE; i++) {
    const { token } = await admin.send('POST', at('/members'), { email: email(i), access: canEdit(i) ? 'edit' : 'view' })
    await new Browser().send('POST', '/invite/accept', { token, password: PASSWORD })
  }
  const { members } = await admin.send(`GET`, at('/members'))
  for (let i = 0; i < PEOPLE; i++) {
    if (!isLimited(i)) continue
    const { userId } = members.find((m: { email: string }) => m.email === email(i))
    await admin.send('PUT', at(`/members/${userId}/limits/${encodeURIComponent('設備')}`), { match: 'all', filters: [{ field: '部門', op: 'contains', value: DEPARTMENTS[i % DEPARTMENTS.length] }] })
  }
})
console.log(`完成：${BASE}`)
