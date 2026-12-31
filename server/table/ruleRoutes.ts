// 避免重複與撞期。
import { ruleFields, type NewRule, type RuleCheck } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { checkRule, createRule, dropRule } from './rules.ts'
import { type TableParams, newRule } from '../formats.ts'
import type { Context } from '../editing.ts'

export const ruleRoutes = ({ app, load, alter, own }: Context) => {
  app.post<{ Params: TableParams; Body: NewRule }>('/api/databases/:db/tables/:table/rules/check', { schema: { body: newRule } },
    async (req): Promise<RuleCheck> => {
      const { target, cat } = await load(req)
      return checkRule(target, cat, cat.table(req.params.table), req.body)
    })

  // 改一條規則：新的檢查過才換掉舊的，不符合時舊的照樣在擋。
  app.put<{ Params: TableParams & { rule: string }; Body: NewRule }>('/api/databases/:db/tables/:table/rules/:rule', { schema: { body: newRule } },
    (req) => alter(req, (mine) => {
      const table = own(req, mine)
      if (!table.rules.some((r) => r.name === req.params.rule)) throw new UserError('這條規則已經移除，或用到你看不到的欄位。', 404)
      for (const f of ruleFields(req.body)) mine.field(table, f)
    }, async (tx, cat) => { await createRule(tx, cat, cat.table(req.params.table), req.body, req.params.rule); return {} }))

  app.post<{ Params: TableParams; Body: NewRule }>('/api/databases/:db/tables/:table/rules', { schema: { body: newRule } },
    (req) => alter(req, (mine) => { const table = own(req, mine); for (const f of ruleFields(req.body)) mine.field(table, f) }, async (tx, cat) => { await createRule(tx, cat, cat.table(req.params.table), req.body); return {} }))

  app.delete<{ Params: TableParams & { rule: string } }>('/api/databases/:db/tables/:table/rules/:rule',
    (req) => alter(req, (mine) => { if (!own(req, mine).rules.some((r) => r.name === req.params.rule)) throw new UserError('這條規則已經移除，或用到你看不到的欄位。', 404) }, async (tx, cat) => { await dropRule(tx, cat, cat.table(req.params.table), req.params.rule); return {} }))
}
