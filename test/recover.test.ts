import { writeSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Attachment, ChangeResult, DeletedRow, Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { dropRole } from '../server/access/roles.ts'
import { createPool } from '../server/db.ts'

// 刪了救不救得回來的成績。每一輪隨機編一個舊資料庫（表格怎麼連、刪除規則、誰看不到什麼都不同），刪幾筆再救回，
// 直接從資料庫比對每一格。指標與怎麼跑寫在 docs/notes/row.md；多跑幾輪用 RECOVER_ROUNDS，換一批用 RECOVER_SEED。

const ROUNDS = Number(process.env.RECOVER_ROUNDS ?? 20), SEED = Number(process.env.RECOVER_SEED ?? 1)
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_recover', OUTSIDE = 'tabloom_recover_outside', BOSS = 'tabloom_recover_boss'
const { hostname, port, pathname } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string, part: string
const cookie: Record<string, string> = {}
type Who = 'boss' | 'part'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const send = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who: Who = 'boss') => {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
  return { status: res.statusCode, text: res.body, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const res = await send(...args)
  expect([res.status, res.status === 200 ? '' : res.body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return res.body
}

const clean = `drop schema if exists ${SCHEMA} cascade; drop schema if exists ${OUTSIDE} cascade`
const drop = async () => {
  await pool.query(clean)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_part_'`)).rows) await dropRole(pool, rolname).catch(() => {})
  if ((await pool.query('select from pg_roles where rolname = $1', [BOSS])).rowCount) await pool.query(`drop owned by ${BOSS} cascade; drop role ${BOSS}`)
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create role ${BOSS} login createrole password 'x'; grant connect, create on database ${pathname.slice(1)} to ${BOSS}; create schema ${SCHEMA} authorization ${BOSS}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['boss', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username: BOSS, password: 'x' })).id
  await ok('POST', url('members'), { email: 'part@example.com', access: 'edit' })
  part = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email.startsWith('part')).userId
})
afterAll(async () => { await app.close(); await drop(); await pool.end() })

/** 同一個種子每次都編出一樣的。 */
function dice(seed: number) {
  let s = seed
  const roll = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { one: <T>(from: readonly T[]) => from[Math.floor(roll() * from.length)]!, chance: (p: number) => roll() < p, upTo: (low: number, high: number) => low + Math.floor(roll() * (high - low + 1)) }
}
type Dice = ReturnType<typeof dice>

/** 各種寫法的值：小數尾端的零、微秒、陣列與 JSON 都要一模一樣地回來。 */
const EXTRAS = [['numeric', `12.3400`], ['numeric(30,12)', `123456789012345.000000000001`], ['timestamptz', `2026-03-05 01:02:03.456789+00`], ['timestamp', `infinity`], ['jsonb', `{"甲": [1, 2.50, null]}`], ['json', `{"b":1,  "a":2}`],
  ['text[]', `{"一,二",NULL,"\\"引\\""}`], ['bytea', `\\x00ff10`], ['double precision', `0.1`], ['interval', `1 mon 2 days 03:04:05.6`], ['char(6)', `ab`], ['text', `  前後空白\n換行 `], ['bigint', `9007199254740993`], ['date', `0044-03-15 BC`], ['inet', `10.0.0.1/24`]] as const
type Link = { child: number; parent: number; how: 'cascade' | 'set null' | 'no action' | 'set default'; two: boolean; must: boolean }
interface Made { tables: { name: string; key: 'one' | 'two' | 'none' }[]; /** 這一輪放進了系統本來就備份不了的東西。 */ hard: boolean; text: string }

/** 編一個舊資料庫。每個編號與名稱都獨一無二，出現在不該出現的地方一看就知道。 */
async function build(d: Dice, hard: boolean): Promise<Made> {
  const n = d.upTo(3, 6), tables: Made['tables'] = Array.from({ length: n }, (_, i) => ({ name: `X${i}表`, key: 'one' }))
  const links: Link[] = [], text: string[] = []
  for (let child = 0; child < n; child++) for (let parent = 0; parent < n; parent++) if (d.chance(child === parent ? 0.15 : child > parent ? 0.5 : 0.12)) {
    const how = d.one(hard ? ['cascade', 'set null', 'no action', 'set default'] as const : ['cascade', 'cascade', 'set null', 'set null', 'set null', 'no action'] as const)
    links.push({ child, parent, how, two: d.chance(0.25), must: child > parent && how === 'cascade' && d.chance(0.5) })
  }
  for (const [i, t] of tables.entries()) if (!links.some((l) => l.parent === i) && !links.some((l) => l.child === i && l.how !== 'cascade')) t.key = d.one(hard ? ['one', 'two', 'none'] : ['one', 'two'])
  for (const [i, t] of tables.entries()) {
    const extras = EXTRAS.filter(() => d.chance(0.3))
    const own = links.filter((l) => l.child === i)
    text.push(`create table ${SCHEMA}."${t.name}" (id text ${t.key === 'one' ? 'primary key' : 'not null'}, 名 text${d.chance(0.3) ? ' unique' : ''}, 部門 text not null, 序 int not null${t.key === 'two' ? ', primary key (id, 序)' : ''}${t.key === 'one' ? ', unique (id, 序)' : ''},
      長 int generated always as (length(名)) stored${extras.map(([type], x) => `, 值${x} ${type}`).join('')}${own.map((l) => `, 連${l.parent} text${l.must ? ' not null' : ''}${l.two ? `, 序${l.parent} int${l.must ? ' not null' : ''}` : ''}`).join('')})`)
    const rows = d.upTo(3, 8)
    for (let r = 0; r < rows; r++) {
      const to = (l: Link) => ({ l, at: l.must || d.chance(0.8) ? d.upTo(0, 2) : null })
      const linked = own.map(to)
      const values = [`T${i}r${r}x`, `N${i}r${r}x`, d.one(['公開', '公開', '機密']), String(r), ...extras.map(([, v]) => (d.chance(0.8) ? v : null)), ...linked.flatMap(({ l, at }) => [at === null ? null : `T${l.parent}r${at}x`, ...(l.two ? [at === null ? null : String(at)] : [])])]
      text.push(`insert into ${SCHEMA}."${t.name}" (id, 名, 部門, 序${extras.map((_, x) => `, 值${x}`).join('')}${own.map((l) => `, 連${l.parent}${l.two ? `, 序${l.parent}` : ''}`).join('')}) values (${values.map((v) => (v === null ? 'null' : `'${v.replaceAll("'", "''")}'`)).join(', ')})`)
    }
  }
  for (const l of links) text.push(`alter table ${SCHEMA}."X${l.child}表" add foreign key (連${l.parent}${l.two ? `, 序${l.parent}` : ''}) references ${SCHEMA}."X${l.parent}表" (id${l.two ? ', 序' : ''}) on delete ${l.how}${l.two && l.how === 'set null' && d.chance(0.5) ? ` (連${l.parent})` : ''}`)
  if (hard) {
    const t = d.one(tables).name, kind = d.one(tables[0]!.key === 'one' ? ['touch', 'log', 'outside', 'stamp'] as const : ['touch', 'log', 'stamp'] as const)
    if (kind === 'outside') text.push(`create schema ${OUTSIDE} authorization ${BOSS}`, `create table ${OUTSIDE}.別處 (id int, 連 text references ${SCHEMA}."X0表" on delete set null)`, `insert into ${OUTSIDE}.別處 values (1, 'T0r0x'), (2, 'T0r1x')`)
    // 改到就記下時間、新增就重蓋內容、刪除就另外記一筆：別的系統常見的做法。
    if (kind === 'touch') text.push(`alter table ${SCHEMA}."${t}" add 改過 int not null default 0`, `create function ${SCHEMA}.touch() returns trigger language plpgsql as 'begin new.改過 := old.改過 + 1; return new; end'`, `create trigger touch before update on ${SCHEMA}."${t}" for each row execute function ${SCHEMA}.touch()`)
    if (kind === 'stamp') text.push(`alter table ${SCHEMA}."${t}" add 蓋章 text default '舊'`, `create function ${SCHEMA}.stamp() returns trigger language plpgsql as 'begin new.蓋章 := ''新''; return new; end'`, `create trigger stamp before insert on ${SCHEMA}."${t}" for each row execute function ${SCHEMA}.stamp()`)
    if (kind === 'log') text.push(`create table ${SCHEMA}."Xlog表" (id int generated always as identity primary key, 誰 text)`, `create function ${SCHEMA}.log() returns trigger language plpgsql security definer as 'begin insert into ${SCHEMA}."Xlog表" (誰) values (old.id); return null; end'`, `create trigger log after delete on ${SCHEMA}."${t}" for each row execute function ${SCHEMA}.log()`)
  }
  // 只清空、不重建 schema，才不會連成員的權限也一起不見。
  const old = (await pool.query<{ t: string }>(`select format('drop table %I.%I cascade', schemaname, tablename) as t from pg_tables where schemaname = $1 union all select format('drop function %s cascade', p.oid::regprocedure) from pg_proc p where pronamespace = $1::regnamespace`, [SCHEMA])).rows.map((r) => r.t)
  await pool.query(`${['drop schema if exists ' + OUTSIDE + ' cascade', ...old].join('; ')}; set role ${BOSS}; ${text.join(';\n')}; reset role`)
  return { tables, hard, text: text.join(';\n') }
}

/**
 * 直接從資料庫讀每一張表的每一格，和任何人的權限無關。
 * 別的系統自己記的不比：刪除的紀錄（Xlog表）、改過幾次。救回也是一次修改，本來就該記。
 */
async function state() {
  const { rows } = await pool.query(`select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ($1, $2) and tablename <> 'Xlog表' order by 1`, [SCHEMA, OUTSIDE])
  const all: Record<string, string[]> = {}
  for (const { t } of rows) all[t] = (await pool.query(`select regexp_replace(row_to_json(x)::text, ',"改過":\\d+', '') as x from ${t} x order by 1`)).rows.map((r) => r.x)
  return all
}
/** 他自己讀得到的全部文字。 */
async function visible(role: string) {
  const { rows } = await pool.query(`select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname = $1 and has_table_privilege($2, format('%I.%I', schemaname, tablename), 'select')`, [SCHEMA, role])
  const client = await pool.connect()
  try {
    await client.query(`begin; set local role ${role}`)
    let text = rows.map((r) => r.t).join(' ')
    for (const { t } of rows) text += (await client.query(`select coalesce(string_agg(x::text, ' '), '') as x from ${t} x`)).rows[0].x
    return text
  } finally { await client.query('rollback'); client.release() }
}
const TOKEN = /[TN]\d+r\d+x|X\d+表/g

test(`隨機編 ${ROUNDS} 個舊資料庫：說救得回來的都一模一樣，救不回來的都先說，看不到的一個字都沒說`, async () => {
  const score = { 刪除: 0, 說救得回來: 0, 一模一樣: 0, 救回時說了哪裡不同: 0, 先說救不回來: 0, 擋下: 0, 系統代為備份: 0 }, wrong: string[] = [], why: Record<string, number> = {}
  for (let round = 0; round < ROUNDS; round++) {
    const seed = SEED * 100_000 + round, d = dice(seed), made = await build(d, round % 3 === 2)
    const say = (what: string, more: unknown) => wrong.push(`${what}（種子 ${seed}）${JSON.stringify(more).slice(0, 700)}`)
    await pool.query('delete from tabloom.limits; truncate tabloom.trash, tabloom.history')
    for (const t of made.tables) await ok('PUT', url('members', part, 'limits', t.name), { match: 'all', ...(d.chance(0.25) ? { filters: [], hidden: true } : { filters: d.chance(0.5) ? [{ field: '部門', op: 'is', value: '公開' }] : [] }) })
    const role = (await pool.query(`select username from tabloom.members where database_id = $1 and user_id = $2`, [db, part])).rows[0].username
    for (let turn = 0; turn < 6; turn++) {
      const who = d.one(['boss', 'part', 'part'] as const)
      const metas = (await ok<{ tables: Table[] }>('GET', url('tables'), undefined, who)).tables.filter((t) => t.can.delete && t.primaryKey && t.name !== 'Xlog表')
      if (!metas.length) continue
      const at = d.one(metas), allowed = new Set((await visible(role)).match(TOKEN))
      const mine = (await pool.query(`select id, 部門 from ${SCHEMA}."${at.name}" order by 1`)).rows.filter((r) => who === 'boss' || allowed.has(r.id.replace('T', 'N'))).map((r) => r.id as string)
      if (!mine.length) continue
      const ids = [...new Set([d.one(mine), ...(d.chance(0.3) ? [d.one(mine)] : [])])]
      const before = await state(), heard: string[] = []
      const ask = async (path: string, body?: object) => { const r = await send(body ? 'POST' : 'GET', path, body, who); heard.push(r.text); return r }
      const look = await ask(url('tables', at.name, 'attached', 'read'), { ids })
      if (look.status !== 200) say('看不了會動到什麼', look.body)
      const gone = await ask(url('tables', at.name, 'changes'), { remove: ids })
      score.刪除++
      if (gone.status !== 200) {
        score.擋下++
        why[gone.body.error] = (why[gone.body.error] ?? 0) + 1
        if (gone.status >= 500) say('系統出錯', gone.body)
        if (JSON.stringify(await state()) !== JSON.stringify(before)) say('沒刪成，資料卻變了', gone.body)
      } else if (!(gone.body as ChangeResult).undo) {
        score.先說救不回來++
        if (at.restorable) say('沒有先說就救不回來', [at.name, ids])
        if (!made.hard) say('本來可以備份卻沒有', [at.name, ids])
      } else {
        score.說救得回來++
        if ((look.body as Attachment).unseen) score.系統代為備份++
        // 有時候按復原，有時候從「最近刪除的資料」救回，也可能由管理者救。
        const kept = (await ask(url('tables', at.name, 'trash'))).body as DeletedRow[]
        const undo = d.chance(0.5) ? gone.body.undo : { restore: kept.map((r) => r.id), whole: true }
        const back = d.chance(0.2) ? await send('POST', url('tables', at.name, 'changes'), undo) : await ask(url('tables', at.name, 'changes'), undo)
        const after = await state()
        if (back.status === 200 && !back.body.left && JSON.stringify(after) === JSON.stringify(before)) score.一模一樣++
        // 不一樣的要說出是哪一欄。
        else if (back.status === 200 && made.hard && back.body.left?.some((l: { why: string }) => /「蓋章」|「改過」/.test(l.why))) score.救回時說了哪裡不同++
        else say('救回來不一樣', { who, table: at.name, ids, status: back.status, error: back.body.error, left: back.body.left, 差別: Object.keys(before).flatMap((t) => [...before[t]!.filter((r) => !after[t]!.includes(r)).map((r) => `-${t}${r}`), ...after[t]!.filter((r) => !before[t]!.includes(r)).map((r) => `+${t}${r}`)]) })
      }
      const leaked = who === 'part' ? [...new Set(heard.join(' ').match(TOKEN))].filter((t) => !allowed.has(t)) : []
      if (leaked.length) say('說出看不到的', [at.name, ids, leaked])
      if (JSON.stringify(await state()) !== JSON.stringify(before)) break
    }
  }
  if (process.env.RECOVER_ROUNDS) writeSync(1, `${JSON.stringify({ ...score, 沒達標: wrong.length, 擋下的原因: why })}\n`)
  expect(wrong).toEqual([])
  expect(score.一模一樣 + score.救回時說了哪裡不同).toBe(score.說救得回來)
  expect(score.系統代為備份).toBeGreaterThan(0)
}, 600_000)
