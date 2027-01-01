import { UserError } from '../errors.ts'
import { listTables, type Caller } from './data.ts'
import type { Db } from '../db.ts'

// 平台的 AI 看得到的和本人一樣（PLATFORM 的 sameAccess）：權限只在 tabloom 設定一次，不另外存一份 AI 的。
// 這裡只記本人要不要用；和顯示方式放在一起，不必改設定資料庫的結構。

/** same 是和本人一樣，off 是本人關掉了，before 是以前自己選過範圍：在他改之前照舊，不會自己變大。 */
export type AiState = 'same' | 'off' | 'before'

export async function aiState(db: Db, user: string): Promise<AiState> {
  const { rows: [r] } = await db.query<{ said: AiState | null; before: boolean }>(
    `select display ->> 'ai' as said, exists (select from tabloom.member_keys where user_id = u.id) or exists (select from tabloom.prefs where user_id = u.id and starts_with(key, 'asked:')) as before
       from tabloom.users u where id = $1`, [user])
  return r?.said ?? (r?.before ? 'before' : 'same')
}

export const saveAi = (db: Db, user: string, to: AiState) =>
  db.query(`update tabloom.users set display = display || jsonb_build_object('ai', $2::text) where id = $1`, [user, to])

/**
 * 開放過範圍的人都記成 before，之後金鑰不管怎麼不見（本人刪除、離開資料庫、停用帳號），都不會當成沒選過。
 * 現在開放時就記；這裡補上以前開的，以及刪掉了但 AI 查過的。
 */
export const markBefore = (db: Db) => db.query(`update tabloom.users u set display = display || '{"ai":"before"}' where not display ? 'ai'
  and (exists (select from tabloom.member_keys where user_id = u.id) or exists (select from tabloom.prefs where user_id = u.id and starts_with(key, 'asked:')))`)

/** 第一次用到時記下來，之後才不會和以前開放過的人分不清楚。同時按了關閉的，以關閉為準。 */
export const startAi = (db: Db, user: string) => db.query(`update tabloom.users set display = display || '{"ai":"same"}' where id = $1 and not display ? 'ai'`, [user])

/** 讓哪些 AI 直接寫入：記的是金鑰的編號，platform 是平台的 AI。和上面放在一起，不必改設定資料庫的結構；沒有寫就是關著。 */
export const isAuto = async (db: Db, user: string, which: string) => (await autoOf(db, user)).includes(which)
export async function autoOf(db: Db, user: string): Promise<string[]> {
  const { rows: [r] } = await db.query<{ on: string[] | null }>(`select display -> 'aiAuto' as on from tabloom.users where id = $1`, [user])
  return r?.on ?? []
}
export const setAuto = (db: Db, user: string, which: string, on: boolean) =>
  db.query(`update tabloom.users set display = display || jsonb_build_object('aiAuto', (coalesce(display -> 'aiAuto', '[]') - $2) || case when $3 then jsonb_build_array($2::text) else '[]' end)
    where id = $1 and (coalesce(display -> 'aiAuto', '[]') ? $2) <> $3`, [user, which, on])

/** 這次會用到哪幾張表。 */
export function tablesIn(input: unknown): string[] {
  const { table, tables, numbers, answer } = (input ?? {}) as { table?: unknown; tables?: { table?: unknown }[]; numbers?: { table?: unknown }[]; answer?: unknown }
  const cited = typeof answer === 'string' ? [...answer.matchAll(/來源[:：]\s*「([^」\n]{1,200})」/g)].map((m) => m[1]) : []
  return [...new Set([table, ...(Array.isArray(tables) ? tables.map((t) => t?.table) : []), ...(Array.isArray(numbers) ? numbers.map((n) => n?.table) : []), ...cited].filter((t): t is string => typeof t === 'string'))]
}

interface Place { id: string; name: string }
const said = (names: string[]) => names.map((n) => `「${n}」`).join('、')

/** 本人可能有好幾個資料庫：先看是哪一個，再用本人在那裡的權限。每次都重新看，權限收回時馬上跟著變。 */
export function everywhere(places: Place[], one: (database: string) => Caller, opened: (database: string) => void): Caller {
  const several = places.length > 1
  const pick = (p: Place) => { opened(p.id); return one(p.id) }
  /** 連不上的資料庫不影響其他的，但要說出來。 */
  const each = async <T>(run: (c: Caller, p: Place) => Promise<T>) => {
    const failed: string[] = []
    const found = await Promise.all(places.map((p) => run(one(p.id), p).then((value) => [{ p, value }], (e: unknown) => { console.error(e); failed.push(p.name); return [] })))
    return { found: found.flat(), failed }
  }
  const at = async (input: unknown, database?: string) => {
    if (!places.length) throw new UserError('你在 tabloom 還沒有可以看的資料庫。', 404)
    if (database !== undefined) {
      const named = places.filter((p) => p.name === database || p.id === database)
      if (named.length === 1) return pick(named[0]!)
      throw new UserError(named.length ? `有好幾個資料庫都叫「${database}」，database 請改寫代號：${named.map((p) => p.id).join('、')}。` : `沒有「${database}」這個資料庫，或你看不到它。可以寫的有：${said(places.map((p) => p.name))}。`, named.length ? 400 : 404)
    }
    if (!several) return pick(places[0]!)
    const { skill } = (input ?? {}) as { skill?: unknown }
    if (typeof skill === 'string') {
      const all = (await each((c) => c.skills!.list())).found, where = (builtIn: boolean) => all.filter((f) => f.value.some((s) => (s as { skill: string }).skill === skill && !!(s as { builtIn?: true }).builtIn === builtIn))
      // 先找他自己的或同事的；內建的每個資料庫都有，用哪一個都一樣。
      const has = where(false)
      if (has.length > 1) throw new UserError(`「${skill}」在好幾個資料庫都有，請加上 database：${said(has.map((h) => h.p.name))}。`)
      return pick((has[0] ?? where(true)[0])?.p ?? places[0]!)
    }
    const tables = tablesIn(input), checking = 'answer' in ((input ?? {}) as object)
    if (!tables.length) {
      if (checking) return pick(places[0]!)
      throw new UserError(`請寫 database，說明是哪一個資料庫：${said(places.map((p) => p.name))}。`)
    }
    const { found, failed } = await each((c) => c.read(({ cat }) => tables.filter((t) => cat.tables.some((x) => x.name === t)).length))
    const most = Math.max(0, ...found.map((f) => f.value)), best = found.filter((f) => f.value === most)
    if (!most) {
      if (checking) return pick(places[0]!)
      throw new UserError(`沒有${said(tables)}這張表，或你看不到它。先用 list_tables 看有哪些。${failed.length ? `${said(failed)}現在連不上，也可能在那裡。` : ''}`, 404)
    }
    if (best.length > 1) throw new UserError(`${said(tables)}在好幾個資料庫都有，請加上 database：${said(best.map((b) => b.p.name))}。`)
    return pick(best[0]!.p)
  }
  const list = async () => {
    const { found, failed } = await each((c) => c.read((r) => listTables(r)))
    if (failed.length && !found.length) throw new UserError(`${said(failed)}現在連不上，請稍後再試。`, 503)
    return {
      tables: found.flatMap(({ p, value }) => value.tables.map((t) => ({ ...(several && { database: places.some((x) => x !== p && x.name === p.name) ? p.id : p.name }), ...t }))),
      filterOps: Object.assign({}, ...found.map((f) => f.value.filterOps)) as object,
      ...(!places.length ? { message: '你在 tabloom 還沒有可以看的資料庫。' } : failed.length > 0 && { message: `${said(failed)}現在連不上，沒有列出來。回答時要說出來。` }),
    }
  }
  const nowhere = one('0')
  const desk = async (input: unknown) => (await at(input)).measures!
  const measures: Caller['measures'] = { work: async (i) => (await desk(i)).work(i), tell: async (i) => (await desk(i)).tell(i), list: async () => {
    const { found, failed } = await each(async (c) => await c.measures!.list() as { measures: object[]; myWords?: object[] })
    return { measures: found.flatMap(({ p, value }) => value.measures.map((m) => ({ ...(several && { database: places.some((x) => x !== p && x.name === p.name) ? p.id : p.name }), ...m }))), ...(found.some((f) => f.value.myWords) && { myWords: found.flatMap((f) => f.value.myWords ?? []) }), ...(failed.length && { message: `${said(failed)}現在連不上，沒有列出來。回答時要說出來。` }) }
  } }
  const skills: Caller['skills'] = { use: async (i) => (await at(i)).skills!.use(i), write: async (i) => (await at({})).skills!.write(i), list: async () => {
    const all = (await each((c) => c.skills!.list())).found.flatMap(({ p, value }) => value.map((s) => ({ p, s: s as { skill: string; builtIn?: true } })))
    return all.filter(({ s }, i) => !s.builtIn || all.findIndex((x) => x.s.skill === s.skill) === i).map(({ p, s }) => ({ ...(several && !s.builtIn && { database: places.some((x) => x !== p && x.name === p.name) ? p.id : p.name }), ...s }))
  } }
  return { can: nowhere.can, platform: true, personal: true, spans: true, list, at, measures, skills,
    read: async (run) => (await at({})).read(run),
    save: async (table, ...rest) => (await at({ table })).save(table, ...rest), create: async (input) => (await at({})).create(input), reshape: async (table, changes) => (await at({ table })).reshape(table, changes), share: async (input) => (await at(input.tables?.[0] === undefined ? {} : { table: input.tables[0] })).share(input), remove: async (table, ids) => (await at({ table })).remove(table, ids), rescue: async (table, ids) => (await at({ table })).rescue(table, ids), doubts: async (table) => (await at({ table })).doubts(table), advise: async (table, list) => (await at({ table })).advise(table, list), tell: async (input) => (await at(input)).tell(input), files: { find: async (input) => (await at({})).files!.find(input), open: async (input) => (await at(input)).files!.open(input) }, changes: async (table, q) => (await at({ table })).changes(table, q) }
}
