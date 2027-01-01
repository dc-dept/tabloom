import { afterAll, beforeAll, expect, test } from 'vitest'
import { createPool } from '../server/db.ts'
import { applyOnce, ensureSettings } from '../server/settings.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const clean = 'drop schema if exists tabloom cascade'
beforeAll(async () => { await pool.query(clean) })
afterAll(async () => { await pool.query(clean); await pool.end() })

/** 每一版都把種類的規定重設成自己認得的，和 settings.ts 的寫法一樣。 */
const release = (kinds: string) => `
  create schema if not exists tabloom;
  create table if not exists tabloom.things (kind text not null);
  alter table tabloom.things drop constraint if exists kinds, add constraint kinds check (kind in (${kinds}))`
const before = release(`'text'`), after = release(`'text', 'file'`)

test('更新、存進新的種類之後，換回上一版還是啟動得了', async () => {
  await applyOnce(pool, before)
  await applyOnce(pool, after)
  await pool.query(`insert into tabloom.things values ('file')`)
  // 直接再執行一次舊版的設定會失敗，所以一定要跳過。
  await expect(pool.query(before)).rejects.toThrow('kinds')
  await applyOnce(pool, before)
  await applyOnce(pool, after)
  // 換回舊版以後，新版放寬的規定還在。
  await pool.query(`insert into tabloom.things values ('file')`)
})

test('換回還沒有版本紀錄的舊版、再換到新版，放寬的規定會回來', async () => {
  await pool.query(clean)
  await applyOnce(pool, after)
  await pool.query(before)
  await expect(pool.query(`insert into tabloom.things values ('file')`)).rejects.toThrow('kinds')
  await applyOnce(pool, after)
  await pool.query(`insert into tabloom.things values ('file')`)
})

test('執行到一半失敗時什麼都不留下，下次會重新執行', async () => {
  const broken = 'create table tabloom.half (id int); select 1 / 0'
  await expect(applyOnce(pool, broken)).rejects.toThrow()
  expect((await pool.query(`select to_regclass('tabloom.half') as half`)).rows).toEqual([{ half: null }])
  await expect(applyOnce(pool, broken)).rejects.toThrow('division by zero')
})

test('從還沒有記錄版本的舊資料庫更新，兩個版本同時啟動也沒問題', async () => {
  await pool.query(clean)
  await ensureSettings(pool)
  await pool.query('drop table tabloom.applied')
  await Promise.all([ensureSettings(pool), ensureSettings(pool)])
  expect((await pool.query('select from tabloom.applied')).rowCount).toBe(10)
})
