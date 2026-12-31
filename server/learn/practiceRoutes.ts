// 動手練習。
import type { Clock, GateConfig } from '../../shared/types.ts'
import * as practice from './practice.ts'
import { Catalog } from '../table/catalog.ts'
import { syncGates } from '../access/gates.ts'
import { buildTemplate } from './templates.ts'
import { LEVELS, startAt, type Practice } from '../../shared/learn/practice.ts'
import { type DbRequest, type Params, object, clock, checkClock } from '../formats.ts'
import type { Context } from '../editing.ts'

export const practiceRoutes = ({ pool, proposals, app, history, pictures, files, load, isManager, owner, create, useTimeZone, write, alter }: Context) => {
  const practiced = async (req: DbRequest): Promise<Practice> => {
    const { target, cat } = await load(req)
    return practice.look(pool, target, cat, req.me!.id, await isManager(req),
      async (table, row, values, expect) => { await proposals.add(target, cat, [{ table, action: 'edit', row, values, expect }], { ...owner(req), user: null }) })
  }
  app.get<Params>('/api/databases/:db/practice', practiced)
  /** 開始一關，或把這一關重來：自己練習的表格整組換新。 */
  app.post<Params & { Body: { level: number; clock: Clock } }>('/api/databases/:db/practice',
    { schema: { body: object({ level: { type: 'integer', minimum: 1, maximum: LEVELS.length }, clock }, ['level', 'clock']) } }, async (req) => {
      const { level, clock: now } = req.body
      checkClock(now)
      const setup = practice.setupOf(level), manager = await isManager(req)
      const table = await create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, now.timeZone)
        await practice.clear(tx, () => Catalog.load(tx, cat.schema, cat.meta), (p) => p.user === req.me!.id)
        const { names, details } = await buildTemplate(tx, await Catalog.load(tx, cat.schema, cat.meta), setup, now, req.me!.email, history, owner(req), false, pictures, files, req.me!.id)
        // 這幾欄別人改要先問過；只有管理者設得了。
        const { gate } = practice, held = names.get(gate.table)
        if (level === gate.level && held && manager) {
          await cat.meta.db.query('insert into tabloom.gates values ($1, $2, $3)', [req.params.db, held, { fields: gate.fields, add: false, del: false, only: null, people: [] } satisfies GateConfig])
          await syncGates(tx, cat.meta.db, req.params.db, cat.schema)
        }
        return { result: names.get(startAt(level) ?? '') ?? null, name: [...names.values(), ...details] }
      })
      await practice.begin(pool, req.me!.id, req.params.db, level, now.today)
      return { table, practice: await practiced(req) }
    })
  /** 要復原卻已經沒有紀錄了：退回上一步再做一次。 */
  app.put<Params>('/api/databases/:db/practice', async (req) => {
    await write(req, (tx, cat) => practice.redo(pool, tx, cat, req.me!.id))
    return practiced(req)
  })
  /** 練完了：清掉練習的表格，過了哪幾關仍然記得。 */
  app.delete<Params>('/api/databases/:db/practice', async (req) => {
    await alter(req, () => {}, (tx, cat) => practice.clear(tx, () => Catalog.load(tx, cat.schema, cat.meta), (p) => p.user === req.me!.id))
    await practice.stop(pool, req.me!.id)
    return practiced(req)
  })
}
