// 貼在表上的告示。
import { canKeep, type Clock, type Me } from '../../shared/types.ts'
import { SIGN_DAYS, SIGN_LENGTH, type SignInput } from '../../shared/row/sign.ts'
import { isDate } from '../ai/data.ts'
import { UserError } from '../errors.ts'
import { tableOid } from './trash.ts'
import { type TableParams, object, name, clock, checkClock } from '../formats.ts'
import type { Context } from '../editing.ts'

export const signRoutes = ({ app, fresh, load }: Context) => {
  const signable = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const table = cat.table((req.params as TableParams).table)
    if (!canKeep(table)) throw new UserError('只有可以修改、也看得到全部資料的人能貼告示。', 403)
    return { target, cat, table: table.name }
  }
  app.put<{ Params: TableParams; Body: SignInput & { clock: Clock } }>('/api/databases/:db/tables/:table/sign',
    { schema: { body: object({ text: { type: 'string', minLength: 1, maxLength: SIGN_LENGTH }, until: { type: 'string', maxLength: 10 }, instead: name, clock }, ['text', 'until', 'clock']) } },
    async (req) => {
      const { target, cat, table } = await signable(req)
      const { until, instead, clock: now } = req.body, text = req.body.text.trim()
      checkClock(now)
      if (!text) throw new UserError('請寫出要讓大家知道什麼。')
      if (!isDate(until)) throw new UserError('請選貼到哪一天。')
      // 今天是哪一天由伺服器依時區算，不相信畫面送來的。
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: now.timeZone, dateStyle: 'short' }).format(new Date())
      if (until < today) throw new UserError('這一天已經過了，請選今天或以後。')
      if (Date.parse(until) - Date.parse(today) > SIGN_DAYS * 86_400_000) throw new UserError('告示最久貼一年。一直都要讓大家知道的，請寫在「寫說明」。')
      if (instead === table) throw new UserError('請選另一張表。')
      if (instead !== undefined) cat.table(instead)
      await cat.meta.saveSign(table, await tableOid(target, cat, table), { text, until, instead }, now.timeZone)
      fresh.signed(req.params.db, table)
      return {}
    })
  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table/sign', async (req) => {
    const { cat, table } = await signable(req)
    await cat.meta.removeSign(table)
    fresh.signed(req.params.db, table)
    return {}
  })
}
