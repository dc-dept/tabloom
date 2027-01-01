import type pg from 'pg'
import { groupBy } from '../../shared/table/spread.ts'
import { MAX_CHANGES, type Table } from '../../shared/types.ts'
import { actFor, agreeFor } from '../access/gates.ts'
import { held, refsIn } from '../access/seen.ts'
import { askFor, quote, type Db } from '../db.ts'
import { explainPgError, isPgError, NEEDS_YES, UserError } from '../errors.ts'
import type { Catalog } from '../table/catalog.ts'
import { columnNames, nameMaps, populate } from './trash.ts'

// 刪一筆時，資料庫會連帶刪掉或清空的其他資料。刪的人看得到的單純連結由 trash.ts 保留；
// 連帶刪除的、用好幾欄連的，以及他看不到的，從外鍵一層一層找出來，整份保留在這裡。

/** 一次最多連帶保留幾筆；超過就不自動備份，由有權限的人決定要不要真的刪。 */
export const MOST = MAX_CHANGES

/** 換手：交易用管理者的連線開，平常換成刪除的那個人，只有備份與放回他看不到的內容時才換回管理者。 */
export interface Hands {
  pool: pg.Pool
  cat: Catalog
  /** 交易一開始就換成他。 */
  begin(tx: pg.PoolClient): Promise<void>
  /** 這一段用管理者的身分。結果不能交給他。 */
  lend<T>(tx: pg.PoolClient, run: () => Promise<T>): Promise<T>
}

/** 管理者換不成這個帳號時是 null，例如自己帶帳號進來的同事。 */
export async function handsFor(manager: pg.Pool, cat: Catalog, role: string, /** 群組共用的帳號還要說是誰，才分得出他自己的。 */ me: string): Promise<Hands | null> {
  const { rows: [can] } = await manager.query<{ own: boolean; set: boolean; grant: boolean }>(
    `select current_user = $1 as own, pg_has_role(oid, 'SET') as set, pg_has_role(oid, 'MEMBER WITH ADMIN OPTION') as grant from pg_roles where rolname = $1`, [role])
  if (!can || can.own || !(can.set || can.grant)) return null
  const become = (tx: pg.PoolClient) => tx.query(`set local role ${quote(role)}`)
  return {
    pool: manager, cat,
    begin: async (tx) => {
      // inherit false：管理者不會因此受到對方的限制。
      if (!can.set) await tx.query(`grant ${quote(role)} to current_user with inherit false, set true`)
      // 要同意才能改的表，仍然照刪除的人判斷（gates.ts）。
      await actFor(tx, role)
      await askFor(tx, me)
      await become(tx)
    },
    lend: async (tx, run) => {
      await tx.query('set local role none')
      let result
      // 說明裡可能有他看不到的內容，所以換成一句不說是什麼的。
      try { result = await run() } catch (e) { throw hush(e) }
      await become(tx)
      return result
    },
  }
}

/** 透過群組進來的人同意了一件：那個帳號整組共用，不能放行，所以由 tabloom 認人之後代他寫入。
 * 換成他的帳號執行，讀寫的範圍仍然是他的；只有這一張表（oid）不用再問一次。 */
export type Agreed = Pick<Hands, 'pool' | 'begin'>
export async function agreedBy(manager: pg.Pool, cat: Catalog, role: string, me: string, database: string, oid: string): Promise<Agreed | null> {
  const hands = await handsFor(manager, cat, role, me)
  return hands && { pool: hands.pool, begin: async (tx) => { await agreeFor(tx, database, oid); await hands.begin(tx) } }
}

const hush = (e: unknown) => {
  if (e instanceof Silent || (e instanceof UserError && e.message === NEEDS_YES)) return e
  if (!isPgError(e) && !(e instanceof UserError)) return e
  const plain = isPgError(e) && ['TB001', '40P01', '40001', '55P03', '57014', '53100', '53200', '25006'].includes(e.code) ? explainPgError(e) : null
  return plain ?? new UserError('連著的資料有些你看不到，系統現在沒辦法處理，所以都沒有動。請管理者處理。', 409)
}
/** 已經確定沒有說出內容的。 */
class Silent extends UserError {}

interface Column { attnum: number; name: string }
/** 一筆刪掉的資料連帶動到的。 */
export interface Deep {
  /** 跟著刪掉的，整筆保留。pair 是配對與攤開的明細，平常的做法可能已經放回去了。 */
  rows: { table: number; columns: Column[]; rows: string[]; ids: string[] | null; pair?: true }[]
  /** 連過來的欄位變空白的；rows 只有主鍵與連結那幾欄，用欄位編號當名稱。 */
  links: { table: number; pk: number[]; key: number[]; set: number[]; rows: string[] }[]
  /** 真的放在圖片與附件欄位的代號。 */
  refs: string[]
}

interface Edge { type: 'c' | 'n'; parent: string; child: string; key: number[]; names: string[]; set: number[]; to: string[]; pk: number[]; pk_names: string[] }

const NAMES = (rel: string, keys: string) => `array(select a.attname::text from unnest(${keys}) with ordinality u(n, i) join pg_attribute a on a.attrelid = ${rel} and a.attnum = u.n order by i)`

/** 這個 schema 裡，刪一筆會動到別筆的外鍵。 */
async function edges(tx: Db, schema: string) {
  const { rows } = await tx.query<Edge>(
    `select r.confdeltype as type, t.oid::text as parent, c.oid::text as child, r.conkey::int[] as key, ${NAMES('r.conrelid', 'r.conkey')} as names, ${NAMES('r.confrelid', 'r.confkey')} as to,
            coalesce(r.confdelsetcols, r.conkey)::int[] as set, coalesce(p.conkey, '{}')::int[] as pk, ${NAMES('c.oid', 'p.conkey')} as pk_names
       from pg_constraint r join pg_class t on t.oid = r.confrelid join pg_class c on c.oid = r.conrelid and c.relnamespace = t.relnamespace
       join pg_namespace n on n.oid = t.relnamespace left join pg_constraint p on p.conrelid = c.oid and p.contype = 'p'
      where n.nspname = $1 and r.contype = 'f' and r.conparentid = 0 and r.confdeltype in ('c', 'n') order by r.oid`, [schema])
  return rows
}

interface Found { root: string; row: string; at: string; id: string | null }
export interface Collected {
  /** 每一筆要刪的各自連帶動到的。 */
  of: Map<string, Deep>
  /** 跟著刪掉的編號；沒有單一主鍵的表不列。 */
  fell: Map<string, string[]>
  /** 動到的每一筆在哪裡。 */
  places: { ref: string; at: string[]; link: string | null }[]
}

/**
 * 找出刪掉這幾筆會連帶動到的資料。要在刪除的交易裡、刪除之前呼叫：先鎖住要刪的與跟著刪的，
 * 別人就不能在這中間再連過來。太多筆時是 null。look 是刪除之前先看看，不鎖住。
 */
export async function collect(tx: pg.PoolClient, cat: Catalog, table: string, pk: string, ids: string[], look = false): Promise<Collected | null> {
  const all = await edges(tx, cat.schema), known = await tableNames(tx, cat.schema)
  const lock = (of: string) => (look ? '' : `for update of ${of}`)
  const at = (t: string) => `${t}.tableoid::text || '/' || ${t}.ctid::text`
  const key = (oid: string) => all.find((e) => e.child === oid && e.pk.length === 1)?.pk_names[0]
  const start = [...known].find(([, t]) => t.name === table)![0]
  const { rows: roots } = await tx.query<Found>(`select t.${quote(pk)}::text as root, row_to_json(t)::text as row, ${at('t')} as at, null as id from ${cat.ref(table)} t where t.${quote(pk)}::text = any($1) order by 1 ${lock('t')}`, [ids])
  const seen = new Set(roots.map((r) => r.at)), cascaded: { oid: string; rows: Found[] }[] = [], links: { edge: Edge; rows: Found[] }[] = []
  let count = 0
  let level: [string, Found[]][] = [[start, roots]]
  while (level.length) {
    const next = new Map<string, Found[]>()
    for (const [oid, parents] of level) for (const edge of all.filter((e) => e.parent === oid)) {
      const child = cat.ref(known.get(edge.child)!.name), from = [parents.map((p) => p.root), parents.map((p) => p.row)]
      const row = edge.type === 'c' ? 'row_to_json(c)' : `jsonb_build_object(${[...new Map([...edge.pk, ...edge.key].map((n, i) => [n, [...edge.pk_names, ...edge.names][i]!]))].map(([n, name]) => `'${n}', c.${quote(name)}`).join(', ')})`
      const own = edge.type === 'c' && key(edge.child)
      const { rows } = await tx.query<Found>(
        `select p.root, ${row}::text as row, ${at('c')} as at, ${own ? `c.${quote(own)}::text` : 'null'} as id
           from ${child} c join (select x.root, ${edge.to.map((n, i) => `r.${quote(n)} as k${i}`).join(', ')} from unnest($1::text[], $2::text[]) as x(root, row), lateral jsonb_populate_record(null::${cat.ref(known.get(oid)!.name)}, x.row::jsonb) r) p
             on ${edge.names.map((n, i) => `c.${quote(n)} = p.k${i}`).join(' and ')} limit ${MOST + seen.size + 1} ${lock('c')}`, from)
      const fresh = edge.type === 'n' ? rows : rows.filter((r) => !seen.has(r.at) && seen.add(r.at))
      if ((count += fresh.length) > MOST) return null
      if (!fresh.length) continue
      if (edge.type === 'n') links.push({ edge, rows: fresh })
      else { cascaded.push({ oid: edge.child, rows: fresh }); next.set(edge.child, [...next.get(edge.child) ?? [], ...fresh]) }
    }
    level = [...next]
  }
  const of = new Map<string, Deep>(roots.map((r) => [r.root, { rows: [], links: [], refs: [] }])), fell = new Map<string, string[]>()
  for (const { oid, rows } of cascaded) {
    const { name } = known.get(oid)!, columns = [...await columnNames(tx, cat.ref(name))].map(([attnum, name]) => ({ attnum, name }))
    const loose = cat.cellsIn(name).length > 0 || cat.tables.some((t) => t.fields.some((f) => f.via?.table === name)), shown = cat.tables.find((t) => t.name === name)
    for (const [root, mine] of groupBy(rows, (r) => r.root)) {
      const into = of.get(root)!
      into.rows.push({ table: Number(oid), columns, rows: mine.map((r) => r.row), ids: key(oid) ? mine.map((r) => r.id!) : null, ...(loose && { pair: true as const }) })
      if (shown) into.refs.push(...held(shown, mine.map((r) => ({ values: JSON.parse(r.row) }))))
    }
    if (key(oid)) fell.set(name, [...fell.get(name) ?? [], ...rows.map((r) => r.id!)])
  }
  for (const { edge, rows } of links) for (const [root, mine] of groupBy(rows, (r) => r.root)) of.get(root)!.links.push({ table: Number(edge.child), pk: edge.pk, key: edge.key, set: edge.set, rows: mine.map((r) => r.row) })
  return { of, fell, places: [...cascaded.map((c) => ({ ref: cat.ref(known.get(c.oid)!.name), at: c.rows.map((r) => r.at), link: null })), ...links.map((l) => ({ ref: cat.ref(known.get(l.edge.child)!.name), at: l.rows.map((r) => r.at), link: l.edge.names[0]! }))] }
}

/** 現在的身分看不看得到這每一筆，連同它連過來的那一欄。 */
export async function seesAllOf(tx: pg.PoolClient, places: Collected['places']) {
  for (const { ref, at, link } of places) {
    const { rows: [can] } = await tx.query<{ ok: boolean }>(`select has_any_column_privilege($1::regclass, 'select') and ($2::text is null or has_column_privilege($1::regclass, $2, 'select')) as ok`, [ref, link])
    if (!can!.ok) return false
    const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from ${ref} c where c.ctid = any($1::tid[]) and c.tableoid::text || '/' || c.ctid::text = any($2)`, [at.map((a) => a.split('/')[1]), at])
    if (n!.n !== at.length) return false
  }
  return true
}

async function tableNames(tx: Db, schema: string) {
  const { rows } = await tx.query<{ oid: string; name: string }>(`select c.oid::text, c.relname::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'p')`, [schema])
  return new Map(rows.map((r) => [r.oid, { name: r.name }]))
}

interface Key { child: string; parent: string; /** parent 的編號。 */ of: string; names: string[]; to: string[]; /** 這幾欄之中可以空白的。 */ open: string[] }

export interface PutBack {
  /** 刪的那幾筆放回去之前：它們必填的對象也是跟著刪掉的，就先放回。回傳每一筆哪幾欄要先空著，對象還沒回來。 */
  ahead(): Promise<string[][]>
  /** 刪的那幾筆放回去之後：其他的放回來，先空著的連結接好。回傳放回了哪些、哪些的連結接了回來，以及幾筆因為必填的對象已經不在而沒有放。 */
  rest(): Promise<{ back: Map<string, string[]>; joined: Map<string, string[]>; lost: number }>
}

/** 把連帶動到的放回去，root 是刪的那幾筆。有一筆和現在的資料衝突就整個不做，留著下次再救。 */
export async function putBack(tx: pg.PoolClient, cat: Catalog, deep: Deep[], root: { table: Table; columns: Column[][]; rows: string[] }): Promise<PutBack> {
  const known = await tableNames(tx, cat.schema), back = new Map<string, string[]>()
  const { rows: keys } = await tx.query<Key>(
    `select r.conrelid::text as child, r.confrelid::text as of, format('%I.%I', pn.nspname, t.relname) as parent, ${NAMES('r.conrelid', 'r.conkey')} as names, ${NAMES('r.confrelid', 'r.confkey')} as to,
            array(select a.attname::text from pg_attribute a where a.attrelid = r.conrelid and a.attnum = any(r.conkey) and not a.attnotnull) as open
       from pg_constraint r join pg_class c on c.oid = r.conrelid join pg_namespace n on n.oid = c.relnamespace join pg_class t on t.oid = r.confrelid join pg_namespace pn on pn.oid = t.relnamespace
      where n.nspname = $1 and r.contype = 'f' and r.conparentid = 0`, [cat.schema])
  /** r 的這個連結是空的，或對象現在在。 */
  const there = (k: Key) => `(${k.names.map((n) => `r.${quote(n)} is null`).join(' or ')} or exists (select from ${k.parent} p where ${k.names.map((n, i) => `p.${quote(k.to[i]!)} = r.${quote(n)}`).join(' and ')}))`
  interface Batch { oid: string; name: string; pair: boolean; rows: { row: string; map: string; id: string | null }[]; keys: Key[]; now: string[] }
  let lost = 0
  const batches: Batch[] = []
  for (const [oid, some] of groupBy(deep.flatMap((d) => d.rows), (r) => String(r.table))) {
    const name = known.get(oid)?.name
    if (!name) { lost += some.filter((s) => !s.pair).reduce((n, s) => n + s.rows.length, 0); continue }
    const now = await columnNames(tx, cat.ref(name)), maps = nameMaps(some, now)
    const shown = cat.tables.find((t) => t.name === name)
    if (shown) {
      // 當時只是文字的代號，不能因為那一欄後來換成圖片就變成打得開的圖片。
      const was = new Set(deep.flatMap((d) => d.refs))
      const renamed = some.flatMap((s, i) => s.rows.filter((r) => refsIn(r).size).map((r) => { const old = JSON.parse(r); return { values: Object.fromEntries((JSON.parse(maps[i]!) as { was: string; now: string }[]).map((c) => [c.now, old[c.was] ?? null])) } }))
      if ([...held(shown, renamed)].some((h) => !was.has(h))) throw new Silent('一起刪掉的資料裡有一格當時是文字，現在是圖片，所以不能復原。', 409)
    }
    batches.push({ oid, name, pair: some.every((s) => s.pair), keys: keys.filter((k) => k.child === oid), now: [...now.values()].filter((n) => some.some((s) => s.columns.some((c) => now.get(c.attnum) === n))),
      rows: some.flatMap((s, i) => s.rows.map((row, j) => ({ row, map: maps[i]!, id: s.ids?.[j] ?? null }))) })
  }
  const { rows: pks } = await tx.query<{ oid: string; names: string[] }>(`select p.conrelid::text as oid, ${NAMES('p.conrelid', 'p.conkey')} as names from pg_constraint p join pg_class c on c.oid = p.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and p.contype = 'p'`, [cat.schema])
  const pkOf = (oid: string) => pks.find((p) => p.oid === oid)?.names ?? []
  // 必填的對象可能也在這一批裡，所以放得進去的先放，放到沒有新的為止。
  const waiting = new Map(batches.map((b) => [b, b.rows])), placed = new Map<Batch, Batch['rows']>()
  const place = async (/** 沒有主鍵的，之後就接不回先空著的連結。 */ keyed: boolean) => {
    for (let more = true; more;) {
      more = false
      for (const [b, rows] of waiting) {
        if (!rows.length || keyed && !pkOf(b.oid).length) continue
        const need = b.keys.filter((k) => !k.open.length), ref = cat.ref(b.name)
        const { rows: ready } = await tx.query<{ n: number }>(
          `select t.n::int as n from unnest($1::text[], $2::text[]) with ordinality as t(old, map, n), lateral ${populate(cat, b.name, 't')} as r ${need.length ? `where ${need.map(there).join(' and ')}` : ''}`, [rows.map((r) => r.row), rows.map((r) => r.map)])
        if (!ready.length) continue
        const now = new Set(ready.map((r) => r.n - 1)), some = rows.filter((_, i) => now.has(i))
        const values = b.now.map((n) => { const loose = b.keys.filter((k) => k.open.includes(n)); return loose.length ? `case when ${loose.map(there).join(' and ')} then r.${quote(n)} end` : `r.${quote(n)}` })
        await tx.query(
          `insert into ${ref} (${b.now.map(quote).join(', ')}) overriding system value select ${values.join(', ')} from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, b.name, 't')} as r${b.pair ? ' on conflict do nothing' : ''}`,
          [some.map((r) => r.row), some.map((r) => r.map)])
        placed.set(b, [...placed.get(b) ?? [], ...some])
        waiting.set(b, rows.filter((_, i) => !now.has(i)))
        more = true
      }
    }
  }
  const own = [...known].find(([, t]) => t.name === root.table.name)![0], ownMaps = nameMaps(root.columns.map((columns) => ({ columns })), await columnNames(tx, cat.ref(root.table)))
  const mine = keys.filter((k) => k.child === own), params = [root.rows, ownMaps]
  /** 對象現在在，或是一起放回去的其中一筆。 */
  const near = (k: Key) => (k.of === own ? `(${there(k)} or exists (select from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, root.table, 't')} as q where ${k.names.map((n, i) => `q.${quote(k.to[i]!)} = r.${quote(n)}`).join(' and ')}))` : there(k))
  const ahead = async () => {
    const need = mine.filter((k) => !k.open.length), loose = mine.filter((k) => k.open.length)
    if (need.length && waiting.size) {
      const { rows } = await tx.query(`select from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, root.table, 't')} as r where not (${need.map(near).join(' and ')}) limit 1`, params)
      if (rows.length) await place(true)
    }
    if (!loose.length) return root.rows.map(() => [])
    const { rows } = await tx.query<{ off: boolean[] }>(`select array[${loose.map((k) => `not ${near(k)}`).join(', ')}] as off from unnest($1::text[], $2::text[]) with ordinality as t(old, map, n), lateral ${populate(cat, root.table, 't')} as r order by t.n`, params)
    return rows.map((r) => loose.flatMap((k, i) => (r.off[i] ? k.open : [])))
  }

  /** 剛放回去、連結先空著的，對象回來之後再接上。 */
  const rejoin = async (oid: string, name: string, rows: { row: string; map: string }[], pk: string[]) => {
    if (pk.length && rows.length) for (const k of keys.filter((x) => x.child === oid && x.open.length)) {
      await tx.query(
        `update ${cat.ref(name)} s set ${k.open.map((n) => `${quote(n)} = r.${quote(n)}`).join(', ')} from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, name, 't')} as r
          where ${pk.map((n) => `s.${quote(n)} = r.${quote(n)}`).join(' and ')} and ${k.open.map((n) => `s.${quote(n)} is null`).join(' and ')} and ${k.names.map((n) => `r.${quote(n)} is not null`).join(' and ')} and ${there(k)}`,
        [rows.map((r) => r.row), rows.map((r) => r.map)])
    }
  }
  const rest = async () => {
    await place(false)
    for (const [b, rows] of waiting) if (!b.pair) lost += rows.length
    for (const [b, rows] of placed) if (!b.pair && rows[0]!.id !== null) back.set(b.name, rows.map((r) => r.id!))
    for (const [b, rows] of placed) await rejoin(b.oid, b.name, rows, pkOf(b.oid))
    await rejoin(own, root.table.name, root.rows.map((row, i) => ({ row, map: ownMaps[i]! })), pkOf(own))

    // 變空白的連結接回來；刪除後改連到別筆的保留新的。
    const joined = new Map<string, string[]>()
    for (const l of deep.flatMap((d) => d.links)) {
      const name = known.get(String(l.table))?.name
      if (!name) continue
      const now = await columnNames(tx, cat.ref(name)), at = (n: number) => now.get(n)
      if (![...l.pk, ...l.key].every(at)) continue
      const [pk, key, set] = [l.pk, l.key, l.set].map((ns) => ns.map((n) => quote(at(n)!))) as [string[], string[], string[]]
      const target = keys.filter((k) => k.child === String(l.table) && k.names.length === key.length && key.every((n) => k.names.map(quote).includes(n)))
      const [map] = nameMaps([{ columns: [...new Set([...l.pk, ...l.key])].map((n) => ({ attnum: n, name: String(n) })) }], now)
      const { rows } = await tx.query<{ id: string }>(
        `update ${cat.ref(name)} s set ${set.map((n) => `${n} = r.${n}`).join(', ')} from unnest($1::text[]) as x(old), lateral (select x.old, $2::text as map) as t, lateral ${populate(cat, name, 't')} as r
          where ${pk.map((n) => `s.${n} = r.${n}`).join(' and ')} and ${set.map((n) => `s.${n} is null`).join(' and ')}${key.filter((n) => !set.includes(n)).map((n) => ` and s.${n} = r.${n}`).join('')}${target.map((k) => ` and ${there(k)}`).join('')} returning s.${pk[0]}::text as id`, [l.rows, map])
      if (pk.length === 1) joined.set(name, [...joined.get(name) ?? [], ...rows.map((r) => r.id)])
    }
    return { back, joined, lost }
  }
  return { ahead, rest }
}
