// 要負責人同意的修改。
import type pg from 'pg'
import { type Access, type CellValue, type Change, AGREED, canGate, type Table, type Automated, type Decided, type GateConfig, type GateMember, type GateSetup } from '../../shared/types.ts'
import { applyChange } from '../row/changes.ts'
import { agreedBy, type Agreed } from '../row/deep.ts'
import { tableOid } from '../row/trash.ts'
import { Catalog } from '../table/catalog.ts'
import { isPgError, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { assignNumbers } from '../table/serial.ts'
import * as rows from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import { checkAsked, type Asked } from './proposals.ts'
import { approversOf, isKeeper, readGates, syncGates, TEAM } from './gates.ts'
import { restructure, transaction } from '../db.ts'
import { object, list, name, id, type DatabaseParams, accountParams, values, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'

export const gateRoutes = ({
  pool, app, databases, proposals, sprouts, CONFLICTS, explainError, automations, trash, history, load, metaOf, owner, writeLogged, checkRemoval, guard,
  follow, automate,
}: Context) => {
  /** 哪些修改要同意，由這張表的負責人或資料庫的管理者決定，不必等管理者。回傳他是不是管理者。 */
  const requireLead = async (db: string, table: string, me: string) => {
    if (!(await approversOf(pool, db, table)).some((a) => a.keeper && a.user === me)) throw new UserError('只有這張表的負責人和資料庫的管理者能決定它有多重要。', 403)
    return await databases.owner(db) === me
  }
  app.get('/api/databases/:db/tables/:table/gate', async (req): Promise<GateSetup> => {
    const { cat } = await load(req)
    const { name } = cat.table(req.params.table), whole = await requireLead(req.params.db, name, req.me!.id)
    const config = (await readGates(pool, req.params.db)).find((g) => g.table === name)?.config ?? null
    // 透過群組進來的人共用一個帳號，所以要先問的是整個群組；可以同意的仍然是一個一個人。
    const { rows: members } = await pool.query<GateMember>(
      `select id, email, owner or keeper and why is null as always, why, team from (select u.id::text, u.email, u.id = d.owner_id as owner, ${isKeeper('$2')} as keeper, m.share_id is not null as team,
              case when coalesce(s.access, m.access) = 'view' then '他只能看，不能改這張表' when exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = u.id and l.table_name = $2) or coalesce(s.limits ? $2, false) then '他看不到這張表的全部內容' end as why
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id left join tabloom.shares s on s.id = m.share_id where d.id = $1 and u.active
       union all select '${TEAM}' || g.id, '群組「' || g.name || '」的每個人', false, false, true, '不能整組一起同意，請選裡面的人'
         from tabloom.groups g where exists (select from tabloom.shares s where s.database_id = $1 and s.group_id = g.id) or '${TEAM}' || g.id = any($3)) x order by always desc, starts_with(id, '${TEAM}') desc, email`, [req.params.db, name, config?.only ?? []])
    if (config?.only) {
      // 之前選的人後來改成透過群組使用，現在整個群組都要先問。
      const { rows: moved } = await pool.query<{ user: string; team: string }>(`select m.user_id::text as user, '${TEAM}' || s.group_id as team from tabloom.members m join tabloom.shares s on s.id = m.share_id where m.database_id = $1`, [req.params.db])
      config.only = [...new Set(config.only.map((w) => moved.find((m) => m.user === w)?.team ?? w))]
    }
    const { rows: [n] } = await pool.query<{ n: number }>(`select count(*)::int as n from tabloom.accounts where database_id = $1 and access = 'edit'`, [req.params.db])
    // 不是管理者的，只列出能代他同意的人；群組和只能看的同事由管理者決定。
    return { config, members: whole ? members : members.filter((m) => !m.why), accounts: n!.n, whole }
  })
  const gateBody = object({ fields: { anyOf: [{ type: 'string', const: 'all' }, list(name, 2000)] }, add: { type: 'boolean' }, del: { type: 'boolean' }, only: { anyOf: [{ type: 'null' }, list({ type: 'string', pattern: '^(team:)?[0-9]{1,18}$' }, 1000)] }, people: list(id, 1000) }, ['fields', 'add', 'del', 'only', 'people'])
  app.put('/api/databases/:db/tables/:table/gate', { schema: { body: gateBody } }, async (req) => {
    const { db } = req.params, { cat: mine } = await load(req), { fields, add, del, only, people } = req.body
    const [cell] = mine.cellsIn(mine.table(req.params.table).name)
    if (cell) throw new UserError(`「${req.params.table}」存的是「${cell.table.name}」的每一格，請到「${cell.table.name}」設定，這裡會跟著一樣。`, 409)
    const whole = await requireLead(db, req.params.table, req.me!.id)
    // 負責人在資料庫裡不能改結構，確認過之後用管理者的帳號放上觸發程序。
    const manager = await databases.manager(db)
    return transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
      const cat = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), table = cat.table(req.params.table)
      if (cat.cellsIn(table.name).length) throw new UserError('這張表存的是另一張表的每一格，請管理者處理。', 409)
      const was = (await readGates(settings, db)).find((g) => g.table === table.name)?.config
      if (!whole && only && JSON.stringify([...only].sort()) !== JSON.stringify([...was?.only ?? []].sort())) throw new UserError('只有資料庫的管理者能改成只有某幾位要先同意。', 403)
      const able = whole ? [] : (await cat.meta.checkers(table.name)).map((p) => p.id)
      if (!whole && people.some((p) => !able.includes(p) && !was?.people.includes(p))) throw new UserError('有人現在不能改這張表，或看不到全部的內容，不能代為同意。請重新打開再選。', 409)
      if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視，所以不用設定。`, 409)
      if (fields !== 'all') for (const f of fields) if (!canGate(cat.field(table, f))) throw new UserError(`「${f}」是算出來或帶出來的，請選它用到的那一欄。`)
      const off = fields !== 'all' && !fields.length && !add && !del
      if (!off && only?.length === 0) throw new UserError('請至少選一位，或改成每個人改都要同意。')
      // 關掉之後沒有人能再處理，送出的人會一直等下去。
      const { rows: [n] } = off ? await cat.meta.db.query<{ n: number }>(`select count(*)::int as n from tabloom.proposals where database_id = $1 and table_name = $2 and state = 'waiting'`, [req.params.db, table.name]) : { rows: [] }
      if (n?.n) throw new UserError(`還有 ${n.n.toLocaleString()} 件修改在等同意，請先到「要處理的」同意或退回，再關掉。`, 409)
      if (off) await cat.meta.db.query('delete from tabloom.gates where database_id = $1 and table_name = $2', [req.params.db, table.name])
      else {
        const config: GateConfig = { fields: fields === 'all' ? fields : [...new Set(fields)], add, del, only: only && [...new Set(only)], people: [...new Set(people)] }
        await cat.meta.db.query(`insert into tabloom.gates values ($1, $2, $3) on conflict (database_id, table_name) do update set config = excluded.config`, [req.params.db, table.name, config])
      }
      await syncGates(tx, cat.meta.db, req.params.db, cat.schema)
      return {}
    }))
  })

  app.get('/api/databases/:db/proposals', async (req) => {
    const { target, cat } = await load(req)
    return proposals.list(target, cat, owner(req))
  })
  app.delete('/api/databases/:db/proposals/:id', accountParams, async (req) => { await load(req); await proposals.withdraw(owner(req), req.params.id); return {} })

  /** 一件一件做：其中一件做不成，不影響別件。seen 是同意的人看到的現況；沒有給的，送出之後又被別人改過就不動。 */
  app.post('/api/databases/:db/proposals/decide',
    { schema: { body: object({ items: { ...list(object({ id, version: name, seen: values }, ['id', 'version']), 200), minItems: 1 }, ok: { type: 'boolean' }, reason: { type: 'string', maxLength: 1000 } }, ['items', 'ok']) } }, async (req): Promise<Decided> => {
      const { db } = req.params, reason = req.body.reason?.trim() || null
      if (!req.body.ok && !reason) throw new UserError('請寫下為什麼退回，對方才知道要怎麼改。')
      if ((await databases.connect(db, req.me!.id)).frozen) throw new UserError('這個資料庫已經停用，要先恢復使用才能處理等著的修改。', 409)
      const left: Decided['left'] = []
      const automated: Automated[] = []
      let done = 0, followed = false
      for (const { id, version, seen } of req.body.items) {
        const { target, cat, access } = await load(req)
        let taken = false
        try {
          const asked = await proposals.take(target, cat, owner(req), id, version, req.body.ok ? 'done' : 'refused', reason)
          taken = true
          if (req.body.ok) {
            const out: { followed?: unknown; automated?: Automated[] } = await carryOut(req, target, cat, access, asked, seen)
            followed ||= !!out.followed
            automated.push(...out.automated ?? [])
            if (asked.user && asked.user !== req.me!.id) sprouts.approved(asked.user, `${db}:${asked.table}:${asked.row ?? id}`)
          }
          done++
        } catch (e) {
          if (taken) await proposals.putBack(db, id)
          const table = (e as { table?: string }).table
          const known = isPgError(e) && CONFLICTS.includes(e.code) && table && cat.tables.some((t) => t.name === table) ? await explainViolation(target, cat, cat.table(table), e, String(req.headers['x-time-zone'] ?? 'UTC')).catch(() => null) : null
          const why = known ?? explainError(e)
          if (!why) throw e
          if (req.body.items.length === 1) throw why
          left.push({ id, why: why.message })
        }
      }
      return { done, left, ...(followed && { followed }), ...(automated.length && { automated }) }
    })

  /** 透過群組進來的人同意時，代他寫入。proposals.take 已經確認過是他本人、也真的能同意。 */
  const standIn = async (db: string, { id: user, email }: { id: string; email: string }, target: pg.Pool, cat: Catalog, table: Table): Promise<Agreed> => {
    // 更新 tabloom 之前放上的觸發程序，還不認得這種同意。
    await databases.managersChanged(db)
    const manager = await databases.manager(db), role = await databases.username(db, user), root = cat.cellsIn(table.name)[0]?.table ?? table
    const agreed = role === null ? null : await agreedBy(manager.pool, cat, role, email.toLowerCase(), db, String(await tableOid(target, cat, root)))
    if (!agreed) throw new UserError('這個資料庫的管理者帳號不能代你寫入，所以這一件要請管理者同意。', 409)
    return agreed
  }
  /** 這一件已經同意，寫入時不再收成等同意；連到的別張重要的表不算。 */
  const passed = (cat: Catalog, name: string) => { const t = cat.table(name); t.gate = t.gate && { ...t.gate, holds: false } }

  /** 照送出的內容寫入，用同意的人的帳號；紀錄上寫的是送出的人，並寫著經過誰同意。 */
  const carryOut = async (req: DbRequest, target: pg.Pool, cat: Catalog, access: Access | null, asked: Asked, seen?: Record<string, CellValue>) => {
    const { db } = req.params as DatabaseParams
    const at = { params: { db, table: asked.table }, me: req.me }, table = cat.table(asked.table), via = `${req.me!.email}${AGREED}`
    const agreed = table.gate?.holds ? await standIn(db, req.me!, target, cat, table) : null
    if (agreed) passed(cat, table.name)
    const by = { database: db, user: asked.user ?? req.me!.id }
    if (asked.action === 'add') return writeLogged(at, async (tx, cat, table, log) => {
      if (agreed) passed(cat, table.name)
      if (asked.number) await assignNumbers(tx, cat, table, asked.number, [asked.values])
      checkAsked(asked)
      const row = await rows.insertRow(tx, cat, table, asked.values)
      log.push({ id: row.id!, action: 'insert' })
      return row
    }, via, undefined, undefined, by, agreed).then(async (row) => { await automations.made(asked.id, row.id!); return row })
    checkAsked(asked)
    const log: Entry[] = []
    if (asked.action === 'del') {
      if (!(await rows.getRows(target, cat, table, [asked.row!])).length) throw new UserError('這筆資料已經不存在。', 404)
      await checkRemoval(at, target, access, table, [asked.row!])
    }
    const change: Change = asked.action === 'del' ? { remove: [asked.row!] } : { update: [{ id: asked.row!, values: asked.values, expect: seen ? Object.fromEntries(Object.keys(asked.values).map((n) => [n, seen[n] ?? null])) : asked.expect }] }
    const { skipped } = await applyChange(target, trash, history, cat, table, change, by, log, (tx, t, entries) => guard(at, tx, cat, t, entries), [], via, undefined, agreed)
    if (skipped) throw new UserError('送出之後，這幾格又被別人改過。請再看一次現在的內容。', 409)
    return { ...await follow(at, cat, table, log), ...await automate(at, cat, [{ table: table.name, log }]) }
  }
}
