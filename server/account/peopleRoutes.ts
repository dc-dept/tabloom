// 找同事、名冊、使用者與群組。
import type { User } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { PEEK } from './groups.ts'
import type { Person } from '../../shared/account/people.ts'
import { object, name, list, id } from '../formats.ts'
import type { Context } from '../editing.ts'

export const peopleRoutes = ({ pool, app, staff, adminOnly, auth, handoff, groups, databases }: Context) => {
  // 打的字放在內容裡，不會留在網址與伺服器紀錄。
  app.post<{ Body: { q: string } }>('/api/people/search', { schema: { body: object({ q: name }, ['q']) } }, async (req) => { await staff.allow(req.me!); return staff.search(req.body.q, req.me!.id) })
  app.post<{ Body: { items: string[] } }>('/api/people/find', { schema: { body: object({ items: list(name, 300) }, ['items']) } }, async (req) => { await staff.allow(req.me!, req.body.items.length); return staff.find(req.body.items, req.me!.id) })
  app.post<{ Body: { emails: string[] } }>('/api/people/names', { schema: { body: object({ emails: list(name, 2000) }, ['emails']) } }, async (req) => staff.names(req.me!, req.body.emails))
  app.get('/api/people/book', { preHandler: adminOnly }, async () => staff.book())
  const maybe = { type: ['string', 'null'], maxLength: 200 }
  app.post<{ Body: { people: Person[] } }>('/api/people/book', { bodyLimit: 8 * 1024 * 1024, preHandler: adminOnly, schema: { body: object({ people: list(object({ email: name, name: maybe, account: maybe, dept: maybe }, ['email', 'name', 'account', 'dept']), 20000) }, ['people']) } },
    async (req) => { await staff.fill(req.body.people); return {} })
  app.delete('/api/people/book', { preHandler: adminOnly }, async () => { await staff.clear(); return {} })

  app.get('/api/users', { preHandler: adminOnly }, async () =>
    (await pool.query<User>('select id::text, email, admin, active from tabloom.users order by email')).rows)

  app.post<{ Body: { email: string; admin: boolean } }>('/api/users/invite',
    { preHandler: adminOnly, schema: { body: object({ email: name, admin: { type: 'boolean' } }, ['email', 'admin']) } },
    async (req) => ({ existing: await auth.hasAccount(req.body.email), token: await auth.invite(req.body.email, req.body.admin) }))

  app.patch<{ Params: { id: string }; Body: { active?: boolean; admin?: boolean } }>('/api/users/:id',
    { preHandler: adminOnly, schema: { params: object({ id }, ['id']), body: object({ active: { type: 'boolean' }, admin: { type: 'boolean' } }, []) } },
    async (req) => {
      const { active, admin } = req.body
      if (req.params.id === req.me!.id) throw new UserError(active === undefined ? '不能更改自己是不是系統管理員，請另一位系統管理員操作。' : '不能停用自己的帳號。')
      if (admin !== undefined) await auth.setAdmin(req.params.id, admin)
      if (active !== undefined) await auth.setActive(req.params.id, active)
      return {}
    })

  app.get<{ Params: { id: string } }>('/api/users/:id/duties', { preHandler: adminOnly, schema: { params: object({ id }, ['id']) } }, async (req) => handoff.duties(req.params.id, req.me!.id))

  type GroupRequest = { Params: { id: string } }
  const groupParams = object({ id }, ['id'])
  // 分享時要選，所以登入的人都看得到有哪些群組；裡面有誰只給系統管理員，或已經分享給它的管理者。
  const groupCode = { type: 'string', maxLength: 40 }
  app.get('/api/groups', async (req) => groups.list(req.me!.admin))
  app.post<{ Body: { name: string; claim?: string; code?: string } }>('/api/groups', { preHandler: adminOnly, schema: { body: object({ name, claim: { type: 'string', minLength: 1, maxLength: 200 }, code: groupCode }, ['name']) } },
    async (req) => groups.create(req.body.name, req.body.claim ?? null, req.body.code))
  app.post<{ Body: { rows: { code: string; name: string }[] } }>('/api/groups/codes', { preHandler: adminOnly, schema: { body: object({ rows: { ...list(object({ code: groupCode, name }, ['code', 'name']), 2000), minItems: 1 } }, ['rows']) } },
    async (req) => { await groups.fill(req.body.rows); return {} })
  app.patch<GroupRequest & { Body: { name: string; code?: string } }>('/api/groups/:id', { preHandler: adminOnly, schema: { params: groupParams, body: object({ name, code: groupCode }, ['name']) } },
    async (req) => { await groups.rename(req.params.id, req.body.name, req.body.code); return {} })
  // 能分享的人先看一下這一組有誰；只給幾位，照看到的位數計次。
  app.get<GroupRequest>('/api/groups/:id/peek', { schema: { params: groupParams } }, async (req) => { await staff.allow(req.me!, PEEK); return groups.peek(req.params.id) })
  app.delete<GroupRequest>('/api/groups/:id', { preHandler: adminOnly, schema: { params: groupParams } },
    async (req) => { const leftover = await databases.endGroup(req.params.id); await groups.remove(req.params.id); return { leftover } })
  app.get<GroupRequest>('/api/groups/:id/people', { preHandler: adminOnly, schema: { params: groupParams } }, async (req) => groups.people(req.params.id))
  app.post<GroupRequest & { Body: { emails: string[] } }>('/api/groups/:id/people', { preHandler: adminOnly, schema: { params: groupParams, body: object({ emails: { ...list(name, 1000), minItems: 1 } }, ['emails']) } },
    async (req) => {
      await groups.open(req.params.id)
      const links: { email: string; token: string }[] = [], failed: string[] = [], users: string[] = []
      for (const raw of req.body.emails) {
        try {
          const { id: user, email, token } = await auth.colleague(raw, true)
          users.push(user)
          if (token) links.push({ email, token })
        } catch (e) {
          if (!(e instanceof UserError)) throw e
          failed.push(`${raw}：${e.message}`)
        }
      }
      await groups.add(req.params.id, users)
      void staff.met(req.body.emails)
      await databases.sync({})
      return { links, failed }
    })
  app.delete<{ Params: { id: string; user: string } }>('/api/groups/:id/people/:user', { preHandler: adminOnly, schema: { params: object({ id, user: id }, ['id', 'user']) } },
    async (req) => { await groups.manual(req.params.id); await groups.drop(req.params.id, req.params.user); await databases.sync({}); return {} })
}
