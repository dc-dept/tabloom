import type { MeasureBody } from '../../shared/ai/ask.ts'
import type { Content, MeasureItem } from '../../shared/measure/api.ts'
import type { Condition, Piece, Recipe, Scope } from '../../shared/measure/recipe.ts'
import { piecesIn } from '../../shared/measure/recipe.ts'
import { leftText, spanOf, valueOf } from '../../shared/measure/say.ts'
import type { Access, Every, FilterOp } from '../../shared/types.ts'
import { gapsIn } from '../ai/covers.ts'
import { isDate, toNumber, sourcesOf, type Reader } from '../ai/data.ts'
import { shift } from '../ask/askWords.ts'
import { UserError } from '../errors.ts'
import { canSee, checkRecipe, onlyText, recipeText, work } from './work.ts'
import { sameName, type At, type Measures } from './store.ts'

// 給 AI 與其他系統用的算法：和網頁同一份，用同一個功能算，照金鑰看得到的範圍。

const ZONE = 'Asia/Taipei'
/** 沒有共用的算法時也要算給他。小的模型只看工具的說明會停下來，叫人自己拿兩個數字去除，所以寫在結果裡。 */
const STILL = '沒有共用的算法也能算：現在就用 work_measure 的 recipe 算出答案，並說出是怎麼算的，不要請對方自己算。例如完成率是 first 寫已完成的筆數，then 用 over 除以全部的筆數，percent 寫 true。'
type Value = string | number | boolean
interface Asked { field: string; op: FilterOp; value?: Value }
type AskedPiece = Omit<Piece, 'filters' | 'match'> & { filters?: Asked[]; match?: Piece['match'] }
export interface MeasureInput { name?: string; /** 沒有共用的算法時，這次要怎麼算。 */ recipe?: NonNullable<MeasureTell['recipe']>; from?: string; to?: string; filters?: Asked[]; by?: { field?: string; every?: Every } }
export interface MeasureTell {
  do: 'new' | 'change' | 'wrong' | 'word'; name: string
  recipe?: { first: AskedPiece; then?: { op: 'minus' | 'over'; piece: AskedPiece }; percent?: boolean }
  unit?: string; note?: string; also?: string[]; why?: string
  from?: string; to?: string; filters?: Asked[]; expected?: string | number; word?: string
}
export interface Desk { list: () => Promise<object>; work: (input: MeasureInput) => Promise<object>; tell: (input: MeasureTell) => Promise<object> }
export interface Who { database: string; /** 共用的金鑰是 null。 */ user: string | null; manager: () => Promise<boolean>; access: () => Promise<Access | null>; link: (id: string) => string; /** 先放進連結等本人按；回傳連結。 */ hold: (body: MeasureBody) => string; read: <T>(run: (reader: Reader) => Promise<T>) => Promise<T> }

const conditions = (filters: Asked[] = []): Condition[] => filters.map(({ field, op, value }) => ({ field, op, ...(value !== undefined && { value: String(value) }) }))
const pieceOf = ({ filters, match = 'all', ...p }: AskedPiece): Piece => ({ ...p, match, filters: conditions(filters) })
const recipeOf = ({ first, then, percent }: NonNullable<MeasureTell['recipe']>): Recipe => ({ first: pieceOf(first), ...(then && { then: { op: then.op, piece: pieceOf(then.piece) } }), ...(percent && { percent: true as const }) })
function scopeOf({ from, to, filters, by }: Omit<MeasureInput, 'name' | 'recipe'>): Scope {
  for (const d of [from, to]) if (d !== undefined && !isDate(d)) throw new UserError(`「${d}」不是正確的日期，請寫成 YYYY-MM-DD。`)
  if (by && (by.field === undefined) === (by.every === undefined)) throw new UserError('by 只寫一種：field 是依欄位分，every 是依時間分。')
  return { ...(from !== undefined && { from }), ...(to !== undefined && { until: shift(to, 1) }), ...(filters?.length && { filters: conditions(filters) }), ...(by && { by: by.every !== undefined ? { every: by.every } : { field: by.field! } }) }
}

/** AI 那邊沒有人的時鐘，用這個時區的今天。 */
export const clock = () => ({ today: new Intl.DateTimeFormat('sv', { timeZone: ZONE }).format(), timeZone: ZONE })

export function deskFor(measures: Measures, who: Who): Desk {
  const as = <T>(run: (at: At, reader: Reader) => Promise<T>) => who.read(async (reader) => run({ database: who.database, user: who.user ?? '0', db: reader.db, cat: reader.cat, access: who.user === null ? 'view' : await who.access(), manager: who.user !== null && await who.manager() }, reader))
  const pick = async (at: At, name: string) => {
    const { measures: all, words } = await measures.list(at), known = all.filter((m) => m.n && !m.broken)
    const shared = known.find((m) => [m.name, ...m.also].some((n) => sameName(n, name))), own = shared ? undefined : words.find((w) => w.sure && sameName(w.word, name))
    const m = shared ?? known.find((x) => x.id === own?.measure)
    if (!m) throw new UserError(`沒有「${name}」這個算法，或它用到沒有開放給你看的資料。${known.length ? `有的是：${known.slice(0, 50).map((x) => x.name).join('、')}。` : '現在沒有可以用的算法。'}${STILL}`, 404)
    return { m, filters: own?.filters ?? [], own }
  }
  const described = (m: MeasureItem) => ({ name: m.name, ...(m.also.length && { alsoCalled: m.also }), how: m.text, recipe: m.recipe, ...(m.note && { note: m.note }), ...(m.unit && { unit: m.unit }), version: m.n, since: m.at, ...(who.user !== null && m.owner && { owner: m.owner }), ...(m.waiting && { changing: '有人提出修改，還沒有決定；現在照原本的算' }), link: who.link(m.id) })
  return {
    list: () => as(async (at) => {
      const { measures: all, words } = await measures.list(at), known = all.filter((m) => m.n && !m.broken)
      return { measures: known.map(described), ...(words.length && { myWords: words.filter((w) => w.sure).map((w) => ({ word: w.word, means: known.find((m) => m.id === w.measure)?.name, ...(w.filters.length && { filters: w.filters }) })) }), message: known.length ? `這些是這個資料庫裡共用的算法，只算這個資料庫的資料，不是公司的正式數字。這裡沒有問的那個數字時，${STILL}` : `還沒有共用的算法。${STILL}` }
    }),
    work: ({ name, recipe, ...input }) => as(async (at, reader) => {
      if ((name === undefined) === (recipe === undefined)) throw new UserError('name 與 recipe 只寫一個。')
      const once = recipe && recipeOf(recipe)
      if (once && !canSee(at.cat, once)) throw new UserError('用到的表或欄位不存在，或沒有開放給你看。請照 list_tables 列出的寫。', 404)
      if (once) checkRecipe(at.cat, once)
      const { m, filters, own } = once ? { m: { id: '', name: '這次的算法', text: recipeText(at.cat, once), recipe: once, unit: '', note: '不是大家共用的算法，回答時要說出是怎麼算的。', n: 0, waiting: false }, filters: [], own: undefined } : await pick(at, name!), asked = scopeOf(input), all = [...filters, ...asked.filters ?? []]
      const scope = { ...asked, ...(all.length && { filters: all }) }, r = once ? await work(at.db, at.cat, once, scope, clock()) : await measures.work(at, m.id, scope, clock())
      const used = [...new Set(piecesIn(m.recipe).map((p) => p.table))].map((t) => at.cat.table(t))
      await reader.used?.(used)
      const gaps: Record<string, string[]> = {}
      if (scope.from || scope.until || scope.by && 'every' in scope.by) for (const p of piecesIn(m.recipe)) if (p.date && at.cat.table(p.table).fields.some((f) => f.name === p.date)) gaps[p.table] = [...new Set([...gaps[p.table] ?? [], ...(await gapsIn(reader, at.cat.table(p.table), p.date, scope)).cautions])]
      const where = [spanOf(scope), all.length ? onlyText(at.cat, m.recipe, all) : ''].filter(Boolean).join('，')
      return {
        summary: `${once ? '' : '照這個資料庫裡共用的算法，'}「${m.name}」${where && `（${where}）`}${r.value === null ? '沒有數字：' : '是 '}${valueOf(r, m.unit, m.recipe.percent)}。`, name: m.name, ...(own && { said: `本人說的「${own.word}」就是「${m.name}」` }), value: r.value === null ? null : toNumber(r.value), ...(r.why && { cannot: valueOf({ value: null, why: r.why, pieces: [] }, '') }),
        ...(m.unit && { unit: m.unit }), how: m.text, ...(m.note && { note: m.note }), ...(m.n && { version: m.n }), pieces: piecesIn(m.recipe).map((p, i) => ({ table: p.table, value: r.pieces[i] == null ? null : toNumber(r.pieces[i]) })),
        ...(r.groups && { groupCount: r.groupCount, groups: r.groups.map((g) => ({ group: g.label, value: g.value === null ? null : toNumber(g.value), ...(g.why && { cannot: valueOf({ value: null, why: g.why, pieces: [] }, '') }) })) }),
        ...(r.left.length && { notCounted: leftText(r) }), ...(r.partial && { partial: '這把金鑰只看得到一部分資料，所以這個數字不是全部；回答時一定要說。' }), ...(m.waiting && { changing: '有人提出修改這個算法，還沒有決定；這是照現在的算法。' }),
        ...(m.id && { link: who.link(m.id) }), sources: await sourcesOf(reader, used, {}, gaps),
      }
    }),
    tell: async (input) => {
      const { do: what, name, why = '', note = '', unit = '', also = [] } = input
      const content = (old?: Content): Content => ({ recipe: input.recipe ? recipeOf(input.recipe) : old!.recipe, unit: input.unit ?? old?.unit ?? unit, note: input.note ?? old?.note ?? note, also: input.also ?? old?.also ?? also })
      return as(async (at) => {
        if (what === 'new') {
          if (!input.recipe) throw new UserError('新的算法要寫 recipe。')
          const id = await measures.add(at, name, content(), { ai: true, why, zone: ZONE })
          return { state: 'waiting', message: `「${name}」準備好了，還沒有開始用。請本人打開 link，看過算出來的數字，按「開始用」。`, link: who.link(id) }
        }
        const { m } = await pick(at, name), link = who.link(m.id)
        if (what === 'word') {
          if (!input.word) throw new UserError('word 要寫他平常怎麼說。')
          await measures.say(at, { word: input.word, measure: m.id, filters: conditions(input.filters) }, clock(), true)
          return { state: 'waiting', message: `「${input.word}」還沒有開始用。請本人打開 link，按「對，就是這個意思」。只有他自己看得到。`, link }
        }
        // 送了別人就看得到，所以這兩種都由本人看過整份內容再按。
        const waiting = (says: MeasureBody['says'], send: MeasureBody['send']) => ({ state: 'waiting', message: '還沒有送出。請把 link 給本人，他看過整份內容、按「送出」才會告訴負責人。現在的算法沒有改，這次仍然照現在的數字回答。不需要再送一次。', link: who.hold({ about: 'measure', measure: m.id, name: m.name, says: says.filter((x) => x.text), send }) })
        if (what === 'wrong') {
          const scope = scopeOf({ from: input.from, to: input.to, filters: input.filters }), expected = input.expected === undefined ? null : String(input.expected)
          await measures.doubted(at, m.id, scope, expected, note, clock())
          return waiting([{ label: '算的範圍', text: [spanOf(scope), scope.filters?.length ? onlyText(at.cat, m.recipe, scope.filters) : ''].filter(Boolean).join('，') || '全部' }, { label: '應該是', text: expected ?? '' }, { label: '說明', text: note.trim() }], { do: 'wrong', scope, expected, note })
        }
        const next = await measures.changing(at, m.id, content(m)), to = (label: string, now: string, then: string) => ({ label, text: now === then ? '' : `${now || '（沒有）'} → ${then || '（拿掉）'}` })
        return waiting([to('算法', m.text, recipeText(at.cat, next.recipe)), to('單位', m.unit, next.unit), to('說明', m.note, next.note), to('也叫做', m.also.join('、'), next.also.join('、')), { label: '為什麼', text: why.trim() }], { do: 'change', base: m.n, next, why, zone: ZONE })
      })
    },
  }
}
