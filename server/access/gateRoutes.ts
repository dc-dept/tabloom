// 要負責人同意的修改。
import type pg from 'pg'
import { type Access, type CellValue, type Change, AGREED, canGate, type Automated, type Decided, type Deputy, type GateConfig, type GateMember, type GateSetup } from '../../shared/types.ts'
import { applyChange } from '../row/changes.ts'
import { Catalog } from '../table/catalog.ts'
import { isPgError, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { assignNumbers } from '../table/serial.ts'
import * as rows from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import { checkAsked, type Asked } from './proposals.ts'
import { isKeeper, readGates, syncGates, TEAM } from './gates.ts'
import { object, list, name, id, type DatabaseParams, accountParams, values, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'

export const gateRoutes = ({
  pool, app, databases, proposals, sprouts, CONFLICTS, explainError, automations, trash, history, load, change, owner, writeLogged, checkRemoval, guard,
  follow, automate,
}: Context) => {
  /** 哪些修改要同意，只有管理者能決定。 */
  app.get('/api/databases/:db/tables/:table/gate', async (req): Promise<GateSetup> => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { cat } = await load(req)
    const { name } = cat.table(req.params.table)
    const config = (await readGates(pool, req.params.db)).find((g) => g.table === name)?.config ?? null
    // 透過群組進來的人共用一個帳號，所以列的是整個群組。
    const { rows: members } = await pool.query<GateMember>(
      `select id, email, owner or keeper and why is null as always, why from (select u.id::text, u.email, u.id = d.owner_id as owner, ${isKeeper('$2')} as keeper,
              case when m.access = 'view' then '他只能看，不能改這張表' when exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = u.id and l.table_name = $2) then '他看不到這張表的全部內容' end as why
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id where d.id = $1 and u.active and m.share_id is null
       union all select '${TEAM}' || g.id, '群組「' || g.name || '」的每個人', false, false, '要讓群組裡的人同意，請先個別邀請他'
         from tabloom.groups g where exists (select from tabloom.shares s where s.database_id = $1 and s.group_id = g.id) or '${TEAM}' || g.id = any($3)) x order by always desc, starts_with(id, '${TEAM}') desc, email`, [req.params.db, name, config?.only ?? []])
    if (config?.only) {
      // 之前選的人後來改成透過群組使用，現在整個群組都要先問。
      const { rows: moved } = await pool.query<{ user: string; team: string }>(`select m.user_id::text as user, '${TEAM}' || s.group_id as team from tabloom.members m join tabloom.shares s on s.id = m.share_id where m.database_id = $1`, [req.params.db])
      config.only = [...new Set(config.only.map((w) => moved.find((m) => m.user === w)?.team ?? w))]
    }
    const { rows: [n] } = await pool.query<{ n: number }>(`select count(*)::int as n from tabloom.accounts where database_id = $1 and access = 'edit'`, [req.params.db])
    return { config, members, accounts: n!.n }
  })
  const gateBody = object({ fields: { anyOf: [{ type: 'string', const: 'all' }, list(name, 2000)] }, add: { type: 'boolean' }, del: { type: 'boolean' }, only: { anyOf: [{ type: 'null' }, list({ type: 'string', pattern: '^(team:)?[0-9]{1,18}$' }, 1000)] }, people: list(id, 1000) }, ['fields', 'add', 'del', 'only', 'people'])
  app.put('/api/databases/:db/tables/:table/gate', { schema: { body: gateBody } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return change(req, async (tx, cat) => {
      const table = cat.table(req.params.table), { fields, add, del, only, people } = req.body
      const [cell] = cat.cellsIn(table.name)
      if (cell) throw new UserError(`「${table.name}」存的是「${cell.table.name}」的每一格，請到「${cell.table.name}」設定，這裡會跟著一樣。`, 409)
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
    })
  })

  /**
   * 負責人自己指定誰能代他同意，不必找管理者；哪些修改要同意還是管理者決定。
   * 代理人不能再指定別人。列出來的是能改、也看得到整張表的人，和「負責人與定期確認」看到的一樣。
   */
  const deputies = async (db: string, table: string, me: string) => {
    const gate = (await readGates(pool, db)).find((g) => g.table === table)
    if (!gate) throw new UserError(`「${table}」現在是一般的表，修改不用先經過同意。`, 409)
    if (!gate.approvers.some((a) => a.user === me && a.keeper)) throw new UserError('只有這張表的負責人和資料庫的管理者能指定代理人。', 403)
    const { rows } = await pool.query<Deputy>(
      `select u.id::text, u.email, $3::jsonb ? u.id::text as on from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id
        where d.id = $1 and u.active and m.share_id is null and u.id <> d.owner_id and not ${isKeeper('$2')} and m.access is distinct from 'view'
          and not exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = u.id and l.table_name = $2) order by u.email`, [db, table, JSON.stringify(gate.config.people)])
    return rows
  }
  app.get('/api/databases/:db/tables/:table/deputies', async (req): Promise<Deputy[]> => {
    const { cat } = await load(req)
    return deputies(req.params.db, cat.table(req.params.table).name, req.me!.id)
  })
  app.put('/api/databases/:db/tables/:table/deputies', { schema: { body: object({ people: list(id, 1000) }, ['people']) } }, async (req) => {
    const { cat } = await load(req), { name } = cat.table(req.params.table), { db } = req.params
    const able = await deputies(db, name, req.me!.id), people = [...new Set(req.body.people)]
    if (people.some((p) => !able.some((a) => a.id === p))) throw new UserError('有人現在不能改這張表，或看不到全部的內容，不能代為同意。請重新打開再選。', 409)
    // 只換名單，哪些修改要同意不動。改成代理人的，就不再是要先問的人。
    await pool.query(`update tabloom.gates set config = config || jsonb_build_object('people', $3::jsonb) || case when jsonb_typeof(config -> 'only') = 'array'
        then jsonb_build_object('only', (select coalesce(jsonb_agg(w), '[]') from jsonb_array_elements(config -> 'only') w where not $3::jsonb @> w)) else '{}' end where database_id = $1 and table_name = $2`, [db, name, JSON.stringify(people)])
    await databases.managersChanged(db)
    return {}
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

  /** 照送出的內容寫入，用同意的人的帳號；紀錄上寫的是送出的人，並寫著經過誰同意。 */
  const carryOut = async (req: DbRequest, target: pg.Pool, cat: Catalog, access: Access | null, asked: Asked, seen?: Record<string, CellValue>) => {
    const { db } = req.params as DatabaseParams
    const at = { params: { db, table: asked.table }, me: req.me }, table = cat.table(asked.table), via = `${req.me!.email}${AGREED}`
    const by = { database: db, user: asked.user ?? req.me!.id }
    if (asked.action === 'add') return writeLogged(at, async (tx, cat, table, log) => {
      if (asked.number) await assignNumbers(tx, cat, table, asked.number, [asked.values])
      checkAsked(asked)
      const row = await rows.insertRow(tx, cat, table, asked.values)
      log.push({ id: row.id!, action: 'insert' })
      return row
    }, via, undefined, undefined, by).then(async (row) => { await automations.made(asked.id, row.id!); return row })
    checkAsked(asked)
    const log: Entry[] = []
    if (asked.action === 'del') {
      if (!(await rows.getRows(target, cat, table, [asked.row!])).length) throw new UserError('這筆資料已經不存在。', 404)
      await checkRemoval(at, target, access, table, [asked.row!])
    }
    const change: Change = asked.action === 'del' ? { remove: [asked.row!] } : { update: [{ id: asked.row!, values: asked.values, expect: seen ? Object.fromEntries(Object.keys(asked.values).map((n) => [n, seen[n] ?? null])) : asked.expect }] }
    const { skipped } = await applyChange(target, trash, history, cat, table, change, by, log, (tx, t, entries) => guard(at, tx, cat, t, entries), [], via)
    if (skipped) throw new UserError('送出之後，這幾格又被別人改過。請再看一次現在的內容。', 409)
    return { ...await follow(at, cat, table, log), ...await automate(at, cat, [{ table: table.name, log }]) }
  }
}
