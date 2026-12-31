// 「問問看」的題庫：編造的四張表，以及用 SQL 寫下的標準答案。
import { readFileSync, readdirSync } from 'node:fs'
import type { AiOptions } from '../../server/ask/ask.ts'
import { createApp } from '../../server/app.ts'
import { createPool } from '../../server/db.ts'
import type { Answer, CellValue, Field } from '../../shared/types.ts'

/** 題目裡的「今天」是固定的，2026-12-28 星期一。 */
export const TODAY = '2026-12-28'
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as T

export interface Question {
  ask: string
  /**
   * rows：答案是哪幾筆，sql 回傳那張表的 id。
   * value：答案是一個數字、日期或名稱，sql 回傳一格。
   * groups：每一組各多少，sql 回傳兩欄。
   * none：表格裡沒有能回答的資料。
   */
  type: 'rows' | 'value' | 'groups' | 'none'
  table?: string
  sql?: string
  /** 問題裡表格沒有記錄、一定要說出來的部分；sql 是只看其他部分的答案。 */
  missing?: string
}
/** 同事寫在說明裡的別的說法；第十九批開始有些題目會這樣講。 */
const NOTES: Record<string, { table?: string; fields: Record<string, string> }> = {
  產品: { fields: { 型號: '也叫：料號', 類別: '印表機也叫：事務機；投影機也叫：投影仔', 售價: '未稅。也叫：牌價、公版價', 庫存: '主倉的數量，也叫：水位、架上量', 最後確認日: '也叫：盤點日' } },
  客戶: { table: '也叫：店家、夥伴', fields: { 等級: 'A也叫：大戶、重點戶。C也叫：散戶', 業務: '也叫：帶線人', 最近拜訪日: '也叫：跑點日', 備註: '也叫：眉角' } },
  訂單: { fields: { 金額: '也叫：單量額、入帳額', 狀態: '報價中也叫：詢價單、洽談中；已下單也叫：確單、正式單；已取消也叫：死單', 急件: '也叫：插隊單、火單' } },
  設備借用: { fields: { 設備: '也叫：公物', 已歸還: '也叫：回庫' } },
}
export const batches = () => readdirSync(new URL('.', import.meta.url)).filter((f) => /^round.*\.json$/.test(f)).sort()
/** 還沒有人看過的題目：fresh 開頭的不放進測試，也不照它修改規則或提示，只用來量準不準。量完、要拿來改進時再改名成 round。 */
export const unseen = () => readdirSync(new URL('.', import.meta.url)).filter((f) => /^fresh.*\.json$/.test(f)).sort()
export const questions = (file: string) => read<Question[]>(file)

/** 建立全新的資料庫內容；URL 指到的資料庫會被清空。 */
export async function openBank(url: string, ai?: AiOptions) {
  const pool = createPool({ connectionString: url })
  await pool.query('drop schema if exists tabloom cascade; drop schema if exists public cascade; create schema public')
  const { app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', ...(ai && { ai }) })
  const { token } = await auth.acceptInvite(await auth.invite('me@example.com', true), 'correct horse battery')
  // 同一份資料，不用模型的答案；比較成績時用。
  const plainApp = ai ? (await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })).app : app
  const call = async <T = any>(path: string, payload: object, method: 'POST' | 'PUT' = 'POST', by = app): Promise<T> => {
    const res = await by.inject({ method, url: encodeURI(`/api/databases${path}`), payload, headers: { host: 'localhost:3000', cookie: `tabloom_session=${token}` } })
    if (res.statusCode !== 200) throw new Error(`${path}：${res.body}`)
    return res.json()
  }
  const u = new URL(url)
  const { id } = await call('', { name: '題庫', host: u.hostname, port: Number(u.port || 5432), database: u.pathname.slice(1), schema: 'public', ssl: 'disable', username: u.username, password: u.password })
  const ids = new Map<string, string>()
  for (const { name, fields, rows } of read<{ name: string; fields: Field[]; rows: Record<string, CellValue>[] }[]>('tables.json')) {
    await call(`/${id}/tables`, { name, fields })
    if (NOTES[name]) await call(`/${id}/tables/${name}/notes`, NOTES[name], 'PUT')
    for (const row of rows) {
      const values = Object.fromEntries(Object.entries(row).map(([k, v]) => {
        const { linkTable } = fields.find((f) => f.name === k)!
        return [k, linkTable ? ids.get(`${linkTable}/${v}`)! : v]
      }))
      const saved = await call<{ id: string }>(`/${id}/tables/${name}/rows`, { values })
      ids.set(`${name}/${row[fields[0]!.name]}`, saved.id)
    }
  }
  const clock = { today: TODAY, timeZone: 'Asia/Taipei' }
  return {
    ask: (question: string) => call<Answer>(`/${id}/ask`, { question, clock }),
    /** 只用內建規則的答案。 */
    plain: (question: string) => call<Answer>(`/${id}/ask`, { question, clock }, 'POST', plainApp),
    sql: async (text: string) => (await pool.query<any[]>({ text, rowMode: 'array' })).rows,
    close: async () => { await app.close(); if (plainApp !== app) await plainApp.close(); await pool.end() },
  }
}
