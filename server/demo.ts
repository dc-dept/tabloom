import type { FastifyInstance } from 'fastify'
import type { Auth } from './auth.ts'

export interface App { app: Pick<FastifyInstance, 'inject'>; auth: Auth }
type Call = <T>(method: 'GET' | 'POST', path: string, payload?: object) => Promise<T>

/** 用某位使用者的身分呼叫 API，做完就登出。 */
export async function actAs<T>({ app, auth }: App, url: string, userId: string, run: (call: Call) => Promise<T>): Promise<T> {
  const session = await auth.startSession(userId)
  try {
    return await run(async (method, path, payload) => {
      const res = await app.inject({ method, url: `/api${path}`, payload, headers: { host: new URL(url).host, cookie: `tabloom_session=${session.token}`, 'x-tabloom-session': session.token } })
      if (res.statusCode >= 400) throw new Error(`${path}: ${res.json().error}`)
      return res.json()
    })
  } finally {
    await auth.logout(session.token)
  }
}

/**
 * 為某位使用者加入示範資料庫：客戶、專案、工作三張互相連結的表。
 * 資料庫裡已經有表格時只加入連線，並回傳 false。
 */
export function addDemo(tabloom: App, url: string, connectionString: string, userId: string): Promise<boolean> {
  return actAs(tabloom, url, userId, async (call) => {
    const target = new URL(connectionString)
    const { id } = await call<{ id: string }>('POST', '/databases', {
      name: '示範資料庫', host: target.hostname, port: Number(target.port || 5432), database: decodeURIComponent(target.pathname.slice(1)), schema: 'public',
      ssl: 'disable', username: decodeURIComponent(target.username), password: decodeURIComponent(target.password) || process.env.PGPASSWORD || '',
    })
    const { tables } = await call<{ tables: object[] }>('GET', `/databases/${id}/tables`)
    if (tables.length) return false
    await fillDemo(call, id)
    return true
  })
}

/** 在空的資料庫建立示範的表格與資料。 */
export async function fillDemo(call: Call, id: string) {
  const db = `/databases/${id}`
  const table = async (name: string, fields: object[]) => {
    await call('POST', `${db}/tables`, { name })
    for (const f of fields) await call('POST', `${db}/tables/${encodeURIComponent(name)}/fields`, f)
  }
  const insert = async (name: string, values: object) =>
    (await call<{ id: string }>('POST', `${db}/tables/${encodeURIComponent(name)}/rows`, { values })).id

  await table('客戶', [
    { name: '產業', kind: 'select', options: ['製造', '零售', '醫療', '教育'] },
    { name: '聯絡人', kind: 'text' },
    { name: '合作中', kind: 'checkbox' },
  ])
  await table('專案', [
    { name: '客戶', kind: 'link', linkTable: '客戶' },
    { name: '狀態', kind: 'select', options: ['規劃中', '進行中', '已完成', '暫停'] },
    { name: '預算', kind: 'number' },
    { name: '截止日', kind: 'date' },
    { name: '說明', kind: 'longtext' },
  ])
  await table('工作', [
    { name: '專案', kind: 'link', linkTable: '專案' },
    { name: '完成', kind: 'checkbox' },
    { name: '工時', kind: 'number' },
    { name: '提醒時間', kind: 'datetime' },
  ])

  const customers = [
    ['山海精機', '製造', '示範聯絡人 A', true], ['日日選物', '零售', '示範聯絡人 B', true],
    ['安和診所', '醫療', '示範聯絡人 C', false], ['青田學苑', '教育', '示範聯絡人 D', true],
  ] as const
  const customerIds: string[] = []
  for (const [名稱, 產業, 聯絡人, 合作中] of customers) customerIds.push(await insert('客戶', { 名稱, 產業, 聯絡人, 合作中 }))

  const projects = [
    ['產線看板', 0, '進行中', 480000, '2027-03-31', '把每條產線的即時產量放到同一個畫面。'],
    ['會員系統更新', 1, '規劃中', 320000, '2027-05-15', ''],
    ['預約流程改善', 2, '暫停', 150000, '2027-02-28', '等待院方確認掛號規則。'],
    ['線上課程平台', 3, '進行中', 650000, '2027-06-30', ''],
    ['設備保養紀錄', 0, '已完成', 210000, '2026-11-20', '已交付，進入保固期。'],
    ['門市庫存盤點', 1, '進行中', 180000, '2027-01-31', ''],
  ] as const
  const projectIds: string[] = []
  for (const [名稱, c, 狀態, 預算, 截止日, 說明] of projects) {
    projectIds.push(await insert('專案', { 名稱, 客戶: customerIds[c]!, 狀態, 預算, 截止日, 說明 }))
  }

  const tasks = [
    ['訪談產線主管', 0, true, 6], ['設計看板版面', 0, false, 16], ['串接機台資料', 0, false, 40],
    ['整理會員欄位', 1, false, 8], ['確認掛號規則', 2, false, 4], ['錄製示範課程', 3, true, 12],
    ['設定付款流程', 3, false, 20], ['撰寫保養手冊', 4, true, 10], ['盤點條碼格式', 5, false, 5],
  ] as const
  for (const [名稱, p, 完成, 工時] of tasks) await insert('工作', { 名稱, 專案: projectIds[p]!, 完成, 工時 })

  await call('POST', `${db}/tables/${encodeURIComponent('專案')}/views`, {
    name: '進行中，依截止日',
    config: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '進行中' }], sorts: [{ field: '截止日', desc: false }], hidden: ['說明'] },
  })
}
