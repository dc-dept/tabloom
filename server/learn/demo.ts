import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { DEMO, emptyConfig, type Row, type View } from '../../shared/types.ts'
import type { Auth } from '../account/auth.ts'
import { STORY, STORY_VIEWS } from './demoStory.ts'
import { Meta } from '../table/meta.ts'
import { localTime } from '../notify/teams.ts'

export interface App { app: Pick<FastifyInstance, 'inject'>; auth: Auth }
export type Call = <T>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => Promise<T>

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
 * 為某位使用者加入示範資料庫：客戶的要求、規格、工作單、測試到對外說法，互相連起來（demoStory.ts）。
 * 資料庫裡已經有表格時只加入連線，並回傳 false。
 */
export function addDemo(tabloom: App, settings: pg.Pool, url: string, connectionString: string, userId: string, fill: (call: Call, id: string, settings: pg.Pool) => Promise<void> = fillDemo): Promise<boolean> {
  return actAs(tabloom, url, userId, async (call) => {
    const target = new URL(connectionString)
    const { id } = await call<{ id: string }>('POST', '/databases', {
      name: '示範資料庫', host: target.hostname, port: Number(target.port || 5432), database: decodeURIComponent(target.pathname.slice(1)), schema: 'public',
      ssl: 'disable', username: decodeURIComponent(target.username), password: decodeURIComponent(target.password) || process.env.PGPASSWORD || '',
    })
    const { tables } = await call<{ tables: object[] }>('GET', `/databases/${id}/tables`)
    if (tables.length) return false
    await fill(call, id, settings)
    return true
  })
}

/** 在空的資料庫建立示範的表格、關聯、資料與現成畫面。today 是故事的第 0 天。 */
export async function fillDemo(call: Call, id: string, settings: pg.Pool, today = localTime(new Date(), process.env.TZ || 'Asia/Taipei').today) {
  const db = `/databases/${id}`, at = (table: string) => `${db}/tables/${encodeURIComponent(table)}`
  const text = (v: (typeof STORY)[number]['rows'][number][number]) =>
    v === null ? '' : typeof v === 'object' ? new Date(Date.parse(today) + v.day * 86_400_000).toISOString().slice(0, 10) : String(v)
  for (const t of STORY) {
    await call('POST', `${db}/tables`, { name: t.name, fields: t.fields })
    await call('POST', `${at(t.name)}/import`, { fields: t.fields.map((f) => f.name), rows: t.rows.map((r) => r.map(text)), check: false, timeZone: 'Asia/Taipei', file: '示範資料' })
    await call('PUT', `${at(t.name)}/notes`, { table: t.note, ...(t.notes && { fields: t.notes }) })
  }
  for (const t of STORY) {
    for (const [name, rollup] of Object.entries(t.rollups ?? {})) await call('PUT', `${at(t.name)}/rollups`, { name, rollup })
    for (const [field, fields] of Object.entries(t.lookups ?? {})) await call('PUT', `${at(t.name)}/fields/${encodeURIComponent(field)}/lookups`, { fields })
    for (const [field, colors] of Object.entries(t.colors ?? {})) await call('PUT', `${at(t.name)}/fields/${encodeURIComponent(field)}/look`, { colors })
    if (t.order) await call('PUT', `${at(t.name)}/layout`, { order: t.order })
  }
  // 記下哪幾筆是編造的，之後才分得出哪些是自己填的。
  const meta = new Meta(settings, id, ''), group = randomUUID()
  for (const t of STORY) {
    const { rows } = await call<{ rows: Row[] }>('POST', `${at(t.name)}/query`, { match: 'all', filters: [], sorts: [], search: '', limit: 500, offset: 0 })
    await meta.saveSample(t.name, { template: DEMO, group, ids: rows.map((r) => r.id!) })
  }
  const views = new Map<string, string>()
  for (const { table, kind, name, config } of STORY_VIEWS) {
    const tiles = config.tiles?.map((x) => ({ ...x, ...(x.view && { view: views.get(`${x.table}/${x.view}`)! }) }))
    // 檢視不會跟著表格的欄位順序，要自己帶，重要的欄位才在前面。
    const order = STORY.find((t) => t.name === table)!.order
    views.set(`${table}/${name}`, (await call<View>('POST', `${at(table)}/views`, { kind, name, config: { ...emptyConfig(), ...(order && { order }), ...config, ...(tiles && { tiles }) } })).id)
  }
}
