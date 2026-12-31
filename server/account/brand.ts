import { NO_BRAND, type Brand, type Display } from '../../shared/account/theme.ts'
import type { Chapter, TourAt } from '../../shared/learn/tour.ts'
import type { Db } from '../db.ts'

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
export const saveDisplay = (db: Db, user: string, display: Display) => db.query("update tabloom.users set display = jsonb_strip_nulls(jsonb_build_object('toured', display->'toured', 'tour', display->'tour', 'lessons', display->'lessons', 'ai', display->'ai')) || $2 where id = $1", [user, JSON.stringify(display)])

/** 記下走完的導讀章節、看過幾次和停在哪裡；章節是 null 時只是停下來，之後不再自動出現。和顯示方式放在一起，換一台電腦也記得。 */
export const saveToured = (db: Db, user: string, chapter: Chapter | null, at: TourAt | null) => db.query(`update tabloom.users set display = display || jsonb_build_object('toured',
  (select coalesce(jsonb_agg(distinct c), '[]') from jsonb_array_elements(coalesce(display->'toured', '[]') || jsonb_build_array($2::text)) as t (c) where c <> 'null'),
  'tour', jsonb_build_object('at', $3::jsonb, 'times', coalesce(display->'tour'->'times', '{}') || case when $2::text is null then '{}' else
    jsonb_build_object($2::text, least(999, 1 + coalesce((display->'tour'->'times'->>$2)::int, case when coalesce(display->'toured', '[]') ? $2 then 1 else 0 end))) end)) where id = $1`, [user, chapter, JSON.stringify(at)])
