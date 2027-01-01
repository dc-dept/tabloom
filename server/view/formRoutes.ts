// 開放給每個人填的表單。
import { Catalog } from '../table/catalog.ts'
import { transaction } from '../db.ts'
import { UserError } from '../errors.ts'
import { limitedIn } from '../access/everyone.ts'
import { agree, checkAnswers, checkOptions, onlyAgreed, hideReason, NO_FORM, openForm, openQuestions, SendLimit, sheetOf } from './forms.ts'
import * as rows from '../row/rows.ts'
import { viewParams, object, name, values, type DatabaseParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const formRoutes = ({ pool, app, databases, metaOf, idle, tryHeld, history, fresh, registrar, load, viewMeta, propose, owner, automate, sharing }: Context) => {
  /** 沒受邀的人也能填，所以由管理者開放；全公司本來就看得到的表，負責人也可以。 */
  app.put('/api/databases/:db/views/:id/anyone',
    { schema: { params: viewParams, body: object({ anyone: { type: 'boolean' } }, ['anyone']) } }, async (req) => {
      const { target } = await load(req)
      const { meta, cat, table, saved } = await viewMeta(req)
      const by = await sharing.publisher(req, [table.name], { content: false })
      if (!req.body.anyone) { await meta.setAnyone(req.params.id, null); return {} }
      const kind = table.views.find((v) => v.id === req.params.id)?.kind
      if (table.draft) throw new UserError(`「${table.name}」還是草稿，變成正式之後才能開放給大家填。`, 409)
      if (kind !== 'form' || !saved.form) throw new UserError('只有表單可以開放給大家填。')
      const { asked, problem, drop, leaks } = await openQuestions(target, cat, table, saved)
      if (problem) return { problem: `還不能開放。${problem}`, drop }
      if (by === 'keeper') await meta.setKeeper(req.params.id, 'anyone', true)
      await meta.setAnyone(req.params.id, agree(asked, leaks))
      if (by === 'manager') await meta.setKeeper(req.params.id, 'anyone', false)
      return {}
    })

  /** 用管理者的帳號打開；填的人不必是成員，也不會因此變成成員。 */
  const guestForm = async ({ db, id }: { db: string; id: string }) => {
    const view = await openForm(pool, db, id)
    const manager = await databases.manager(db).catch(() => { throw new UserError(NO_FORM, 404) })
    if (manager.frozen) throw new UserError('這份表單已經停用，不能再填。有問題請找給你連結的人。', 409)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)).catch(() => { throw new UserError('現在連不上存放資料的地方，請稍後再試。', 503) })
    const table = cat.tables.find((t) => t.name === view.table_name)
    if (!table) throw new UserError(NO_FORM, 404)
    if (table.draft) throw new UserError('這份表單正在整理，暫時不能填。有問題請找給你連結的人。', 409)
    if (table.archived) throw new UserError('這份表單已經停用，不能再填。有問題請找給你連結的人。', 409)
    // 負責人開放的，有人後來只看得到一部分時就先停下來；填的人不必是成員，所以不看這個。
    if (view.config.keeper?.anyone && await limitedIn(cat, [table.name]) !== null) throw new UserError('這份表單暫時不能填，請告訴給你連結的人。', 409)
    const all = await openQuestions(manager.pool, cat, table, view.config)
    const asked = onlyAgreed(all.asked, view.config.anyone!)
    // 同意過的題目後來有了會洩漏的規定，或少了一定要填的，就先停下來，不說是哪一題。
    if (!asked || asked.some(all.leaks)) throw new UserError('這份表單暫時不能填，請告訴給你連結的人。', 409)
    return { view, manager, cat, table, asked }
  }
  const sendLimit = new SendLimit()
  /** 連結少貼或多貼了幾個字，也說打不開，不說格式不對。 */
  const anyLink = object({ db: name, id: name }, ['db', 'id'])
  app.get('/api/databases/:db/forms/:id', { schema: { params: anyLink } }, async (req) => {
    const { view, asked, table } = await guestForm(req.params)
    idle.opened(req.params.db, table.name, req.me!.id)
    return sheetOf(view.name, view.config, asked)
  })
  app.post('/api/databases/:db/forms/:id',
    { bodyLimit: 200 * 1024, schema: { params: anyLink, body: object({ values }, ['values']) } }, async (req) => {
      const { view, manager, cat, table, asked } = await guestForm(req.params)
      const answers = checkAnswers(asked, view.config, req.body.values)
      checkOptions(asked, answers)
      sendLimit.check(req.me!.id)
      // 填的人不是同意的人時，先送給負責人；試寫一次，格式不對的馬上說。
      const mine = (await Catalog.load(manager.pool, manager.schema, metaOf(pool, req.params.db, req.me!.id))).tables.find((t) => t.name === table.name)
      if (mine && rows.holdsAdd(mine)) {
        cat.held = [{ table, action: 'add', values: answers, expect: {} }]
        try {
          await tryHeld((req.params as DatabaseParams).db, cat.held)
          await propose(req, manager.pool, cat)
        } catch (e) { req.log.warn(e); throw hideReason(e) }
        return { proposed: 1 }
      }
      let logged: string[] = [], made = ''
      try {
        await transaction(manager.pool, async (tx) => {
          const row = await rows.insertRow(tx, cat, table, answers)
          // 紀錄上寫的是填的人，不是管理者。
          logged = await history.save(tx, cat, table, [{ id: row.id!, action: 'insert' }], owner(req))
          made = row.id!
        })
      } catch (e) {
        await history.forget(logged)
        req.log.warn(e)
        throw hideReason(e)
      }
      fresh.touch(req.params.db)
      registrar.opened(req.params.db, null, '', true)
      // 填的人看不到表格，所以不說做了什麼。
      await automate(req, null, [{ table: table.name, log: [{ id: made, action: 'insert' }] }])
      return {}
    })
}
