// 把一欄標成機密：同事照原本的權限看得到，其他系統與 AI 一律拿不到。
import type { Sealing } from '../../shared/access/api.ts'
import { Catalog } from '../table/catalog.ts'
import { ACCOUNT } from '../table/meta.ts'
import { restructure, transaction } from '../db.ts'
import { UserError } from '../errors.ts'
import { object, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'
import { approversOf, tableKeepers } from './gates.ts'
import { checkSealable, sealAccounts } from './sealing.ts'

export const sealRoutes = ({ pool, app, databases, load, metaOf }: Context) => {
  /** 和「這張表有多重要」一樣，由這張表的負責人或資料庫的管理者決定。回傳他是不是管理者。
   * 取消等於讓資料離開，所以只有能決定這張表給誰看的人（tableKeepers）可以；自己把自己設成負責人的不行。 */
  const requireLead = async (db: string, table: string, me: string, lifting: boolean) => {
    const manager = await databases.owner(db) === me
    if (lifting && !manager && (await tableKeepers(pool, db)).get(table)?.user !== me) throw new UserError('只有能決定這張表給誰看的人，才能讓這一欄給其他系統。', 403)
    if (!(await approversOf(pool, db, table)).some((a) => a.keeper && a.user === me)) throw new UserError('只有這張表的負責人和資料庫的管理者能決定哪一欄不給其他系統。', 403)
    return manager
  }
  type Req = DbRequest & { params: { db: string; table: string; field: string } }
  const at = async (req: Req) => {
    const { cat } = await load(req), table = cat.table(req.params.table), field = cat.field(table, req.params.field)
    const whole = await requireLead(req.params.db, table.name, req.me!.id, !!field.sealed)
    checkSealable(cat, table, field)
    return { table, field, whole }
  }

  app.get('/api/databases/:db/tables/:table/fields/:field/sealed', async (req): Promise<Sealing> => {
    const { table, field, whole } = await at(req), { db } = req.params
    // 假設已經標了，看還有哪些會跟著變成機密；只說他看得到的。
    const { target, cat: was } = await load(req), meta = metaOf(pool, db, req.me!.id), known = new Set(was.tables.flatMap((t) => t.fields.flatMap((f) => (f.sealed ? [JSON.stringify([t.name, f.name])] : []))))
    meta.supposed = { table: table.name, field: field.name }
    const follows = (await Catalog.load(target, was.schema, meta)).tables.flatMap((t) => t.fields.flatMap((f) => (f.sealed === 'made' && !known.has(JSON.stringify([t.name, f.name])) ? [t.name === table.name ? f.name : `${t.name}的${f.name}`] : [])))
    const { rows: accounts } = await pool.query<{ name: string }>(
      `select a.name from tabloom.accounts a where a.database_id = $1 and not exists (select from tabloom.views v where v.database_id = a.database_id and v.kind = 'base' and v.table_name = $2 and coalesce(v.config -> 'closed', '[]') ? ('${ACCOUNT}' || a.id)) order by 1`, [db, table.name])
    const manager = await databases.manager(db), apps = await databases.appsOf(manager.pool, await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)), table.name)
    const { rows: sends } = await pool.query<{ name: string }>(`select name from tabloom.automations where database_id = $1 and table_name = $2 and active and config -> 'send' -> 'fields' ? $3 order by 1`, [db, table.name, field.name])
    const say = (names: string[]) => ({ count: names.length, names: whole ? names : [] })
    return { accounts: say(accounts.map((a) => a.name)), keys: say(apps.flatMap((a) => /^金鑰「(.*)」$/.exec(a)?.[1] ?? [])), sends: say(sends.map((s) => s.name)), follows }
  })

  app.put('/api/databases/:db/tables/:table/fields/:field/sealed', { schema: { body: object({ sealed: { type: 'boolean' } }, ['sealed']) } }, async (req) => {
    await at(req)
    const { db } = req.params, manager = await databases.manager(db)
    // 負責人不一定是建立表格的資料庫帳號，確認過之後用管理者的連線調整帳號的權限。
    return transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
      const cat = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), table = cat.table(req.params.table), field = cat.field(table, req.params.field)
      checkSealable(cat, table, field)
      if ((field.sealed === 'own') === req.body.sealed) return {}
      await cat.meta.saveSealed(table.name, field.name, req.body.sealed)
      await sealAccounts(tx, cat, table)
      return {}
    }))
  })
}
