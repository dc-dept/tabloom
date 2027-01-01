// 每個人在網頁上管理自己教 AI 的步驟。沒有一個能看到或改到別人的；同事分享的只讀得到他分享的那一份。
import { MAX_NAME, MAX_PEOPLE, MAX_STEPS, MAX_WHEN } from '../../shared/ai/skills.ts'
import type { Context } from '../editing.ts'
import { id, list, name, object, type DbRequest } from '../formats.ts'

const text = { name: { type: 'string', maxLength: MAX_NAME * 2 }, when: { type: 'string', maxLength: MAX_WHEN * 2 }, steps: { type: 'string', maxLength: MAX_STEPS * 2 } }
const one = { params: object({ db: name, id }, ['db', 'id']) }, count = { type: 'integer', minimum: 0, maximum: 1_000_000 }

export const skillRoutes = ({ app, skills, databases, tellPeople, home }: Context) => {
  const at = async (req: DbRequest) => {
    const { db: database } = req.params as { db: string }, user = req.me!.id
    await databases.requireMember(database, user)
    return { database, user }
  }
  app.get('/api/databases/:db/skills', async (req) => ({ skills: await skills.list(await at(req)) }))
  app.post('/api/databases/:db/skills', { schema: { body: object(text, ['name', 'when', 'steps']) } }, async (req) => ({ id: await skills.add(await at(req), req.body) }))
  app.get('/api/databases/:db/skills/:id', { schema: one }, async (req) => skills.detail(await at(req), req.params.id))
  app.put('/api/databases/:db/skills/:id', { schema: { ...one, body: object({ base: count, ...text }, ['base', 'name', 'when', 'steps']) } }, async (req) => { const { base, ...to } = req.body; await skills.change(await at(req), req.params.id, base, to); return {} })
  app.patch('/api/databases/:db/skills/:id', { schema: { ...one, body: object({ state: { type: 'string', enum: ['trial', 'on', 'off'] } }, ['state']) } }, async (req) => { await skills.turn(await at(req), req.params.id, req.body.state); return {} })
  app.delete('/api/databases/:db/skills/:id', { schema: one }, async (req) => { await skills.remove(await at(req), req.params.id); return {} })
  app.post('/api/databases/:db/skills/:id/restore', { schema: one }, async (req) => { await skills.restore(await at(req), req.params.id); return {} })
  app.delete('/api/databases/:db/skills/:id/draft', { schema: one }, async (req) => { await skills.refuse(await at(req), req.params.id); return {} })
  app.put('/api/databases/:db/skills/:id/readers', { schema: { ...one, body: object({ emails: list({ type: 'string', maxLength: 320 }, MAX_PEOPLE) }, ['emails']) } }, async (req) => {
    const seat = await at(req), { name: what, added } = await skills.share(seat, req.params.id, req.body.emails)
    // 信寄不出去時，他打開 tabloom 也看得到，不必等。
    void tellPeople(seat.database, added, { title: `${req.me!.email.split('@')[0]} 分享「${what}」的步驟給你的 AI`, lines: [{ text: '看過步驟、按「加入」，你的 AI 才會照著做。它只用你自己的權限。' }], link: { text: '看步驟', url: `${home}#${encodeURIComponent(seat.database)}?skills=${req.params.id}` } }).catch((e: Error) => console.error(`沒有寄出分享步驟的通知：${e.message}`))
    return {}
  })
  app.post('/api/databases/:db/skills/:id/join', { schema: { ...one, body: object({ n: count }, ['n']) } }, async (req) => { await skills.join(await at(req), req.params.id, req.body.n); return {} })
  app.post('/api/databases/:db/skills/:id/copy', { schema: one }, async (req) => ({ id: await skills.copy(await at(req), req.params.id) }))
}
