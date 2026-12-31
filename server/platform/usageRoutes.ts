// 使用狀況、這台機器的狀況，以及全部資料庫的總覽。
import { hostBackup, hostProblems } from './host.ts'
import { POLICY, type Policy } from '../../shared/database/registry.ts'
import type { UsageItem } from '../../shared/platform/usage.ts'
import { object, list, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const usageRoutes = ({ hostFile, backup, app, usage, adminOnly, registrar }: Context) => {
  const count = (maximum: number) => ({ type: 'integer', minimum: 0, maximum })
  app.post<{ Body: { items: UsageItem[] } }>('/api/usage',
    { schema: { body: object({ items: list(object({ event: name, n: count(1000), seconds: count(3600) }, ['event', 'n', 'seconds'])) }, ['items']) } },
    async (req) => { usage.report(req.me!.id, req.body.items); return {} })

  app.get('/api/usage', { preHandler: adminOnly }, async () => usage.read())
  app.get('/api/host', { preHandler: adminOnly }, () => hostProblems(hostFile))

  // 平台總覽：只有管理用的資訊，看不到表格名稱與內容。
  app.get('/api/registry', { preHandler: adminOnly }, async () =>
    registrar.read(await hostBackup(hostFile) ?? { by: backup ? 'screen' : 'service', last: null, failed: false, drill: null }))
  app.post('/api/registry/check', { preHandler: adminOnly }, async () => { await registrar.check(); return {} })
  app.put<{ Body: Policy }>('/api/registry/policy', { preHandler: adminOnly, schema: { body: object(Object.fromEntries(Object.keys(POLICY).map((k) => [k, { type: 'integer', minimum: 1, maximum: 3650 }])), Object.keys(POLICY)) } },
    async (req) => { await registrar.setPolicy(req.body, req.me!.email); return {} })
  app.post<{ Body: { note: string } }>('/api/registry/drill', { preHandler: adminOnly, schema: { body: object({ note: { type: 'string', maxLength: 500 } }, ['note']) } },
    async (req) => { await registrar.log(null, 'drill', req.me!.email, req.body.note.trim()); return {} })
}
