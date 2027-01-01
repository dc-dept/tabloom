// 系統覺得敏感的欄位，由表的負責人決定要不要收起來。規則在 grades.ts。
import type { Context } from '../editing.ts'
import { name, object } from '../formats.ts'
import { TOPICS } from '../../shared/database/grade.ts'
import { createGrades, readPolicy, savePolicy } from './grades.ts'
import { createWhy } from './why.ts'

export const gradeRoutes = (context: Context) => {
  const { app, pool, adminOnly } = context, { grades } = createGrades(context), { why } = createWhy(context)
  app.get('/api/databases/:db/tables/:table/grades', (req) => grades.asks(req, req.params.table))
  const levels = { type: 'object', minProperties: 1, maxProperties: 2000, propertyNames: name, additionalProperties: { type: 'string', enum: ['open', 'mask', 'hide'] } }
  app.put('/api/databases/:db/tables/:table/grades', { schema: { body: object({ levels }, ['levels']) } },
    (req) => grades.decide(req, req.params.table, req.body.levels))

  // 全公司的原則只影響之後的建議；負責人決定過的不會被蓋掉。
  app.get('/api/grade-policy', { preHandler: adminOnly }, () => readPolicy(pool))
  const word = object({ word: { type: 'string', minLength: 1, maxLength: 30 }, level: { type: 'string', enum: ['open', 'mask', 'hide'] } }, ['word', 'level'])
  const policy = object({ topics: { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'string', enum: Object.keys(TOPICS) } }, words: { type: 'array', maxItems: 200, items: word } }, ['topics', 'words'])
  app.put('/api/grade-policy', { preHandler: adminOnly, schema: { body: policy } }, (req) => savePolicy(pool, req.body, req.me!.id))

  // 有人說看不到：照實際判斷的順序說出是哪一條。
  app.post('/api/databases/:db/tables/:table/why', { schema: { body: object({ who: { type: 'string', minLength: 1, maxLength: 200 } }, ['who']) } },
    (req) => why(req, req.params.table, req.body.who))
}
