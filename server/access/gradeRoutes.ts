// 系統覺得敏感的欄位，由表的負責人決定要不要收起來。規則在 grades.ts。
import type { Context } from '../editing.ts'
import { name, object } from '../formats.ts'
import { createGrades } from './grades.ts'

export const gradeRoutes = (context: Context) => {
  const { app } = context, { grades } = createGrades(context)
  app.get('/api/databases/:db/tables/:table/grades', (req) => grades.asks(req, req.params.table))
  const levels = { type: 'object', minProperties: 1, maxProperties: 2000, propertyNames: name, additionalProperties: { type: 'string', enum: ['open', 'mask', 'hide'] } }
  app.put('/api/databases/:db/tables/:table/grades', { schema: { body: object({ levels }, ['levels']) } },
    (req) => grades.decide(req, req.params.table, req.body.levels))
}
