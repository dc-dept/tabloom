// 維護的人看得到自己的表大概有多少人在看。只給人數的級距與部門名稱，不讓人推得出是誰。

/** 往回看幾天。 */
export const READER_DAYS = 30
/** 人數只說到哪一級，才不會因為多了一位，就猜得出剛才是誰打開。 */
export const STEPS = [5, 10, 20, 30, 50, 100, 200, 500, 1000]
/** 部門裡至少這麼多人打開得了、這麼多人打開過，才寫出部門。 */
const TEAM = 5, TEAM_READ = 3

/** people 是「幾位以上」；null 是人太少，不說。from 是哪些部門，看的人多的在前面。 */
export interface Readers { table: string; people: number | null; from: string[] }
/** teams 是有沒有設好群組；沒有的話，不會知道來自哪個部門。 */
export interface ReadersPage { tables: Readers[]; teams: boolean }

/** 能打開的人與他打開過沒有、屬於哪些部門，換成可以給維護的人看的說法。 */
export function tell(table: string, able: { read: boolean; teams: string[] }[]): Readers {
  const read = able.filter((p) => p.read)
  // 剛好每個人都看過時退一級，不然等於說出每一位都看過。
  const people = STEPS.findLast((n) => n <= read.length && n < able.length) ?? null
  if (people === null) return { table, people, from: [] }
  const count = (list: typeof able, team: string) => list.filter((p) => p.teams.includes(team)).length
  const from = [...new Set(read.flatMap((p) => p.teams))].map((name) => ({ name, n: count(read, name), all: count(able, name) }))
    .filter((t) => t.all >= TEAM && t.n >= TEAM_READ).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'zh-TW'))
  return { table, people, from: from.map((t) => t.name) }
}
