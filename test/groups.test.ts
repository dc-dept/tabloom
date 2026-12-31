import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { matchGroups, planCodes, readCodes } from '../shared/account/groups.ts'
import type { PeopleGroups, PeopleGroup } from '../shared/types.ts'

test('貼上的代號與名稱：有沒有標題、哪一欄在前、怎麼分隔都看得懂；看不懂的列說出來', () => {
  const both = [{ code: 'A3100', name: '業務一部' }, { code: 'A3200', name: '業務二部' }]
  for (const text of ['代號\t名稱\nA3100\t業務一部\nA3200\t業務二部', '業務一部\tA3100\n業務二部\tA3200', '部門名稱,人數,部門代號\n業務一部,24,A3100\n業務二部,21,A3200', 'A3100 業務一部\nA3200　業務二部', 'Ａ３１００，業務一部\nA3200、業務二部']) expect(readCodes(text).rows, text).toEqual(both)
  expect(readCodes('A3100 Sales North').rows).toEqual([{ code: 'A3100', name: 'Sales North' }])
  expect(readCodes('A1\t甲\na1\t乙\n只有名稱\t\nB2\t')).toEqual({ rows: [{ code: 'a1', name: '乙' }], skipped: ['只有名稱\t', 'B2\t'] })
  const plan = planCodes([{ code: 'A3100', name: '業務一部' }, { code: 'b1', name: '舊名' }, { code: null, name: '採購部' }], [both[0]!, { code: 'B1', name: '新名' }, { code: 'C1', name: '採購部' }, both[1]!])
  expect(plan).toEqual({ same: 1, renamed: [{ code: 'B1', name: '新名', from: '舊名' }], coded: [{ code: 'C1', name: '採購部', from: null }], fresh: [both[1]] })
})

test('打代號或名稱找整組：完全一樣的最前面', () => {
  const g = [{ code: 'A3110', name: '業務一部北區' }, { code: 'A3100', name: '業務一部' }, { code: null, name: '專案小組' }]
  const names = (q: string) => { const m = matchGroups(g, q); return [m.exact.map((x) => x.name), m.near.map((x) => x.name)] }
  expect(names('a31')).toEqual([[], ['業務一部', '業務一部北區']])
  expect(names('a3100')).toEqual([['業務一部'], []])
  expect(names('業務一部')).toEqual([['業務一部'], ['業務一部北區']])
  expect(names('小組')).toEqual([[], ['專案小組']])
  expect(names(' ')).toEqual([[], []])
})

const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
let app: Awaited<ReturnType<typeof createApp>>, admin = '', member = ''
const call = async <T>(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object, cookie = admin) => {
  const r = await app.app.inject({ method, url: `/api/${path}`, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: r.statusCode, body: r.json() as T & { error?: string } }
}
const list = async () => (await call<PeopleGroups>('GET', 'groups')).body.groups.map((g: PeopleGroup) => [g.code, g.name, g.size])

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await pool.query('drop schema if exists tabloom cascade')
  app = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const sign = async (name: string, boss: boolean) => `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite(`${name}@example.com`, boss), 'correct horse battery')).token}`
  admin = await sign('boss', true); member = await sign('visitor', false)
})
afterAll(async () => { await app.app.close(); await pool.end() })

test('貼上代號：建立、改名、補代號；沒提到的不動；撞名時整份都不存', async () => {
  await call('POST', 'groups', { name: '採購部' }); await call('POST', 'groups', { name: '不相干' })
  expect((await call('POST', 'groups/codes', { rows: [{ code: 'A1', name: '業務部' }, { code: 'B1', name: '採購部' }] })).status).toBe(200)
  expect(await list()).toEqual([['A1', '業務部', 0], ['B1', '採購部', 0], [null, '不相干', 0]])
  await call('POST', 'groups/codes', { rows: [{ code: 'a1', name: '業務處' }] })
  expect((await list())[0]).toEqual(['A1', '業務處', 0])
  expect((await call('POST', 'groups/codes', { rows: [{ code: 'C1', name: '新的' }, { code: 'A1', name: '採購部' }] })).status).toBe(409)
  expect(await list()).toHaveLength(3)
  expect((await call('POST', 'groups', { name: '重複', code: 'b1' })).body.error).toContain('代號')
  expect((await call('POST', 'groups', { name: '怪的', code: '有 空白' })).status).toBe(400)
  expect((await call('POST', 'groups/codes', { rows: [{ code: 'X', name: 'x' }] }, member)).status).toBe(403)
})

test('改名時沒給代號就不變，給空白就拿掉', async () => {
  const { body } = await call<PeopleGroups>('GET', 'groups'), id = body.groups.find((g) => g.code === 'B1')!.id
  await call('PATCH', `groups/${id}`, { name: '採購處' })
  expect((await list())[1]).toEqual(['B1', '採購處', 0])
  await call('PATCH', `groups/${id}`, { name: '採購處', code: '' })
  expect((await list()).find((g) => g[1] === '採購處')![0]).toBeNull()
})

test('部門調整的名單可以寫代號；分享前只看得到幾位，不能分享的人看不到', async () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ email: `p${i}@example.com`, groups: [i % 2 ? 'a1' : '業務處'], gone: false }))
  const { body: plan } = await call<{ seen: string; unknown: unknown[] }>('POST', 'org/roster/preview', { rows, create: [] })
  expect(plan.unknown).toEqual([])
  expect((await call('POST', 'org/roster', { rows, create: [], seen: plan.seen, sure: true })).status).toBe(200)
  expect((await list())[0]).toEqual(['A1', '業務處', 9])
  const id = (await call<PeopleGroups>('GET', 'groups')).body.groups[0]!.id
  expect((await call<string[]>('GET', `groups/${id}/peek`)).body).toHaveLength(6)
  expect((await call('GET', `groups/${id}/peek`, undefined, member)).status).toBe(403)
})
