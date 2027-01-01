// 個人金鑰：本人建立、確認與復原；都要登入，金鑰自己不能用。
import type { MyAi, KeySettings } from '../../shared/types.ts'
import { tableNames } from './assistant.ts'
import { aiState, isAuto, saveAi, setAuto } from './aiAccess.ts'
import { UserError } from '../errors.ts'
import { object, name, list, type DbRequest, days, accountParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const keyRoutes = ({ pool, platform, app, memberKeys, prefs, databases, load, canCreate, owner }: Context) => {
  /** AI 和本人看到的一樣時，只有要不要用，沒有範圍可以選。 */
  const byChoice = () => { if (platform?.sameAccess) throw new UserError('AI 看得到的和你一樣，不用再選表格。', 409) }
  const togetherOnly = () => { if (!platform?.sameAccess) throw new UserError('這裡沒有這項設定。', 404) }
  /** 讓 AI 直接寫入：平台的 AI 分不出是哪一個，所以要站台另外准許。 */
  const canAuto = !platform || platform.autoWrite
  const mayAuto = (on: boolean | undefined) => { if (on && !canAuto) throw new UserError('這裡不能讓 AI 直接寫入。', 403) }
  app.get('/api/me/ai', async (req): Promise<MyAi> => {
    togetherOnly()
    const { id } = req.me!, state = await aiState(pool, id), key = state === 'before' ? await memberKeys.useOf(id) : null
    const asked = await prefs.lately(id), names = new Map<string, ReadonlyMap<string, string>>(), called = new Map((await databases.list(id)).map((d) => [d.id, d.name]))
    // 現在看不到的表格不列出名稱。
    for (const db of new Set([...asked.map((a) => a.database), ...(key ? [key.database] : [])])) if (called.has(db)) await load({ params: { db }, me: req.me }).then(async ({ target, cat }) => { names.set(db, await tableNames(target, cat)) }).catch((e: unknown) => { if (!(e instanceof UserError)) console.error(e) })
    return { state, auto: canAuto && await isAuto(pool, id, 'platform'), canAuto, chosen: key ? { database: called.get(key.database) ?? '', tables: [...key.tables!].flatMap((o) => names.get(key.database)?.get(o) ?? []) } : null,
      recent: asked.flatMap(({ database, oid, at }) => { const table = names.get(database)?.get(oid); return table === undefined ? [] : [{ database: called.get(database)!, table, at }] }) }
  })
  app.put('/api/me/ai', { schema: { body: object({ on: { type: 'boolean' }, auto: { type: 'boolean' } }, ['on']) } }, async (req) => { togetherOnly(); mayAuto(req.body.auto); await saveAi(pool, req.me!.id, req.body.on ? 'same' : 'off'); if (!req.body.on || req.body.auto !== undefined) await setAuto(pool, req.me!.id, 'platform', req.body.on && !!req.body.auto); if (!req.body.on) await memberKeys.dropPlatform(req.me!.id); return {} })

  const settings = { name, tables: list(name, 1000), write: { type: 'boolean' }, create: { type: 'boolean' }, auto: { type: 'boolean' } }
  /** 選的表格要是本人看得到的，要建表也要本人能建。 */
  const chosen = async (req: DbRequest, body: KeySettings) => {
    const { target, cat, access } = await load(req)
    if (body.create && !await canCreate(target, cat, access)) throw new UserError('你不能建立新表，所以金鑰也不能。', 403)
    if (body.write && !body.create && !body.tables.some((name) => { const { can } = cat.table(name); return can.insert || can.update })) throw new UserError('選的表格你自己只能檢視，所以金鑰也不能新增與修改。', 403)
    const oids = new Map([...await tableNames(target, cat)].map(([oid, name]) => [name, oid]))
    return [...new Set(body.tables)].map((name) => oids.get(cat.table(name).name)!)
  }

  app.get('/api/databases/:db/my-keys', async (req) => {
    const { target, cat, access } = await load(req)
    const names = await tableNames(target, cat)
    return { keys: await memberKeys.list(req.params.db, req.me!.id, names), changes: (await memberKeys.changes(owner(req), names)).map(({ payload: _, ...c }) => c), canCreate: await canCreate(target, cat, access), canAuto }
  })
  app.post('/api/databases/:db/my-keys', { schema: { body: object({ ...settings, days }, ['name', 'tables', 'write', 'create', 'days']) } },
    async (req) => {
      byChoice(); mayAuto(req.body.auto)
      const oids = await chosen(req, req.body)
      if (!platform) return memberKeys.add(owner(req), req.body, oids, req.body.days)
      await memberKeys.replace(owner(req), req.body, oids, req.body.days)
      return {}
    })
  app.put('/api/databases/:db/my-keys/:id', { schema: { ...accountParams.schema, body: object(settings, ['name', 'tables', 'write', 'create']) } },
    async (req) => { byChoice(); mayAuto(req.body.auto); await memberKeys.change(owner(req), req.params.id, req.body, await chosen(req, req.body)); return {} })
  app.post('/api/databases/:db/my-keys/:id/token', { schema: { ...accountParams.schema, body: object({ days }, ['days']) } },
    async (req) => { byChoice(); await load(req); return memberKeys.renew(owner(req), req.params.id, req.body.days) })
  app.delete('/api/databases/:db/my-keys/:id', accountParams,
    async (req) => { await load(req); await memberKeys.remove(req.params.db, req.me!.id, req.params.id); return {} })

  app.get('/api/databases/:db/member-keys', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return memberKeys.list(req.params.db, null, await tableNames(target, cat))
  })
  app.delete('/api/databases/:db/member-keys/:id', accountParams, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await memberKeys.remove(req.params.db, null, req.params.id)
    return {}
  })
}
