import { similarTables } from '../../shared/table/similar.ts'
import type { Field, Table } from '../../shared/types.ts'
import { TABLES } from '../big.ts'
import { EXAM, PRACTICE, type Case } from './cases.ts'
import { OTHERS } from './others.ts'

const ready = { views: [], rules: [], marks: [], primaryKey: 'id', can: { insert: true, update: true, delete: true, alter: true } }
export const COMPANY = TABLES.map((t) => ({ ...ready, name: t.name, labelField: t.columns[0]![0],
  fields: t.columns.map(([name, kind, extra]) => ({ name, kind, readonly: false, primaryKey: false, ...(kind === 'link' && { linkTable: extra }) }) as unknown as Field) }) as unknown as Table)

export interface Score { asked: number; /** 該提醒的有幾題。 */ due: number; missed: string[]; /** 不該提醒卻提醒，或提錯張。 */ wrong: string[] }
export function measure(cases: Case[], tables = COMPANY): Score {
  const missed: string[] = [], wrong: string[] = []
  for (const c of cases) {
    const got = similarTables({ name: c.name, fields: c.fields }, tables).map((s) => s.table), want = c.want === null ? [] : [c.want].flat()
    const label = `${c.name}${c.fields.length ? `（${c.fields.join('、')}）` : ''}：${c.why}；答 ${got.join('、') || '沒有'}`
    if (want.length && !got.some((g) => want.includes(g))) missed.push(label)
    if (got.some((g) => !want.includes(g))) wrong.push(label)
  }
  return { asked: cases.length, due: cases.filter((c) => c.want !== null).length, missed, wrong }
}

if (import.meta.main) {
  for (const [title, cases] of [['練習', PRACTICE], ...(process.argv.includes('--exam') ? [['正式', EXAM] as const, ['別人出的', OTHERS] as const] : [])] as const) {
    const s = measure([...cases])
    console.log(`${title}：${s.asked} 題，漏掉 ${s.missed.length}／${s.due}，多報或報錯 ${s.wrong.length}／${s.asked}`)
    for (const l of s.missed) console.log('  漏  ', l)
    for (const l of s.wrong) console.log('  多  ', l)
  }
}
