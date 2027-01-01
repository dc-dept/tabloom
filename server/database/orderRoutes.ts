// 依業務申請新的資料庫。
import type { Credentials, Target } from './databases.ts'
import { UserError } from '../errors.ts'
import { forEveryone, SECRECY } from '../../shared/database/registry.ts'
import { object, id, connection } from '../formats.ts'
import type { Context } from '../editing.ts'

export const orderRoutes = ({ ordering, provisioner, app, orders, adminOnly, databases, registrar }: Context) => {
  const orderParams = object({ id }, ['id'])
  app.get('/api/orders/mine', async (req) => orders.mine(req.me!.id))
  app.post('/api/orders', { schema: { body: object({ dept: { type: 'string', maxLength: 60 }, name: { type: 'string', maxLength: 60 }, purpose: { type: 'string', maxLength: 500 }, secrecy: { type: ['string', 'null'], enum: [...Object.keys(SECRECY), null] } }, ['dept', 'name', 'purpose', 'secrecy']) } },
    async (req) => {
      if (!ordering) throw new UserError('這裡不用申請，可以自己加入資料庫。', 409)
      await orders.ask(req.me!.id, req.body)
      return {}
    })
  app.delete('/api/orders/:id', { schema: { params: orderParams } }, async (req) => { await orders.drop(req.me!.id, req.params.id); return {} })
  app.get('/api/orders', { preHandler: adminOnly }, async () => ({ auto: provisioner !== null, orders: await orders.list() }))
  app.post('/api/orders/:id/approve',
    { preHandler: adminOnly, schema: { params: orderParams, body: object({ connection: object(connection, Object.keys(connection)) }, []) } },
    async (req) => {
      const by = req.me!
      await orders.approve(req.params.id, by.id, async (order) => {
        const give = async (target: Target, credentials: Credentials) => {
          const added = await databases.add(order.user, order.name, target, credentials, true)
          await registrar.log(added, 'give', by.email, `給 ${order.email}`)
          // 申請時說是公開或內部的，一開始就給全公司看（只能看）；新建的表仍然先是草稿。
          if (forEveryone(order.secrecy)) await databases.shareEveryone(added.id, order.user).catch((e: Error) => console.error(`「${order.name}」沒有分享給全公司：${e.message}`))
          return added
        }
        if (!provisioner) {
          if (!req.body.connection) throw new UserError('請填寫要配發的資料庫連線。')
          const { username, password, ...target } = req.body.connection
          return give(target, { username, password })
        }
        const made = await provisioner.create(order)
        try { return await give(made.target, made.credentials) } catch (e) {
          await provisioner.discard({ ...made.target, username: made.credentials.username }).catch((left: Error) => console.error(`「${made.target.schema}」沒有加入 tabloom，也收不回來，請資料庫管理者刪除：${left.message}`))
          throw e
        }
      })
      return {}
    })
  app.post('/api/orders/:id/refuse', { preHandler: adminOnly, schema: { params: orderParams, body: object({ reply: { type: 'string', maxLength: 500 } }, ['reply']) } },
    async (req) => { await orders.refuse(req.params.id, req.me!.id, req.body.reply.trim()); return {} })
}
