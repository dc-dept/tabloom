// 資料庫連線、由誰負責、保留多久、停用與刪除。
import type { Credentials, Target } from './databases.ts'
import { UserError } from '../errors.ts'
import { SECRECY, type AboutInput, type DbState } from '../../shared/database/registry.ts'
import { object, name, connection, type Params, id, credentials } from '../formats.ts'
import type { Context } from '../editing.ts'

export const databaseRoutes = ({ playgroundDaily, ordering, provisioner, app, playground, databases, registrar }: Context) => {
  app.get('/api/databases', async (req) => {
    if (!playground) return databases.list(req.me!.id)
    await playground.join(req.me!)
    const shared = await playground.find(), all = await databases.list(req.me!.id)
    return all.map((d) => (d.id === shared?.id ? { ...d, playground: playgroundDaily ? 'daily' : 'manual' } : d))
  })
  app.post<{ Body: { name: string } & Target & Credentials }>('/api/databases',
    { schema: { body: object({ name, ...connection }, ['name', ...Object.keys(connection)]) } },
    async (req) => {
      if (ordering && !req.me!.admin) throw new UserError('這裡的資料庫由系統管理員配發，請按「申請資料庫」。', 403)
      const { name, username, password, ...target } = req.body
      const added = await databases.add(req.me!.id, name, target, { username, password })
      await registrar.log(added, 'add', req.me!.email)
      return added
    })

  app.patch<Params & { Body: { name: string } }>('/api/databases/:db', { schema: { body: object({ name }, ['name']) } },
    async (req) => { await databases.rename(req.params.db, req.me!.id, req.body.name); return {} })

  app.delete<Params>('/api/databases/:db', async (req) => {
    const { db } = req.params, me = req.me!
    const gone = await databases.isOwner(db, me.id) ? (await databases.list(me.id)).find((d) => d.id === db) : null
    // 帳號密碼只有 tabloom 知道，移除連線之後沒有人打得開。
    if (gone?.given) throw new UserError('這是配發的資料庫，移除連線之後沒有人打得開。不再需要時，請到「關於這個資料庫」停用。', 409)
    const leftover = await databases.remove(db, me.id)
    // 資料還在，但以後 tabloom 看不到它；留下位置，資料庫管理者才知道要去哪裡找。
    if (gone) await registrar.log(gone, 'remove', me.email, `${gone.host}:${gone.port}/${gone.database}/${gone.schema}`)
    return { leftover }
  })

  /** 自己負責的資料庫有哪些要決定；一打開就問，不必等管理員來催。 */
  app.get('/api/questions', async (req) => registrar.questions(req.me!.id, req.me!.admin))
  app.get<Params>('/api/databases/:db/about', async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    return registrar.about(req.params.db, req.me!.id)
  })
  const orNull = (values: string[]) => ({ type: ['string', 'null'], enum: [...values, null] })
  app.put<Params & { Body: AboutInput }>('/api/databases/:db/about', { schema: { body: object({
    dept: { type: 'string', maxLength: 60 }, purpose: { type: 'string', maxLength: 500 }, secrecy: orNull(Object.keys(SECRECY)), keep: orNull(['none', 'until', 'forever']),
    keepUntil: { type: ['string', 'null'], pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$' }, deputy: { ...id, type: ['string', 'null'] },
  }, ['dept', 'purpose', 'secrecy', 'keep', 'keepUntil', 'deputy']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.saveAbout(req.params.db, req.me!, req.body)
    return {}
  })
  app.post<Params>('/api/databases/:db/kept', async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.keep(req.params.db, req.me!)
    return {}
  })
  app.put<Params & { Body: { state: DbState; note: string; objections?: number } }>('/api/databases/:db/state', { schema: { body: object({
    state: { type: 'string', enum: ['active', 'readonly', 'archived'] }, note: { type: 'string', maxLength: 500 }, objections: { type: 'integer', minimum: 0 },
  }, ['state', 'note']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    return registrar.move(req.params.db, req.me!, req.body.state, req.body.note, req.body.objections)
  })
  /** 空白是收回。 */
  app.put<Params & { Body: { note: string } }>('/api/databases/:db/objection', { schema: { body: object({ note: { type: 'string', maxLength: 500 } }, ['note']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.object(req.params.db, req.me!.id, req.body.note)
    return {}
  })
  /** 刪除之前看清楚會刪掉哪些表。 */
  app.get<Params>('/api/databases/:db/data', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return { tables: (await databases.tableList(req.params.db, req.me!.id)).map((t) => t.name) }
  })
  app.delete<Params & { Body: { name: string; tables: string[] } }>('/api/databases/:db/data', { schema: { body: object({ name, tables: { type: 'array', items: { type: 'string' } } }, ['name', 'tables']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const place = provisioner && (await databases.list(req.me!.id)).find((d) => d.id === req.params.db && d.given)
    const done = await registrar.destroy(req.params.db, req.me!, req.body.name, req.body.tables)
    // 資料已經刪了；空的地方與帳號沒收回也不影響別人，留給資料庫管理者看。
    if (place) await provisioner!.discard(place).catch((e: Error) => console.error(`「${place.schema}」的資料已經刪除，但空的 schema 與帳號還在，請資料庫管理者處理：${e.message}`))
    return done
  })

  app.put<Params & { Body: Credentials }>('/api/databases/:db/credentials',
    { schema: { body: object(credentials, ['username', 'password']) } },
    async (req) => { await databases.setCredentials(req.params.db, req.me!.id, req.body); return {} })
}
