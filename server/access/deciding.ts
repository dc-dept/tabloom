import type pg from 'pg'
import { Catalog, ROWS_PREFIX } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

/**
 * 「部門是業務部」這種規則查的是對方當時代表名稱的那一欄。讀出每張被查的表格，規則查了它哪幾欄。
 * role 有值時只看限制這個角色的規則。
 */
export async function decidingColumns(db: Db, schema: string, role: string | null = null) {
  const { rows } = await db.query<{ policy: string; oid: string; table: string; own: boolean; fields: string[] }>(
    `select p.oid::text as policy, c.oid::text as oid, c.relname as table, p.polrelid = c.oid as own, array_agg(a.attname::text) as fields
       from pg_policy p join pg_depend d on d.classid = 'pg_policy'::regclass and d.objid = p.oid and d.refclassid = 'pg_class'::regclass
       join pg_class c on c.oid = d.refobjid join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum = d.refobjsubid
      where n.nspname = $1 and starts_with(p.polname, $2) and ($3::name is null or p.polname = $2 || $3)
        and (p.polrelid <> c.oid or exists (select from pg_constraint k where k.contype = 'f' and k.conrelid = c.oid and k.confrelid = c.oid))
      group by p.oid, c.oid, c.relname`, [schema, ROWS_PREFIX, role])
  return rows
}

/**
 * 調整結構時，代表名稱的欄位可能換成另一欄，例如原本是「單位」，後來加了「名稱」。
 * 規則不會跟著換，之後改名時保護的就不是規則真正在看的那一欄，所以有規則用到時不能換。
 */
export async function keepDeciding<T>(tx: pg.PoolClient, cat: Catalog, run: () => Promise<T>): Promise<T> {
  const moved = async (now: Catalog, used: Awaited<ReturnType<typeof decidingColumns>>) => used.flatMap(({ policy, oid, table: name, fields }) => {
    const table = now.tables.find((t) => t.name === name)
    // 只查主鍵的是配對與明細的規則，和名稱無關。
    if (!table?.labelField || fields.includes(table.labelField) || fields.every((f) => f === table.primaryKey)) return []
    return [{ key: `${policy} ${oid}`, table, fields }]
  })
  const used = await decidingColumns(tx, cat.schema)
  if (!used.length) return run()
  const before = new Set((await moved(cat, used)).map((m) => m.key))
  const result = await run()
  const [bad] = (await moved(await Catalog.load(tx, cat.schema, cat.meta), await decidingColumns(tx, cat.schema))).filter((m) => !before.has(m.key))
  if (bad) {
    const old = bad.fields.filter((f) => f !== bad.table.primaryKey).join('、')
    throw new UserError(`這樣改之後，「${bad.table.name}」會改用「${bad.table.labelField}」代表每一筆，但權限的設定是看「${old}」。請管理者先到「邀請同事、設定權限」拿掉用到「${bad.table.name}」的條件，改好再加回來。`, 409)
  }
  return result
}
