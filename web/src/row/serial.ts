import { codeAt, parts, serialOf, type Serial } from '../../../shared/table/serial.ts'
import type { CellValue, Change, Field, Row } from '../../../shared/types.ts'

export { codeAt, serialOf, type Serial }

/** 哪一欄接著編；by 是照哪一欄分開編（例如每個部門各編各的），codes 是每一種編到哪裡，沒有分開時只有 ''。 */
export interface Numbered { field: string; by?: string; codes: Record<string, Serial> }

export function byKind<T>(list: T[], kindOf: (x: T) => string) {
  const kinds = new Map<string, T[]>()
  for (const x of list) kinds.set(kindOf(x), [...kinds.get(kindOf(x)) ?? [], x])
  return kinds
}

/** 每一種的開頭都不一樣，例如行政部是 A-01、業務部是 B-01，就是照那一欄分開編。 */
export function groupedOf(rows: Pick<Row, 'values'>[], field: string, fields: Field[], today: string): Numbered | null {
  for (const by of fields.filter((f) => f.name !== field && ['select', 'link', 'text'].includes(f.kind) && !f.formula && !f.via)) {
    const kinds = byKind(rows.filter((r) => (r.values[by.name] ?? '') !== ''), (r) => String(r.values[by.name]))
    if (kinds.size < 2 || rows.length < kinds.size * 3) continue
    const codes = [...kinds].map(([kind, own]) => {
      const values = own.map((r) => String(r.values[field]))
      // 只有一兩筆的也看得出開頭；同一種卻有好幾種開頭，就不是這樣分的。
      return [kind, new Set(values.map((v) => parts(v)?.prefix.replace(/\d+/g, '9'))).size === 1 ? serialOf(values, today, 1) : null] as const
    })
    if (codes.every(([, c]) => c) && new Set(codes.map(([, c]) => c!.prefix)).size === kinds.size) return { field, by: by.name, codes: Object.fromEntries(codes) as Record<string, Serial> }
  }
  return null
}

/** 分開編的優先看；都一起編的就是一種。rows 是新的在前面。 */
export function numberedOf(rows: Pick<Row, 'values'>[], field: string, fields: Field[], today: string): Numbered | null {
  const plain = serialOf(rows.map((r) => String(r.values[field])), today)
  return groupedOf(rows, field, fields, today) ?? (plain && { field, codes: { '': plain } })
}

const kindOf = (s: Numbered, values: Record<string, CellValue>) => (s.by === undefined ? '' : String(values[s.by] ?? ''))
/** 這一筆要用哪一種編法；還沒填部門時不知道，就先不編。 */
export const codeFor = (s: Numbered | null, values: Record<string, CellValue>): Serial | undefined => s?.codes[kindOf(s, values)]
/** 用掉一號。 */
export const used = (s: Numbered, values: Record<string, CellValue>): Numbered => { const code = codeFor(s, values); return code ? { ...s, codes: { ...s.codes, [kindOf(s, values)]: { ...code, next: code.next + 1 } } } : s }

/** 交給伺服器，號碼剛被用掉時從最後一號接著編。 */
export const numberingOf = (field: string, { prefix, width }: Serial) => ({ field, prefix, width })

/** 照順序替這些編號；codes 是每一筆編到幾號。 */
export function assign(serial: Numbered, rows: Row[]): { codes: { row: Row; code: Serial; text: string }[]; change: Change } {
  let now = serial
  const codes = rows.flatMap((row) => { const code = codeFor(now, row.values); now = used(now, row.values); return code ? [{ row, code, text: codeAt(code) }] : [] })
  const { field } = serial
  return { codes, change: {
    number: [...new Map(codes.map((x) => [x.code.prefix, numberingOf(field, x.code)])).values()],
    update: codes.map(({ row, text }) => ({ id: row.id!, values: { [field]: text }, expect: { [field]: row.values[field] ?? null } })),
  } }
}

/** 名稱看起來是接著編的號碼。 */
export const isSerialName = (name: string) => /號$|編號|^(no|id|code)\.?$|serial|number$/i.test(name) && !/電話|手機|分機|統一編號|傳真|車號|車牌|帳號|門號|型號|座號|批號|身分|房號|樓號|尺寸|貨號|料號/.test(name)
