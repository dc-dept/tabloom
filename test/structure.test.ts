import { afterAll, beforeAll, expect, test } from 'vitest'
import { createPool, transaction, type Db } from '../server/db.ts'
import { unlessChanged } from '../server/table/structure.ts'
import { byNumber, Catalog } from '../server/table/catalog.ts'
import { Meta } from '../server/table/meta.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'structure_test', READER = 'structure_reader', TEAM = 'structure_team'
/** 沒有任何 tabloom 設定的資料庫；place 不同，就不會用到記住的。 */
const nothing = { query: async () => ({ rows: [] }) } as unknown as Db
let fresh = 0
const load = (db: Db, place = 'same') => Catalog.load(db, SCHEMA, new Meta(nothing, place, '1')).then((c) => [c.tables, [...c.deep], [...c.falls]])
const clean = `drop schema if exists ${SCHEMA} cascade; do $$ begin
  if exists (select from pg_roles where rolname = '${READER}') then drop owned by ${READER}; drop role ${READER}; end if;
  if exists (select from pg_roles where rolname = '${TEAM}') then drop owned by ${TEAM}; drop role ${TEAM}; end if; end $$`

/** 用讀的人的角色做一件事。 */
const asReader = <T>(run: (tx: Db) => Promise<T>) => transaction(pool, async (tx) => { await tx.query(`set local role ${READER}`); return run(tx) })

beforeAll(async () => {
  await pool.query(clean)
  await pool.query(`create schema ${SCHEMA}; create role ${READER}; create role ${TEAM};
    grant ${READER}, ${TEAM} to current_user; grant usage on schema ${SCHEMA} to ${READER}, ${TEAM};
    set search_path = ${SCHEMA};
    create type mood as enum ('好', '壞');
    create table staff (id bigint generated always as identity primary key, name text not null, ext text);
    create table loans (id bigint generated always as identity primary key, item text, who bigint, mood mood, due date);
    grant select on staff, loans to ${READER};
    reset search_path`)
})
afterAll(async () => { await pool.query(clean); await pool.end() })

test('沒有變就不重算；改了任何一種結構或權限，馬上和重新算的一樣', async () => {
  let previous = ''
  const changes: [string, boolean?][] = [
    ['select 1', true],
    ['alter table S.loans add column note text'],
    ['alter table S.loans rename column note to remark'],
    ['alter table S.loans alter column item set not null'],
    [`alter table S.loans alter column item set default 'x'`],
    ['alter table S.loans alter column item drop default'],
    [`comment on column S.loans.item is '借了什麼'`],
    [`comment on table S.loans is '借用'`],
    ['comment on column S.loans.item is null'],
    ['alter table S.loans add constraint who_fk foreign key (who) references S.staff'],
    ['alter table S.loans drop constraint who_fk'],
    ['alter table S.loans add constraint who_fk foreign key (who) references S.staff on delete cascade'],
    [`create function S.loud() returns trigger language plpgsql as 'begin return old; end'; create trigger loud after delete on S.loans for each row execute function S.loud()`],
    ['drop trigger loud on S.loans'],
    ['alter table S.staff add constraint ext_one unique (ext)'],
    ['alter table S.staff drop constraint ext_one'],
    ['create unique index one_name on S.staff (name)'],
    ['drop index S.one_name'],
    [`alter type S.mood add value '普通'`],
    [`alter type S.mood rename value '普通' to '還好'`],
    ['alter table S.loans alter column due type timestamptz'],
    [`grant insert, update, delete on S.loans to ${READER}`],
    [`revoke update on S.loans from ${READER}`],
    [`grant update (item) on S.loans to ${READER}`],
    [`revoke select on S.staff from ${READER}`],
    [`grant select (id, name) on S.staff to ${READER}`],
    [`grant select, insert on S.staff to ${TEAM}`, true],
    [`grant ${TEAM} to ${READER}`],
    [`revoke ${TEAM} from ${READER}`],
    [`grant all on S.loans, S.staff to ${READER}`],
    ['alter table S.loans drop constraint who_fk, add constraint who_fk foreign key (who) references S.staff on delete set null'],
    [`alter table S.loans enable row level security; create policy seen on S.loans as restrictive for select to ${READER} using (id > 0)`],
    ['drop policy seen on S.loans'],
    ['create table S.extra (code text primary key)'],
    [`grant select on S.extra to ${READER}`],
    ['alter table S.extra rename to more'],
    ['drop table S.more'],
    ['alter table S.loans drop column due'],
    // 不影響結構的事，不必重算。
    [`insert into S.staff (name) values ('王小明')`, true],
    ['create temp table scratch (id int primary key, t text); drop table scratch', true],
  ]
  for (const [sql, quiet] of changes) {
    const before = [await load(pool), await asReader((tx) => load(tx))]
    if (previous) expect(JSON.stringify(before)).toBe(previous)
    await pool.query(sql.replaceAll('S.', `${SCHEMA}.`))
    const now = [await load(pool), await asReader((tx) => load(tx))]
    const again = [await load(pool, `new${fresh++}`), await asReader((tx) => load(tx, `new${fresh++}`))]
    expect([sql, now]).toEqual([sql, again])
    // 每一種改法都要真的看得出不同，否則這一條沒有測到東西。
    if (quiet) expect([sql, now]).toEqual([sql, before])
    else expect([sql, JSON.stringify(now) !== JSON.stringify(before)]).toEqual([sql, true])
    previous = JSON.stringify(now)
  }
})

test('交易裡看得到自己的修改，取消之後回到原來的；不相干的動作不會重算', async () => {
  let times = 0
  const read = (db: Db) => unlessChanged(db, 'counting', SCHEMA, async () => { times++; return (await db.query('select attname::text from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attnum', [`${SCHEMA}.staff`])).rows.map((r) => r.attname) })
  const start = await read(pool)
  expect([start, await read(pool), times]).toEqual([['id', 'name', 'ext'], start, 1])
  await transaction(pool, async (tx) => {
    await tx.query(`alter table ${SCHEMA}.staff add column later text`)
    expect(await read(tx)).toEqual([...start, 'later'])
    // 還沒提交，別人看到的還是原來的。
    expect(await read(pool)).toEqual(start)
    throw new Error('取消')
  }).catch((e: Error) => expect(e.message).toBe('取消'))
  expect(await read(pool)).toEqual(start)
  const so = times
  await pool.query(`insert into ${SCHEMA}.staff (name) values ('陳小華'); analyze ${SCHEMA}.staff; create temp table scratch (id int primary key); drop table scratch`)
  expect([await read(pool), times]).toEqual([start, so])
})

test('表格的名稱有數字時照大小排', () => {
  expect(['表10', '表2', '表1', '2026年12月', '2026年2月', '借用', '表', '表02', 'b1', '表2-1'].sort(byNumber)).toEqual(['2026年2月', '2026年12月', 'b1', '借用', '表', '表1', '表02', '表2', '表2-1', '表10'])
})
