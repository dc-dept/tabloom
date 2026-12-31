import { NO_BRAND, type Brand, type Display } from '../shared/theme.ts'
import type { Chapter } from '../shared/tour.ts'
import type { Db } from './db.ts'

/** 公司的名稱、主色與標誌。登入前就看得到，所以只能放可以給任何連得到的人看的內容。 */
export async function readBrand(db: Db): Promise<Brand> {
  const { rows } = await db.query<Brand>('select name, color, logo from tabloom.brand')
  return rows[0] ?? NO_BRAND
}

export async function saveBrand(db: Db, { name, color, logo }: Brand) {
  await db.query(`insert into tabloom.brand (name, color, logo) values ($1, $2, $3)
    on conflict (only_one) do update set name = excluded.name, color = excluded.color, logo = excluded.logo`, [name.trim(), color, logo])
}

/** 顯示方式跟著人，不分是哪個資料庫。導讀和練習的進度、要不要讓 AI 查也放在一起，要留著。 */
export const saveDisplay = (db: Db, user: string, display: Display) => db.query("update tabloom.users set display = jsonb_strip_nulls(jsonb_build_object('toured', display->'toured', 'practice', display->'practice', 'ai', display->'ai')) || $2 where id = $1", [user, JSON.stringify(display)])

/** 記下走完的導讀章節；null 是跳過，之後不再自動出現。和顯示方式放在一起，換一台電腦也記得。 */
export const saveToured = (db: Db, user: string, chapter: Chapter | null) => db.query(`update tabloom.users set display = display || jsonb_build_object('toured',
  (select coalesce(jsonb_agg(distinct c), '[]') from jsonb_array_elements(coalesce(display->'toured', '[]') || jsonb_build_array($2::text)) as t (c) where c <> 'null')) where id = $1`, [user, chapter])
