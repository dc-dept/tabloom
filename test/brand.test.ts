import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { PLAIN } from '../shared/theme.ts'

const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
let tabloom: Awaited<ReturnType<typeof createApp>>
let admin: string, colleague: string

const send = async (method: 'GET' | 'PUT', url: string, payload?: object, cookie = '') => {
  const res = await tabloom.app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  admin = await signUp(await tabloom.auth.invite('owner@example.com', true))
  colleague = await signUp(await tabloom.auth.invite('colleague@example.com', false))
})
afterAll(async () => { await tabloom.app.close(); await pool.end() })

test('顯示方式跟著自己的帳號，不影響別人；沒有這個選項的不收', async () => {
  const mine = { mode: 'dark', size: 130, density: 'compact', theme: 'plum', festive: false }
  expect((await send('GET', '/me', undefined, admin)).body.me.display).toEqual(PLAIN)
  expect((await send('PUT', '/me/display', mine, admin)).status).toBe(200)
  expect((await send('GET', '/me', undefined, admin)).body.me.display).toEqual(mine)
  expect((await send('GET', '/me', undefined, colleague)).body.me.display).toEqual(PLAIN)
  for (const wrong of [{ mode: 'blink' }, { size: 500 }, { density: 'none' }, { theme: '#ff0000' }, { theme: 'toString' }, { festive: 'yes' }]) {
    expect((await send('PUT', '/me/display', { ...mine, ...wrong }, admin)).status, JSON.stringify(wrong)).toBe(400)
  }
  expect((await send('GET', '/me', undefined, admin)).body.me.display).toEqual(mine)
})

test('看過新手導覽記在自己的帳號，和顯示方式互不影響', async () => {
  const me = async (who: string) => (await send('GET', '/me', undefined, who)).body.me
  const before = await me(admin)
  expect(before.toured).toBeUndefined()
  const tell = async (chapter: string | null) => (await send('PUT', '/me/toured', { chapter }, admin)).status
  // 跳過也算看過；走完的章節各記一次。
  expect(await tell(null)).toBe(200)
  expect(await me(admin)).toEqual({ ...before, toured: [] })
  for (const chapter of ['look', 'find', 'look', null]) expect(await tell(chapter)).toBe(200)
  expect(await tell('nothing')).toBe(400)
  const toured = expect.toSatisfy((list: string[]) => [...list].sort().join() === 'find,look')
  expect(await me(admin)).toEqual({ ...before, toured })
  const next = { ...PLAIN, theme: null, size: 115 }
  expect((await send('PUT', '/me/display', next, admin)).status).toBe(200)
  expect(await me(admin)).toEqual({ ...before, toured, display: next })
  expect((await me(colleague)).toured).toBeUndefined()
})

test('公司風格只有管理員能改，登入前也看得到；不是色碼或圖片的不收', async () => {
  const brand = { name: '山海精機', color: '#1d4ed8', logo: 'data:image/png;base64,iVBORw0KGgo=' }
  expect((await send('PUT', '/brand', brand, colleague)).status).toBe(403)
  expect((await send('PUT', '/brand', brand)).status).toBe(401)
  expect((await send('PUT', '/brand', brand, admin)).status).toBe(200)
  expect((await send('GET', '/me')).body).toMatchObject({ me: null, brand })
  for (const wrong of [{ color: 'red' }, { color: '#fff;}' }, { logo: 'https://example.com/a.png' }, { logo: 'data:text/html;base64,PGI+' }, { logo: `data:image/png;base64,${'A'.repeat(200_000)}` }, { name: '長'.repeat(31) }]) {
    expect((await send('PUT', '/brand', { ...brand, ...wrong }, admin)).status, JSON.stringify(wrong).slice(0, 60)).toBe(400)
  }
  expect((await send('PUT', '/brand', { name: '', color: null, logo: null }, admin)).status).toBe(200)
  expect((await send('GET', '/me')).body.brand).toEqual({ name: '', color: null, logo: null })
})
