// 用一句話問資料、找遍每張表與語音，只會讀取。
import type { Clock, SavedQuestion } from '../../shared/types.ts'
import { ask, type AskRequest } from './ask.ts'
import { VOICE_BYTES, voiceReader } from './voice.ts'
import { queryInput, type DataQuery } from '../ai/data.ts'
import { findEverywhere, narrow } from '../row/find.ts'
import { UserError } from '../errors.ts'
import * as rows from '../row/rows.ts'
import { careOf } from '../care/care.ts'
import { answerOf, BROKEN_ANSWER } from './answer.ts'
import { readAnswer } from '../ai/source.ts'
import { tableOid } from '../row/trash.ts'
import { type TableParams, object, type Params, match, filters, str, clock, name, askPlan } from '../formats.ts'
import type { Context } from '../editing.ts'

export const askRoutes = ({ pool, ai, voice, app, idle, prefs, load, rowLink, viewer, owner }: Context) => {
  /** 打開 AI 附的連結：用打開的人自己的權限重新查一次。看不到的欄位和沒有這一欄，說法一樣。 */
  const asQuery = queryInput(100, true)
  app.post<{ Params: TableParams; Body: { code: string } }>('/api/databases/:db/tables/:table/answer', { schema: { body: object({ code: { type: 'string', maxLength: 4000 } }, ['code']) } }, async (req) => {
    const { db } = req.params, { target, cat } = await load(req), table = cat.table(req.params.table), q = readAnswer(req.body.code)
    if (q === null || !req.compileValidationSchema(asQuery)(q)) throw new UserError(BROKEN_ANSWER, 404)
    return answerOf({ db: target, cat, link: rowLink(db), care: (t) => careOf(pool, target, cat, t, { database: db, user: req.me!.id }) }, table, q as DataQuery)
  })

  app.post<Params & { Body: { text: string; near?: boolean } }>('/api/databases/:db/find', { schema: { body: object({ text: { type: 'string', maxLength: 200 }, near: { type: 'boolean' } }, ['text']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      // 還在打字時，前一次的搜尋已經沒有人要看了。
      const result = await findEverywhere(target, cat, req.body.text, !!req.body.near, () => reply.raw.destroyed)
      // 答案常常直接寫在找到的那幾筆，不必再打開。
      for (const t of result.tables) idle.opened(req.params.db, t.table, req.me!.id)
      return result
    })

  app.post<{ Params: TableParams; Body: Pick<rows.RowQuery, 'match' | 'filters' | 'search'> & { clock?: Clock } }>('/api/databases/:db/tables/:table/narrow',
    { schema: { body: object({ match, filters, search: str, clock }, ['match', 'filters', 'search']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return narrow(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<Params & { Body: AskRequest }>('/api/databases/:db/ask',
    { schema: { body: object({ question: { type: 'string', maxLength: 500 }, table: name, plan: askPlan, limit: { type: 'integer', minimum: 1, maximum: 500 }, clock }, ['question']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const answer = await ask(target, cat, req.body, viewer(req, req.body.clock), ai)
      if (answer.table !== null) idle.opened(req.params.db, answer.table, req.me!.id)
      return answer
    })

  // 說的話轉成文字；要改什麼由畫面照字面判斷，再用本人的權限存。
  const listen = voice && voiceReader(voice)
  app.post<Params & { Body: { data: string; hint?: string } }>('/api/databases/:db/voice',
    { bodyLimit: Math.ceil(VOICE_BYTES * 4 / 3) + 4096, schema: { body: object({ data: { type: 'string' }, hint: { type: 'string', maxLength: 500 } }, ['data']) } },
    async (req) => {
      if (!listen) throw new UserError('這裡沒有設定語音辨識，請用打字的。', 404)
      await load(req)
      return { text: await listen(req.me!.id, req.body.data, req.body.hint ?? '') }
    })

  // 常問的問題，只有本人看得到。
  app.get<Params>('/api/databases/:db/questions', async (req) => {
    const { target, cat } = await load(req)
    return prefs.questions(target, cat, owner(req))
  })
  app.put<Params & { Body: SavedQuestion & { on: boolean } }>('/api/databases/:db/questions', { schema: { body: object({ table: name, text: { type: 'string', minLength: 1, maxLength: 500 }, on: { type: 'boolean' } }, ['table', 'text', 'on']) } }, async (req) => {
    const { target, cat } = await load(req)
    await prefs.keepQuestion(await tableOid(target, cat, cat.table(req.body.table)), owner(req), req.body.text, req.body.on)
    return {}
  })
}
