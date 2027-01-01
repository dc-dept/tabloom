// 讀懂 AI 提議的欄位調整，做不到的當場說明，讓它改好再送；這裡只讀，不改。
import { optionsAfter, type FieldAsk } from '../../shared/ai/ask.ts'
import { KINDS, type EditableKind } from '../../shared/table/kinds.ts'
import { CONVERTIBLE, isBorrowed, ownsTable, type Field } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import * as rows from '../row/rows.ts'
import type { Catalog } from '../table/catalog.ts'
import { checkName, previewConversion } from '../table/schema.ts'
import { find, type FieldInput } from './data.ts'

export async function readAsks(db: Db, cat: Catalog, name: string, input: FieldInput[]): Promise<{ changes: FieldAsk[]; /** 會少掉或換了寫法的，要先告訴本人。 */ notes: string[] }> {
  const table = find(cat, name)
  rows.checkOpen(table)
  if (!ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以調整它，本人不是。', 403)
  // 同一次裡前面改過的名稱，後面要認得；null 是這次才新增的，還沒有內容。
  const now = new Map<string, Field | null>(table.fields.map((f) => [f.name, f]))
  const changes: FieldAsk[] = [], notes: string[] = []
  for (const [i, c] of input.entries()) {
    const no = (why: string, status = 400) => new UserError(`第 ${i + 1} 項：${why}`, status)
    const free = (raw: string | undefined) => {
      const to = checkName(raw ?? '', '欄位')
      if (now.has(to)) throw no(`已經有「${to}」這個欄位。`, 409)
      return to
    }
    if (c.do === 'add') {
      const field = free(c.field), kind = c.kind as EditableKind | undefined, listed = kind === 'select' || kind === 'multi', links = kind === 'link' || kind === 'links'
      if (!kind) throw no('新增欄位要寫 kind。')
      if (links && !c.linkTable) throw no('要寫 linkTable，說明連到哪一張表。')
      if (links) find(cat, c.linkTable!)
      now.set(field, null)
      changes.push({ do: 'add', field, kind, ...(listed && { options: [...new Set((c.options ?? []).map((o) => o.trim()).filter(Boolean))] }), ...(links && { linkTable: c.linkTable! }) })
      continue
    }
    const f = now.get(c.field)
    if (f === undefined) throw no(`沒有「${c.field}」這個欄位。可以用的有：${[...now.keys()].join('、')}。`, 404)
    if (f === null) throw no(`「${c.field}」是這次才新增的，請直接把它寫成要的樣子。`)
    if (c.do === 'rename') {
      const to = free(c.to)
      if (f.formula || isBorrowed(f)) throw no(`「${c.field}」是算出來或從別張表帶來的，請本人在 tabloom 改。`, 409)
      now.delete(c.field); now.set(to, f);
      changes.push({ do: 'rename', field: c.field, to })
    } else if (c.do === 'kind') {
      const kind = c.kind as EditableKind | undefined
      if (!kind) throw no('換類型要寫 kind。')
      if (kind === f.kind) throw no(`「${c.field}」本來就是這種類型。`, 409)
      // 圖片要先確認看得到原圖，連到別張表要先對名稱，都要本人在畫面上挑。
      if (kind === 'image' || f.kind === 'image' || !CONVERTIBLE.includes(kind) || !CONVERTIBLE.includes(f.kind) || f.formula || isBorrowed(f) || f.cell) throw no(`「${c.field}」不能從這裡換成「${KINDS[kind].label}」，請本人在 tabloom 的欄位選單換。`, 409)
      const { failing, trimmed = 0, samples } = await previewConversion(db, cat, table, f, kind)
      if (failing + trimmed) notes.push(`「${c.field}」有 ${failing + trimmed} 筆看不懂${samples.length ? `，例如「${samples.slice(0, 3).join('」「')}」` : ''}，原文會另外留成一欄，請告訴本人。`)
      now.set(c.field, { ...f, kind })
      changes.push({ do: 'kind', field: c.field, kind })
    } else {
      if (f.kind !== 'select' && f.kind !== 'multi') throw no(`「${c.field}」不是單選或複選，沒有選項。`, 409)
      if (f.fixedOptions || isBorrowed(f)) throw no(`「${c.field}」的選項不能從這裡改，請本人處理。`, 409)
      const had = f.options ?? [], add = (c.options ?? []).map((o) => o.trim()).filter((o) => o && !had.includes(o)), rename = (c.rename ?? []).map((r) => ({ from: r.from, to: r.to.trim() }))
      for (const r of rename) {
        if (!had.includes(r.from)) throw no(`「${c.field}」沒有「${r.from}」這個選項。現在有：${had.join('、') || '還沒有選項'}。`, 404)
        if (!r.to || had.includes(r.to)) throw no(`「${c.field}」已經有「${r.to}」這個選項，兩個不能合在一起；要合併請本人處理。`, 409)
      }
      if (new Set(rename.map((r) => r.to)).size < rename.length || new Set(rename.map((r) => r.from)).size < rename.length) throw no('同一個選項只能改一次，兩個選項也不能改成一樣的名稱。')
      const change = { do: 'options' as const, field: c.field, ...(add.length && { add: [...new Set(add)] }), ...(rename.length && { rename }) }
      if (!add.length && !rename.length) throw no('沒有要加或要改名的選項，可能本來就有了。', 409)
      now.set(c.field, { ...f, options: optionsAfter(change, had).map((o) => o.name) })
      changes.push(change)
    }
  }
  return { changes, notes }
}
