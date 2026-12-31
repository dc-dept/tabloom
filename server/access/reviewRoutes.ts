// 看起來不該還有的權限，以及權限的變動紀錄。
import type { AccessTodo, ReviewAnswer } from '../../shared/account/org.ts'
import { type Params, list, id, object, type EventsQuery, eventsQuery } from '../formats.ts'
import type { Context } from '../editing.ts'

export const reviewRoutes = ({ app, databases, reviews, org }: Context) => {
  // 先整理到最新，剛到期的才看得到。
  app.get('/api/access/whom', async (req) => { await databases.expire(req.me!.id); return reviews.whom(req.me!.id) })
  app.get('/api/access/todo', async (req): Promise<AccessTodo> => {
    const news = req.me!.admin ? await org.news({ reads: null, fields: [] }) : null
    return { reviews: await reviews.todo(req.me!.id), held: news?.held.reduce((n, h) => n + h.people.length, 0) ?? 0, renamed: news?.renamed.length ?? 0 }
  })
  app.get<Params>('/api/databases/:db/review', async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return reviews.read(req.params.db) })
  const people = list(id, 2000)
  app.post<Params & { Body: ReviewAnswer }>('/api/databases/:db/review', { schema: { body: object({ keep: people, remove: people, follow: people, keepTeams: people, stopTeams: people }, ['keep', 'remove', 'follow', 'keepTeams', 'stopTeams']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return reviews.answer(req.params.db, req.me!.id, req.body)
  })
  app.get<Params & EventsQuery>('/api/databases/:db/access-events', { schema: eventsQuery }, async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return org.events(req.params.db, req.query) })
}
