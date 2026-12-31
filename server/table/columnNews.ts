import { isBorrowed, type ColumnNews, type Field, type FieldKind, type Table } from '../../shared/types.ts'
import type { ColumnChange, ColumnStep } from '../row/history.ts'

// 訂閱整張表的人，要知道欄位怎麼變了。調整前後各看一次有哪些欄位，所以不管從哪裡改（改名、換類型、連到別張表、拆表）都算得到。

interface Keyed { key: string; field: Field }
/** 算出來的與帶出來的沒有固定的編號，改名時一個不見、一個多出來；內容是同一種才當作改名。一般的欄位換掉一欄，也當作同一欄。 */
const alike = (a: Field, b: Field) => !!a.formula && !!b.formula || !!a.rollup && !!b.rollup || !!a.lookup && JSON.stringify(a.lookup) === JSON.stringify(b.lookup) || !isBorrowed(a) && !isBorrowed(b) && !a.formula && !b.formula

/** 一次調整裡，每一欄從什麼變成什麼。換類型時欄位可能重建，名稱相同就是同一欄。 */
export function reshapedBy(before: Keyed[], after: Keyed[]): Omit<ColumnChange, 'seen'>[] {
  const of = ({ name, kind }: Field) => ({ name, kind }), left = [...after], out: Omit<ColumnChange, 'seen'>[] = []
  const take = (is: (n: Keyed) => boolean) => { const i = left.findIndex(is); return i < 0 ? undefined : left.splice(i, 1)[0]!.field }
  const pairs: [Field, Field | undefined][] = before.map((b) => [b.field, take((n) => n.key === b.key)])
  for (const p of pairs) p[1] ??= take((n) => n.field.name === p[0].name)
  const lost = pairs.filter((p) => !p[1])
  if (lost.length === 1 && left.length === 1 && alike(lost[0]![0], left[0]!.field)) lost[0]![1] = left.pop()!.field
  for (const [was, now] of pairs) if (!now || was.name !== now.name || was.kind !== now.kind) out.push({ was: of(was), now: now ? of(now) : null })
  return [...out, ...left.map((n) => ({ was: null, now: of(n.field) }))]
}

/**
 * 這段時間欄位的變化合起來，只說讀取者現在看得到、當時也看得到的；刪除的沒有「現在」，看當時。
 * 自己改的不算，但名稱照樣跟著走。改了又改回來、新增又刪除的，就像沒有發生。
 */
export function columnNews(steps: ColumnStep[], table: Table, user: string): ColumnNews[] {
  interface Track { from: { name: string; kind: FieldKind } | null; now: { name: string; kind: FieldKind }; by: string[]; ok: boolean; gone: boolean }
  const tracks: Track[] = []
  for (const { was, now, seen, inside, ...s } of steps) {
    let t = was && tracks.find((x) => !x.gone && x.now.name === was.name)
    const told = inside && s.user !== user
    if (!t) {
      // 這段時間之後才新增的，下次再說。
      if (!was && !told) continue
      tracks.push(t = { from: was, now: was ?? now!, by: [], ok: true, gone: false })
    }
    if (was && !seen.includes(user)) t.ok = false
    if (now) t.now = now
    if (told) { if (!t.by.includes(s.by)) t.by.push(s.by); t.gone = !now }
    else if (!now) tracks.splice(tracks.indexOf(t), 1)
    else if (!t.by.length) t.from = now
  }
  return tracks.flatMap(({ from, now, by, ok, gone }): ColumnNews[] => {
    if (!by.length || !ok) return []
    if (gone) return from ? [{ how: 'deleted', name: from.name, was: from.name, by }] : []
    const mine = table.fields.find((f) => f.name === now.name)
    if (!mine) return []
    if (!from) return [{ how: 'added', name: now.name, was: now.name, by }]
    // 內容被遮住的人，也不必知道裡面是什麼類型。
    const kinds: [FieldKind, FieldKind] | undefined = from.kind !== now.kind && mine.kind !== 'masked' ? [from.kind, now.kind] : undefined
    return from.name !== now.name || kinds ? [{ how: 'changed', name: now.name, was: from.name, ...(kinds && { kinds }), by }] : []
  })
}
