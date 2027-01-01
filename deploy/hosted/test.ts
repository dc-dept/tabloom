import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// 照應用程式平台的條件啟動 tabloom 與 PostgreSQL 兩個映像檔，走過登入、分享、重新啟動、備份與還原。
// 用法：node deploy/hosted/test.ts tabloom tabloom-db。只建立名稱開頭是 tabloom-hosted-test 的容器，做完會刪掉。
const [web = 'tabloom', dbImage = 'tabloom-db'] = process.argv.slice(2)
const NAME = 'tabloom-hosted-test', DB = `${NAME}-db`, WEB = `${NAME}-web`, OUTSIDE = `${NAME}-outside`, DISK = `${NAME}-disk`
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const quietly = (...args: string[]) => { try { docker(...args) } catch { /* 本來就沒有 */ } }
const clean = () => { for (const c of [WEB, DB, OUTSIDE]) quietly('rm', '-f', c); quietly('volume', 'rm', DISK); quietly('network', 'rm', NAME) }
/** 紀錄分成兩種輸出，兩種都要。 */
const logs = (name: string) => execFileSync('sh', ['-c', `docker logs --tail 60 ${name} 2>&1`], { encoding: 'utf8' })
const step = (text: string) => console.log(`— ${text}`)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

// 假的平台：發票、兌票、查票。
const tickets = new Map<string, object>()
const portal = createServer(async (req, res) => {
  let text = ''
  for await (const chunk of req) text += chunk
  const json = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  if (req.url === '/redeem') { const { ticket } = JSON.parse(text) as { ticket: string }; const p = tickets.get(ticket); tickets.delete(ticket); return json(p ? 200 : 410, p ?? {}) }
  if (req.url!.endsWith('/introspect')) { const who = new URLSearchParams(text).get('token')!; return json(200, { active: true, preferred_username: who, sub: `id-${who}` }) }
  json(200, { access_token: 'service', expires_in: 300 })
})

let base = ''
const sessions = new Map<string, string>()
async function call<T = Record<string, never>>(who: string, method: string, path: string, body?: object | Buffer, want = 200): Promise<T> {
  const raw = Buffer.isBuffer(body)
  const res = await fetch(base + encodeURI(path), { method, headers: { ...(sessions.has(who) && { 'x-tabloom-session': sessions.get(who)! }), ...(body && { 'content-type': raw ? 'application/gzip' : 'application/json' }) }, ...(body && { body: raw ? new Uint8Array(body) : JSON.stringify(body) }) })
  const buffer = Buffer.from(await res.arrayBuffer())
  if (res.status !== want) throw new Error(`${who} ${method} ${path}：${res.status} ${buffer.toString().slice(0, 500)}`)
  return (res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(buffer.toString()) : buffer) as T
}
async function enter(who: string) {
  const ticket = randomUUID()
  tickets.set(ticket, { username: who, ad: { email: `${who}@example.com` }, access_token: who, roles: who === 'amy' ? ['owner'] : [] })
  sessions.delete(who)
  sessions.set(who, (await call<{ token: string }>(who, 'POST', '/api/auth/launch', { ticket })).token)
}
async function healthy() {
  const start = Date.now()
  // 平台最多等 90 秒。
  while (Date.now() - start < 90_000) {
    if (await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) return
    await pause(500)
  }
  throw new Error(`沒有啟動：${logs(WEB)}\n${logs(DB)}`)
}
const psql = (container: string, db: string, sql: string) => docker('exec', container, 'psql', '-U', 'postgres', '-d', db, '-XAtc', sql)

const work = mkdtempSync(join(tmpdir(), 'tabloom-hosted-'))
const password = `${randomBytes(12).toString('hex')}'@:/ $`
const limits = ['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--network', NAME]
const secret = randomBytes(32).toString('hex')
let origin = ''
const startDb = (disk = DISK) => docker('run', '-d', '--name', DB, ...limits, '--network-alias', 'db', '--shm-size', '1m', '--memory', '1g', '-v', `${disk}:/var/lib/postgresql`, '-e', `PGPASSWORD=${password}`, dbImage)
const startWeb = (env: Record<string, string> = {}) => {
  docker('run', '-d', '--name', WEB, ...limits, '--read-only', '--memory', '1g', '--add-host', 'host.docker.internal:host-gateway', '-p', '127.0.0.1::8080',
    ...Object.entries({
      PORT: '8080', HOST: '0.0.0.0', TABLOOM_URL: 'https://portal.example.com/open/tabloom/', TABLOOM_SECRET: secret, PGPASSWORD: password,
      DATABASE_URL: 'postgres://tabloom@db:5432/tabloom?sslmode=disable', DATA_URL: 'postgres://tabloom_admin@db:5432/data?sslmode=disable', DATABASE_HOSTS: 'db', TRIAL: 'true', BACKUP: 'true',
      PLATFORM: JSON.stringify({ launch: 'ticket', userToken: 'x-person', requestId: 'x-trace', errorPrefix: 'apps.tabloom.', errorSource: 'apps', authority: 'SSO', clientId: 'APP_ID', clientSecret: 'APP_KEY', redeem: 'REDEEM' }),
      SSO: `${origin}/sso`, APP_ID: 'app', APP_KEY: 'key', REDEEM: `${origin}/redeem`, ...env,
    }).flatMap(([k, v]) => ['-e', `${k}=${v}`]), web)
  base = `http://${docker('port', WEB, '8080')}`
}

clean()
try {
  await new Promise<void>((done) => portal.listen(0, '0.0.0.0', done))
  origin = `http://host.docker.internal:${(portal.address() as AddressInfo).port}`
  docker('network', 'create', NAME); docker('volume', 'create', DISK)

  step('兩個容器同時啟動')
  startDb(); startWeb()
  await healthy()

  step('負責人第一次打開就有示範資料')
  await enter('amy')
  const [{ id }] = await call<[{ id: string }]>('amy', 'GET', '/api/databases')
  const db = `/api/databases/${id}`, customers = `${db}/tables/客戶`
  type Rows = { rows: { id: string; values: Record<string, unknown> }[] }
  const list = (who: string, want = 200) => call<Rows>(who, 'POST', `${customers}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }, want)
  const all = await list('amy')
  assert.ok(all.rows.length > 1)
  const industry = all.rows[0]!.values['行業']

  step('同事只看得到選好的列與欄，直接連資料庫也一樣')
  await call('amy', 'POST', `${db}/members`, { email: 'ben@example.com', access: 'edit' })
  await enter('ben')
  const { members } = await call<{ members: { email: string; userId: string }[] }>('amy', 'GET', `${db}/members`)
  const ben = members.find((m) => m.email === 'ben@example.com')!.userId
  await call('amy', 'PUT', `${db}/members/${ben}/limits/客戶`, { match: 'all', filters: [{ field: '行業', op: 'is', value: industry }], columns: { 預估用量: 'hide' } })
  await call('amy', 'PUT', `${db}/members/${ben}/limits/工作單`, { match: 'all', filters: [], hidden: true })
  const check = async (server = DB, settings = 'tabloom', data = 'data') => {
    const { rows } = await list('ben')
    assert.ok(rows.length && rows.length < all.rows.length)
    assert.ok(rows.every((r) => r.values['行業'] === industry && !('預估用量' in r.values)))
    assert.equal(JSON.stringify(await call('ben', 'GET', `${db}/tables`)).includes('工作單'), false)
    const role = psql(server, settings, `select username from tabloom.members m join tabloom.users u on u.id = m.user_id where email = 'ben@example.com'`)
    const as = (sql: string) => psql(server, data, `set role "${role}"; ${sql}`)
    assert.equal(Number(as('select count(*) from "客戶"').split('\n').at(-1)), rows.length)
    assert.throws(() => as('select "預估用量" from "客戶"'), /permission denied/)
    assert.throws(() => as('select * from "工作單"'), /permission denied/)
  }
  await check()

  step('只有負責人能備份與還原；tabloom 的帳號不能在資料庫的主機執行程式')
  await call('ben', 'GET', '/api/backup', undefined, 403)
  await call('ben', 'PUT', '/api/backup', Buffer.from('x'), 403)
  assert.equal(psql(DB, 'postgres', `select count(*) from pg_roles where rolname like 'tabloom%' and (rolsuper or rolreplication or rolbypassrls or pg_has_role(oid, 'pg_execute_server_program', 'member'))`), '0')

  step('重新啟動與換成新的容器後，資料還在')
  const change = (who: string, name: string) => call(who, 'POST', `${customers}/rows`, { values: { 客戶: name, 行業: industry } })
  const has = async (name: string) => JSON.stringify((await list('amy')).rows).includes(name)
  await change('ben', '重新啟動前')
  const stopped = Date.now()
  docker('stop', '-t', '10', WEB, DB)
  assert.ok(Date.now() - stopped < 15_000)
  assert.match(logs(DB), /database system is shut down/)
  docker('rm', WEB, DB); startWeb(); startDb()
  await healthy()
  await enter('amy'); await enter('ben')
  assert.ok(await has('重新啟動前'))
  await check()

  step('備份')
  // 移除的同事以前的限制也要跟著搬；搬移後再加回來時才查得出來。
  await call('amy', 'POST', `${db}/tables`, { name: '薪資', fields: [{ name: '姓名', kind: 'text' }, { name: '內容', kind: 'text' }] })
  await call('amy', 'POST', `${db}/tables/薪資/rows`, { values: { 姓名: '甲', 內容: '密' } })
  await call('amy', 'POST', `${db}/keys`, { name: '查詢', tables: ['客戶', '薪資'], limits: { 薪資: { match: 'all', filters: [], columns: { 內容: 'hide' } } } })
  const kid = (await call<{ id: string }[]>('amy', 'GET', `${db}/keys`))[0]!.id
  await call('amy', 'PUT', `${db}/keys/${kid}`, { tables: ['客戶'] })
  await call('amy', 'POST', `${db}/members`, { email: 'cat@example.com', access: 'edit' })
  await enter('cat')
  assert.ok((await list('cat')).rows.length)
  const backup = await call<Buffer>('amy', 'GET', '/api/backup')
  console.log(`  ${(backup.length / 1e6).toFixed(1)} MB`)
  const file = join(work, 'backup.tar.gz')
  writeFileSync(file, backup)
  await change('amy', '備份之後')
  // 備份之後收回的：移除一個人、刪除一把金鑰。還原後預設都不恢復。
  const cat = (await call<{ members: { email: string; userId: string }[] }>('amy', 'GET', `${db}/members`)).members.find((m) => m.email === 'cat@example.com')!.userId
  await call('amy', 'DELETE', `${db}/members/${cat}`)
  await call('amy', 'DELETE', `${db}/keys/${kid}`)
  type Page = { compared: boolean; items: { id: string; kind: string; who: string }[]; closed: string[] }
  const withheld = async () => { const p = await call<Page>('amy', 'GET', '/api/restored'); return { ...p, kinds: p.items.map((i) => `${i.kind} ${i.who}`).toSorted() } }
  const shut = async (who: string) => { await assert.rejects(list(who), /：40[34] /) }
  const keyOpen = () => psql(DB, 'tabloom', `select count(*) from tabloom.keys where id = ${kid} and paused_at is null`)

  step('不完整的檔案不會影響現在的內容')
  await call('amy', 'PUT', '/api/backup', backup.subarray(0, backup.length / 2), 400)
  await call('amy', 'PUT', '/api/backup', Buffer.from('不是備份'), 400)
  assert.ok(await has('備份之後'))
  // 檢查得過、但起不來的備份：要換回原本的，也要說出來。
  const broken = join(work, 'broken')
  execFileSync('sh', ['-c', 'mkdir "$1" && tar xzf "$2" -C "$1" && echo "no_such_setting = 1" >> "$1/postgresql.auto.conf" && tar czf "$1.tar.gz" -C "$1" .', 'sh', broken, file])
  const said = await call<{ error: string }>('amy', 'PUT', '/api/backup', readFileSync(`${broken}.tar.gz`), 400)
  assert.match(said.error, /換回原本的/)
  assert.ok(await has('備份之後'))

  step('還原')
  const old = sessions.get('amy')!
  await call('amy', 'PUT', '/api/backup', backup)
  await pause(1000)
  await healthy()
  // 備份當時的登入不能再用。
  sessions.set('amy', old)
  await call('amy', 'GET', '/api/backup', undefined, 401)
  await enter('amy'); await enter('ben')
  assert.ok(await has('重新啟動前'))
  assert.ok(!await has('備份之後'))
  await check()
  await change('ben', '還原之後')

  step('備份之後收回的權限與金鑰沒有恢復，勾了才恢復')
  await enter('cat')
  await shut('cat')
  assert.equal(keyOpen(), '0')
  const first = await withheld()
  assert.deepEqual([first.compared, first.closed, first.kinds], [true, [], ['key 查詢', 'member cat@example.com']])
  assert.deepEqual(await call('amy', 'POST', '/api/restored', { give: first.items.map((i) => i.id), leave: [] }), { failed: [] })
  assert.ok((await list('cat')).rows.length)
  assert.equal(keyOpen(), '1')
  assert.deepEqual((await withheld()).items, [])
  assert.equal(psql(DB, 'tabloom', 'select count(*) from tabloom.restored_now'), '0')
  assert.equal(docker('exec', DB, 'sh', '-c', 'find /var/lib/postgresql -name .now -o -name .ready'), '')
  assert.match(logs(DB), /已還原備份/)

  step('在全新的硬碟還原同一個檔案')
  docker('rm', '-f', WEB, DB); docker('volume', 'rm', DISK); docker('volume', 'create', DISK)
  startDb(); startWeb()
  await healthy()
  await enter('amy')
  await call('amy', 'PUT', '/api/backup', backup)
  await pause(1000)
  await healthy()
  await enter('amy'); await enter('ben')
  assert.ok(await has('重新啟動前'))
  await check()
  // 沒有還原前的可以比：金鑰先停著，也要說出來。
  const fresh = await withheld()
  assert.deepEqual([fresh.compared, fresh.kinds], [false, ['key 查詢']])
  assert.equal(keyOpen(), '0')

  step('用備份搬到另一台 PostgreSQL，帳號名稱也不同')
  docker('rm', '-f', WEB, DB)
  docker('run', '-d', '--name', OUTSIDE, '--network', NAME, '--entrypoint', 'docker-entrypoint.sh', '-e', 'POSTGRES_PASSWORD=outside', process.env.OUTSIDE_IMAGE ?? dbImage, 'postgres')
  // 初始化時會先啟動再關掉一次，只開本機；等得到網路連線才算好。
  for (let n = 0; ; n++) { try { docker('exec', OUTSIDE, 'pg_isready', '-q', '-h', '127.0.0.1'); break } catch (e) { if (n > 60) throw e; await pause(1000) } }
  const move = (port = '5432') => execFileSync(join(import.meta.dirname, 'move.sh'), [file], { encoding: 'utf8', input: [OUTSIDE, port, 'settings', 'roster', 'mover', 'outside', '3', ''].join('\n'), env: { ...process.env, IMAGE: dbImage, NETWORK: NAME }, stdio: ['pipe', 'pipe', 'pipe'] })
  psql(OUTSIDE, 'postgres', `create role mover login password 'outside'`)
  for (const name of ['settings', 'roster']) psql(OUTSIDE, 'postgres', `create database ${name} owner mover`)
  assert.throws(() => move(), /CREATEROLE/)
  psql(OUTSIDE, 'postgres', 'alter role mover createrole')
  move()
  startWeb({ DATABASE_URL: `postgres://mover:outside@${OUTSIDE}:5432/settings?sslmode=disable`, DATABASE_HOSTS: OUTSIDE, TRIAL: '', BACKUP: '', DATA_URL: '' })
  await healthy()
  await enter('amy'); await enter('ben')
  await call('amy', 'PUT', `${db}/credentials`, { username: 'mover', password: 'outside' })
  assert.ok(await has('重新啟動前'))
  await check(OUTSIDE, 'settings', 'roster')
  // 金鑰選回以前的表時，原本藏起來的欄位仍然看不到。
  await call('amy', 'PUT', `${db}/keys/${kid}`, { tables: ['客戶', '薪資'] })
  const role = psql(OUTSIDE, 'settings', 'select username from tabloom.keys')
  assert.equal(psql(OUTSIDE, 'roster', `select has_column_privilege('${role}', '"薪資"', '姓名', 'select'), has_column_privilege('${role}', '"薪資"', '內容', 'select')`), 't|f')
  await change('ben', '搬移之後')
  assert.equal(psql(OUTSIDE, 'roster', `select count(*) from "客戶" where "客戶" = '搬移之後'`), '1')
  console.log('\n全部通過。')
} finally {
  if (!process.env.KEEP) clean()
  rmSync(work, { recursive: true, force: true })
  portal.closeAllConnections(); portal.close()
}
