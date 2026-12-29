import { afterAll, expect, test } from 'vitest'
import { createPool } from '../server/db.ts'
import { explainPgError } from '../server/errors.ts'

const pool = createPool({ max: 1, connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
afterAll(() => pool.end())

test('資料庫變成唯讀、硬碟滿了、同時修改時，說清楚發生什麼事', async () => {
  const say = async (sql: string) => explainPgError(await pool.query(sql).catch((e: unknown) => e))?.message
  expect(await say('begin read only; create table never (id int)')).toContain('只能看、不能改')
  const raise = (code: string) => say(`do $$ begin raise exception 'x' using errcode = '${code}'; end $$`)
  await pool.query('rollback')
  expect(await raise('53100')).toContain('硬碟空間滿了')
  expect(await raise('40P01')).toContain('請再試一次')
})
