import { randomUUID } from 'node:crypto'
import { FILES, LEVELS, MISSING, PRACTICE_DAYS, PRACTICE_PREFIX, RUN_FIELDS, RUNS, stepsOf, TWICE, TYPO, type Practice, type PracticeNow } from '../../shared/learn/practice.ts'
import { sampleDay, type Computed, type SampleValue, type Template, type TemplateField, type TemplateTable } from '../../shared/learn/templates.ts'
import { type CellValue, type Field, type Practiced, type Row, type Table, type ViewKind } from '../../shared/types.ts'
import { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { getRows, updateRow } from '../row/rows.ts'
import { dropField, dropTable } from '../table/schema.ts'
import { freeName } from './templates.ts'
import { tableOid } from '../row/trash.ts'

// 動手練習。每一關開始時，把自己練習的表格整組換成「上一關做完」的樣子，所以重來或跳到哪一關都一樣。
// 練習的表格放在同一個資料庫裡，記在「全部資料」的 config.sample.practice；catalog.ts 的 forMe 讓別人看不到它們。
// 進度記在 users.display 的 lessons，和導讀放在一起，不必改設定資料庫的結構。

const day = (n: number): SampleValue => ({ day: n })
const to = (name: string | null): SampleValue => (name === null ? null : { to: [name] })
const RESULTS = ['達標', '未達標'], RUN = '測試紀錄', SPEC = '規格', JOB = '工作單', NEED = '需求', SAY = '對外說法', CLIENT = '客戶名單', ASKED = '客戶需求'
const table = (name: string, note: string, fields: TemplateField[], rows: SampleValue[][], more: Partial<TemplateTable> = {}): TemplateTable => ({ name, note, fields, rows, views: [], ...more })
const texts = (...names: string[]): TemplateField[] => names.map((name) => ({ name, kind: 'text' }))
const number = (name: string): TemplateField => ({ name, kind: 'number' }), date = (name: string): TemplateField => ({ name, kind: 'date' }), check = (name: string): TemplateField => ({ name, kind: 'checkbox' })
const choose = (name: string, ...options: string[]): TemplateField => ({ name, kind: 'select', options }), link = (name: string, from = name): TemplateField => ({ name, kind: 'link', from })

/** 第二關剛開始時，第一關的都填好了。 */
const runs = () => table(RUN, '每測一次一筆。', RUN_FIELDS.map(([name, kind]) => ({ name, kind: kind as 'text' | 'date' | 'number' })), RUNS)

const NEEDS: [string, string, string][] = [['CR-012', '過熱不降速', '海豚雲端'], ['CR-014', '開機更快', '山貓伺服器'], ['CR-015', '讀取延遲更穩', '赤松電信']]
const needs = () => table(NEED, '客戶的一個要求一筆。', texts('需求', '內容', '客戶'), NEEDS)
/** 規格、做什麼、需求、負責人、結果。 */
const SPECS: [string, string, string, string, string][] = [
  ['SP-031', '晶片功耗', 'CR-012', '陳柏宇', '達標'], ['SP-032', '過熱降速', 'CR-012', '吳思齊', '未達標'], ['SP-033', '散熱片', 'CR-012', '黃亭瑜', '達標'], ['SP-034', '連續寫入', 'CR-012', '蔡明哲', '未達標'],
  ['SP-038', '晶片啟動', 'CR-014', '陳柏宇', '達標'], ['SP-039', '載入時間', 'CR-014', '謝佳霖', '未達標'], ['SP-041', '讀取延遲', 'CR-015', '吳思齊', '未達標'],
]
/** more 是這一關要勾的欄位，放在前面，畫面窄的時候不用往右捲。 */
const specs = (linked: boolean, more?: string, done = false) => table(SPEC, '客戶的要求拆成的規格，一條一筆。',
  [...texts('規格'), ...(more ? [check(more)] : []), ...texts('做什麼'), linked ? link('需求') : texts('需求')[0]!, ...texts('負責人'), choose('結果', ...RESULTS)],
  SPECS.map(([no, name, need, who, result]) => [no, ...(more ? [false] : []), name, linked ? to(need) : need, who, done && need === 'CR-012' ? '達標' : result]))

/** 工作的單號、名稱、規格、負責人、狀態。 */
const JOBS: [string, string, string | null, string, string][] = [
  ['FW-128', '過熱降速', 'SP-032', '吳思齊', '進行中'], ['FW-133', '載入時間', 'SP-039', '謝佳霖', '進行中'], ['FW-136', '讀取延遲', 'SP-041', '吳思齊', '待處理'],
  ['FW-140', '溫度讀值跳動', null, '吳思齊', '進行中'], ['HW-064', '散熱片', 'SP-033', '黃亭瑜', '完成'], ['QA-210', '連續寫入測試', 'SP-034', '蔡明哲', '待處理'],
]
const jobs = () => table(JOB, '為了做到規格，誰在做什麼。', [...texts('單號', '工作', '規格', '負責人'), choose('狀態', '待處理', '進行中', '完成')], JOBS)
/** 韌體做完才能測，測完才能送樣。 */
const FIRMWARE = { name: '過熱降速', end: 2 }, TESTING = { name: '連續寫入測試', start: 3 }
const plan = () => table(JOB, '送樣前要做完的事。', [...texts('工作'), date('開始日'), date('預計完成日'), ...texts('負責人')], [
  ['散熱片', day(-9), day(-3), '黃亭瑜'], [FIRMWARE.name, day(-4), day(FIRMWARE.end), '吳思齊'], [TESTING.name, day(TESTING.start), day(6), '蔡明哲'], ['送樣', day(14), day(14), '江書瑋']])

const HEAT: [string, string, number | null, number | null][] = [
  ['25°C', '1TB', 99, 99], ['25°C', '2TB', 9.8, 99], ['25°C', '4TB', 98, 99], ['25°C', '8TB', 97, 99],
  ['35°C', '1TB', 97, 99], ['35°C', '2TB', 96, 98], ['35°C', '4TB', 95, 98], ['35°C', '8TB', 93, 97],
  ['45°C', '1TB', 93, 97], ['45°C', '2TB', 91, 96], ['45°C', '4TB', 88, 95],
]
/** 需求、客戶、最差實測、對外說法、狀態。 */
const SAYINGS: [string, string, number | null, string | null, string][] = [
  ['過熱不降速', '海豚雲端', 91.8, null, '草稿'], ['斷電不掉資料', '海豚雲端', null, '已寫入的資料不會遺失', '可以對外'], ['閒置更省電', '海豚雲端', null, '閒置時每片 4.8 瓦以下', '可以對外'],
  ['線上更新韌體', '海豚雲端', null, '更新時不必停機', '可以對外'], ['寫入更耐久', '白鷺儲存', null, null, '還不能說'], ['開機更快', '山貓伺服器', null, null, '還不能說'],
]

type Setup = { tables: TemplateTable[]; computed: Computed[] }
const SETUPS: Record<number, () => Setup> = {
  1: () => ({ tables: [], computed: [] }),
  2: () => ({ tables: [runs()], computed: [] }),
  3: () => ({ tables: [specs(false, '優先')], computed: [] }),
  4: () => ({ tables: [needs(), specs(false), jobs()], computed: [] }),
  5: () => ({ tables: [table('高溫速度', '連續寫入時還剩全速的百分之幾，低於 90 就是沒達標。', [choose('溫度', '25°C', '35°C', '45°C'), choose('容量', '1TB', '2TB', '4TB', '8TB'), number('寫入%'), number('讀取%')], HEAT)], computed: [] }),
  6: () => ({ tables: [plan(),
    table('變更單', '要改規格時送一張，核准了才能改。', [...texts('單號', '變更內容'), number('等了幾天')], [['EC-0462', '載入時間放寬', 7], ['EC-0464', '離峰再整理', 4], ['EC-0466', '加密引擎換新版', 1], ['EC-0467', '散熱片換料', 3]]),
  ], computed: [] }),
  7: () => ({ tables: [
    table(SPEC, '目標是至少要到多少。', [...texts('規格', '做什麼'), number('目標')], [['SP-032', '過熱降速', 90], ['SP-034', '連續寫入', 90], ['SP-043', '混合讀寫', 85]]),
    table(RUN, '每測一次一筆。', [...texts('測試'), check('不採用'), link('規格'), number('實測值'), ...texts('韌體')], [
      ...([[84.3, '0.9.1'], [84, '0.9.1'], [84.6, '0.9.1'], [92.4, '0.9.3'], [91.8, '0.9.3'], [92.1, '0.9.3']] as const).map(([v, by], i): SampleValue[] => [`SP-032 第 ${i + 1} 次`, false, to('SP-032'), v, by]),
      ...[91.9, 91.6, 91.7].map((v, i): SampleValue[] => [`SP-034 第 ${i + 1} 次`, false, to('SP-034'), v, '0.9.3'])]),
  ], computed: [] }),
  8: () => sayings(false),
  9: () => { const { tables, computed } = sayings(true); return { computed, tables: [needs(),
    table('客戶改需求', '客戶改口時，業務在這裡登記。', [...texts('改了什麼', '改成什麼', '客戶')], [['閒置更省電', '4.5 瓦以下', '銀杏醫療']]), specs(true, '要重新確認', true), plan(), ...tables] } },
  10: () => ({ tables: [], computed: [] }),
}
/** 保守值是最差實測減掉餘裕；PM 寫好對外說法，業務才看得到能說什麼。 */
const sayings = (said: boolean): Setup => ({
  tables: [table(SAY, 'PM 留一點餘裕，寫成業務能告訴客戶的一句話。', [...texts('需求'), number('餘裕'), ...texts('對外說法'), choose('狀態', '還不能說', '草稿', '可以對外'), choose('客戶', '海豚雲端', '山貓伺服器', '白鷺儲存'), number('最差實測')],
    SAYINGS.map(([need, customer, worst, say, state], i) => [need, i || !said ? null : 0.8, i || !said ? say : '45°C 維持 91% 以上', i || !said ? state : '可以對外', customer, worst]), { order: ['需求', '餘裕', '保守值', '對外說法', '狀態', '客戶', '最差實測'] })],
  computed: [{ table: SAY, name: '保守值', formula: { first: '最差實測', steps: [{ op: '-', field: '餘裕' }], needAll: true } }],
})

/** 第八關有人想改說法時，要先經過同意。 */
export const gate = { level: 8, table: SAY, fields: ['對外說法'] }

export function setupOf(level: number): Template {
  const make = SETUPS[level]
  if (!make) throw new UserError('找不到這一關。', 404)
  return { id: 'practice', name: LEVELS[level - 1]!.name, pic: 'link', group: '', about: '', gives: [], words: '', ...make() }
}

// ---- 有沒有做對 ----

interface Seen { tables: Table[]; today: string; rows: (part: string) => Promise<Row[]>; at: (part: string) => Table | undefined; /** 這張表退回了幾件。 */ refused: (part: string) => Promise<number> }
type Test = (s: Seen) => boolean | Promise<boolean>

const field = (t: Table | undefined, name: string): Field | undefined => t?.fields.find((f) => f.name === name)
/** 第一欄是 name 的那一筆。 */
const find = async (s: Seen, part: string, name: string) => { const by = s.at(part)?.fields.find((f) => !f.primaryKey)?.name; return by === undefined ? undefined : (await s.rows(part)).find((r) => String(r.values[by] ?? '').trim() === name) }
const shown = (r: Row | undefined, f: string) => (r ? String(r.labels[f] ?? r.values[f] ?? '').trim() : '')
const amount = (r: Row | undefined, f: string) => (r?.values[f] === null || r?.values[f] === undefined ? NaN : Number(r.values[f]))
const viewOf = (s: Seen, part: string, kinds: ViewKind[], ok: (v: Table['views'][number]) => boolean = () => true) => !!s.at(part)?.views.some((v) => kinds.includes(v.kind) && ok(v))
const linked = (part: string, name: string, target: string): Test => (s) => { const f = field(s.at(part), name); return !!f?.linkTable && f.linkTable === s.at(target)?.name && !f.lookup }
/** 只勾這幾筆，多勾了也不算。 */
const ticked = (part: string, name: string, wanted: string[]): Test => async (s) => {
  const on = (await s.rows(part)).filter((r) => r.values[name] === true), these = await Promise.all(wanted.map((w) => find(s, part, w)))
  return on.length === wanted.length && these.every((r) => r && on.some((o) => o.id === r.id))
}
const every = (...tests: Test[]): Test => async (s) => { for (const t of tests) if (!await t(s)) return false; return true }
const value = (part: string, row: string, name: string, wanted: number): Test => async (s) => amount(await find(s, part, row), name) === wanted
/** 篩選剛好是這個內容。 */
const only = (v: Table['views'][number], name: string, wanted: string) => v.config.match === 'all' && v.config.filters.some((f) => f.field === name && ['is', 'oneOf', 'contains'].includes(f.op) && f.value === wanted)
const unmet = (v: Table['views'][number]) => only(v, '結果', '未達標')
/** 高溫速度裡，某個溫度、某個容量的那一筆。 */
const heat = async (s: Seen, at: string, size: string) => (await s.rows('高溫速度')).find((r) => r.values['溫度'] === at && r.values['容量'] === size)
/** 韌體比原本晚。 */
const delayed: Test = async (s) => shown(await find(s, JOB, FIRMWARE.name), '預計完成日') > sampleDay(s.today, FIRMWARE.end)
/** 測試在韌體做完之後，也沒有拖過頭。 */
const inTurn: Test = async (s) => {
  const [firmware, testing] = [await find(s, JOB, FIRMWARE.name), await find(s, JOB, TESTING.name)]
  return !!shown(testing, '開始日') && shown(testing, '開始日') >= shown(firmware, '預計完成日') && shown(testing, '預計完成日') >= shown(testing, '開始日')
}
const calculated = (s: Seen, ok: (f: NonNullable<Field['formula']>) => boolean) => !!s.at(SPEC)?.fields.some((f) => f.formula && ok(f.formula))

const TESTS: Record<string, Test> = {
  '1/import': (s) => !!s.at(RUN),
  '1/slip': value(RUN, 'SP-032 第 1 次', '實測值', 0),
  '1/undo': value(RUN, 'SP-032 第 1 次', '實測值', 84.3),
  '1/edit': value(RUN, TYPO, '實測值', 4.5),
  '1/add': value(RUN, MISSING, '實測值', 84.6),

  '2/choice': (s) => field(s.at(RUN), '結果')?.kind === 'select',
  '2/merge': async (s) => { const f = field(s.at(RUN), '結果'); return f?.options?.length === 2 && RESULTS.every((o) => f.options!.includes(o)) && (await s.rows(RUN)).every((r) => ['', ...RESULTS].includes(shown(r, '結果'))) },
  '2/form': (s) => viewOf(s, RUN, ['form'], (v) => { const must = v.config.form?.must?.['原因']; return must?.field === '結果' && must.op === 'is' && must.values?.join() === '未達標' }),
  '2/fill': async (s) => (await s.rows(RUN)).some((r) => shown(r, '結果') === '未達標' && !!shown(r, '原因')),

  '3/filter': (s) => viewOf(s, SPEC, ['grid'], (v) => !v.config.search && unmet(v)),
  '3/group': (s) => viewOf(s, SPEC, ['grid'], (v) => unmet(v) && v.config.group === '負責人'),
  '3/who': ticked(SPEC, '優先', ['SP-032', 'SP-041']),

  '4/need': linked(SPEC, '需求', NEED),
  '4/spec': linked(JOB, '規格', SPEC),
  '4/miss': async (s) => shown(await find(s, JOB, 'FW-140'), '規格') === 'SP-032',
  '4/count': (s) => !!s.at(NEED)?.fields.some((f) => f.rollup && !f.rollup.total && f.rollup.table === s.at(SPEC)?.name && f.rollup.only?.field === '結果' && f.rollup.only.value === '達標'),

  '5/wide': (s) => viewOf(s, '高溫速度', ['wide'], ({ config: { wide: w } }) => !!w && [w.rows.join(), w.column].toSorted().join() === ['容量', '溫度'].toSorted().join() && !!s.at('高溫速度')!.sets.some((x) => w.sets?.includes(x.id) && ['寫入%', '讀取%'].every((c) => x.parts.some((p) => p.field === c)))),
  '5/mark': (s) => !!s.at('高溫速度')?.marks.some((m) => m.field === '寫入%' && ['lt', 'lte'].includes(m.op) && Number(m.value) === 90),
  '5/cells': async (s) => { const r = await heat(s, '45°C', '8TB'); return amount(r, '寫入%') === 84 && amount(r, '讀取%') === 93 },
  '5/fix': async (s) => amount(await heat(s, '25°C', '2TB'), '寫入%') === 98,
  '5/turn': (s) => viewOf(s, '高溫速度', ['wide'], ({ config: { wide: w } }) => w?.rows.join() === '容量' && w.column === '溫度'),

  '6/gantt': every((s) => viewOf(s, JOB, ['timeline'], (v) => v.config.by === '開始日' && v.config.timeline?.end === '預計完成日'), delayed),
  '6/order': inTurn,
  '6/bar': (s) => viewOf(s, '變更單', ['chart'], ({ config: { by, chart: c } }) => by === '單號' && c?.total?.field === '等了幾天'),

  '7/old': ticked(RUN, '不採用', [1, 2, 3].map((n) => `SP-032 第 ${n} 次`)),
  '7/worst': (s) => !!s.at(SPEC)?.fields.some(({ rollup: r }) => r?.table === s.at(RUN)?.name && r?.total?.op === 'min' && r.total.field === '實測值' && r.only?.field === '不採用' && r.only.value === 'false'),
  '7/margin': (s) => calculated(s, (f) => !f.bands && !!f.needAll && f.steps.length === 1 && f.steps[0]!.op === '-' && f.steps[0]!.field === '目標'),
  '7/judge': async (s) => calculated(s, (f) => !!f.bands) && (await s.rows(SPEC)).some((r) => shown(r, '規格') === 'SP-032' && Object.values(r.values).includes('達標')),
  '7/twice': (s) => !!s.at(RUN)?.rules.some((r) => r.kind === 'unique' && r.fields.join() === '測試'),

  '8/spare': value(SAY, '過熱不降速', '餘裕', 0.8),
  '8/say': async (s) => { const r = await find(s, SAY, '過熱不降速'); return /91\s*[%％]/.test(shown(r, '對外說法')) && shown(r, '狀態') === '可以對外' },
  '8/reply': (s) => viewOf(s, SAY, ['grid'], (v) => only(v, '客戶', '海豚雲端') && only(v, '狀態', '可以對外')),
  '8/refuse': async (s) => await s.refused(SAY) > 0 && !shown(await find(s, SAY, '過熱不降速'), '對外說法').includes('93'),

  '9/ask': async (s) => (await s.rows('客戶改需求')).some((r) => shown(r, '改了什麼').includes('過熱') && shown(r, '改成什麼').includes('50')),
  '9/mark': ticked(SPEC, '要重新確認', ['SP-031', 'SP-032', 'SP-033', 'SP-034']),
  '9/plan': every(delayed, inTurn),
  // 45°C 照舊，50°C 要說還在驗證，不能先答應。
  '9/answer': async (s) => { const say = shown(await find(s, SAY, '過熱不降速'), '對外說法'); return /45.*91/.test(say) && /50[^，。；]*(驗證|確認|測)/.test(say) },

  '10/move': (s) => [CLIENT, ASKED, RUN].every((part) => !!s.at(part)),
  // 兩份都有的以業務的為準；只有一邊有的也要留著。
  '10/list': async (s) => shown(await find(s, CLIENT, '山貓伺服器'), '業務') === '周以恆' && !!await find(s, CLIENT, '赤松電信') && !!await find(s, CLIENT, '銀杏醫療'),
  '10/need': linked(ASKED, '客戶', CLIENT),
  '10/run': linked(RUN, '需求', ASKED),
  // 少了一筆不算，不能把別的測試一起合併掉。
  '10/merge': async (s) => { const names = (await s.rows(RUN)).map((r) => shown(r, '測試')); return names.filter((n) => n === TWICE).length === 1 && FILES[10]!.at(-1)!.rows.every(([n]) => names.includes(n as string)) },
  '10/guard': (s) => !!s.at(RUN)?.rules.some((r) => r.kind === 'unique' && r.fields.join() === '測試'),
}
export const testOf = (level: number, step: string) => TESTS[`${level}/${step}`]

// ---- 進度 ----

/** 以前「辦一場活動」那九關記在 practice；故事不同，過了的不算進來。 */
interface Saved { done?: number[]; now?: { run: string; db: string; level: number; today: string; /** 什麼時候開始的。 */ since: string; steps: string[] } }

async function read(db: Db, user: string): Promise<Saved> {
  const { rows: [r] } = await db.query<{ saved: Saved | null }>(`select display -> 'lessons' as saved from tabloom.users where id = $1`, [user])
  return r?.saved ?? {}
}
const save = (db: Db, user: string, part: Saved) => db.query(`update tabloom.users set display = display || jsonb_build_object('lessons', coalesce(display -> 'lessons', '{}') || $2::jsonb) where id = $1`, [user, JSON.stringify(part)])

/** 記下做到的一步；同一步只有第一次回傳 true。 */
async function reach(db: Db, user: string, run: string, step: string) {
  return !!(await db.query(`update tabloom.users set display = jsonb_set(display, '{lessons,now,steps}', (display #> '{lessons,now,steps}') || to_jsonb($3::text))
    where id = $1 and display #>> '{lessons,now,run}' = $2 and not (display #> '{lessons,now,steps}') ? $3`, [user, run, step])).rowCount
}
/** 過關只會越來越多，兩個分頁同時送也不會少記。 */
const pass = (db: Db, user: string, level: number) => db.query(`update tabloom.users set display = jsonb_set(display, '{lessons,done}',
  (select jsonb_agg(distinct x) from jsonb_array_elements(coalesce(display #> '{lessons,done}', '[]') || $2::jsonb) as t (x))) where id = $1`, [user, JSON.stringify([level])])

export async function begin(db: Db, user: string, database: string, level: number, today: string) {
  const { rows: [t] } = await db.query<{ since: string }>('select now()::text as since')
  await save(db, user, { now: { since: t!.since, run: randomUUID(), db: database, level, today, steps: [] } })
}
/** 第一關改錯了還沒復原就離開：復原的紀錄不在了，回來先把內容放回去，再改錯一次。 */
export async function redo(settings: Db, target: Db, cat: Catalog, user: string) {
  const { now } = await read(settings, user), table = mineIn(cat, user).find((t) => t.practice!.part === RUN)
  if (!table?.primaryKey || now?.db !== cat.meta.database || now.level !== 1 || !now.steps.includes('slip') || now.steps.includes('undo')) return
  const { rows: [r] } = await target.query<{ id: string; now: string | null }>(`select ${quote(table.primaryKey)}::text as id, ${quote('實測值')}::text as now from ${cat.ref(table)} where ${quote('測試')} = $1 limit 1`, ['SP-032 第 1 次'])
  // 剛好在這時候復原好了，就算做到了。
  if (r && Number(r.now) === 84.3) return
  if (r) await updateRow(target, cat, table, r.id, { 實測值: 84.3 })
  await settings.query(`update tabloom.users set display = jsonb_set(display, '{lessons,now,steps}', (display #> '{lessons,now,steps}') - 'slip') where id = $1 and display #>> '{lessons,now,run}' = $2`, [user, now.run])
}
export const stop = (db: Db, user: string) => db.query(`update tabloom.users set display = display #- '{lessons,now}' where id = $1`, [user])

const mineIn = (cat: Catalog, user: string) => cat.tables.filter((t) => t.practice?.user === user)

/**
 * 自己匯入的練習檔（第一關和第十關）要認得出來，之後才會跟著清掉。認錯會刪掉別人的資料，
 * 所以要是這個人開始練習以後自己匯入的，欄位完全一樣，內容也幾乎都是練習檔裡的那幾筆。
 */
async function claim(settings: Db, target: Db, cat: Catalog, user: string, level: number, since: string) {
  const files = FILES[level] ?? []
  for (const t of cat.tables) {
    if (t.practice || t.sampled || !t.can.alter || !t.primaryKey) continue
    const fields = t.fields.filter((f) => !f.primaryKey), same = files.filter((f) => f.fields.length === fields.length && f.fields.every(([n]) => fields.some((x) => x.name === n)))
    if (!same.length) continue
    // 每一份各有幾筆認得；兩份併成一張時，只要像其中一份就好。
    const first = same[0]!.fields[0]![0], known = new Set([...same.flatMap((f) => f.rows.map((r) => r[0] as string)), ...(level === 1 ? [MISSING] : [])])
    const least = Math.min(...same.map((f) => new Set(f.rows.map((r) => r[0])).size)), most = Math.max(known.size, ...same.map((f) => f.rows.length)) + 5
    const { rows } = await target.query<{ name: string }>(`select ${quote(first)}::text as name from ${cat.ref(t)} limit ${most + 1}`)
    if (rows.length > most || rows.filter((r) => known.has(r.name)).length < Math.max(least - 1, 2)) continue
    const { rowCount } = await settings.query(`select from tabloom.history where database_id = $1 and table_oid = $2 and user_id = $3 and row_id = '' and action = 'import' and at >= $4 limit 1`, [cat.meta.database, await tableOid(target, cat, t), user, since])
    if (!rowCount) continue
    const practice: Practiced = { user, part: same[0]!.part, at: new Date().toISOString() }
    await cat.meta.saveSample(t.name, { template: 'practice', group: randomUUID(), ids: [], practice })
    t.practice = practice
  }
}

/** 練習的同事送來一件等同意的修改。 */
export type Send = (table: Table, row: string, values: Record<string, CellValue>, expect: Record<string, CellValue>) => Promise<void>

/** 看做到哪裡，並記下新做到的。 */
export async function look(settings: Db, target: Db, cat: Catalog, user: string, owner: boolean, send: Send): Promise<Practice> {
  const saved = await read(settings, user), now = saved.now?.db === cat.meta.database ? saved.now : undefined
  const done = new Set(saved.done)
  const files = FILES[now?.level ?? 1] ?? []
  let sheets = files.map((f) => PRACTICE_PREFIX + f.name)
  const answer = (at: PracticeNow | null): Practice => ({ sheets, done: [...done].sort((a, b) => a - b), now: at, owner })
  if (!now) return answer(null)
  // 分好幾次匯入也可以，還缺的再找。
  if (files.some((f) => !mineIn(cat, user).some((t) => t.practice!.part === f.part))) await claim(settings, target, cat, user, now.level, now.since)
  const tables = mineIn(cat, user), at = (part: string) => tables.find((t) => t.practice!.part === part)
  // 別人練習的表格他看不到，同名時匯入會說已經有了，所以先換一個檔名。
  if (files.length && !tables.length) {
    const taken = new Set((await target.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(cat.schema)])).rows.map((r) => r.name))
    sheets = sheets.map((s) => freeName(s, taken))
  }
  const cache = new Map<string, Promise<Row[]>>()
  const all = async (part: string): Promise<Row[]> => {
    const t = at(part)
    if (!t?.primaryKey) return []
    // 練習的表只有十幾筆；真的貼了很多進來也只看前面的。
    const { rows } = await target.query<{ id: string }>(`select ${quote(t.primaryKey)}::text as id from ${cat.ref(t)} order by ${quote(t.primaryKey)} limit 500`)
    return getRows(target, cat, t, rows.map((r) => r.id))
  }
  const seen: Seen = { tables, at, today: now.today, rows: (part) => { if (!cache.has(part)) cache.set(part, all(part)); return cache.get(part)! },
    refused: async (part) => (await settings.query(`select from tabloom.proposals where database_id = $1 and table_name = $2 and state = 'refused'`, [cat.meta.database, at(part)?.name])).rowCount ?? 0 }
  const steps = stepsOf(now.level, owner), reached = new Set(now.steps)
  for (const s of steps) {
    if (reached.has(s.id) || s.after && !reached.has(s.after)) continue
    if (!await testOf(now.level, s.id)!(seen)) continue
    // 說法寫好以後，練習的同事才想改它。
    if (await reach(settings, user, now.run, s.id) && now.level === gate.level && s.id === 'say' && owner) {
      const row = await find(seen, SAY, '過熱不降速')
      await send(at(SAY)!, row!.id!, { 對外說法: '45°C 維持 93% 以上' }, { 對外說法: row!.values['對外說法'] ?? null })
    }
    reached.add(s.id)
  }
  if (steps.length && steps.every((s) => reached.has(s.id)) && !done.has(now.level)) { await pass(settings, user, now.level); done.add(now.level) }
  return answer({ level: now.level, steps: steps.filter((s) => reached.has(s.id)).map((s) => s.id), tables: Object.fromEntries(tables.map((t) => [t.practice!.part, t.name])) })
}

// ---- 清掉 ----

/**
 * 直接刪除，不放進「最近刪除的表格」，因為內容都是編造的，也隨時能重來。
 * 使用者自己的表連到練習的表時不動，請他先處理。
 */
export async function clear(tx: Db, load: () => Promise<Catalog>, which: (p: Practiced) => boolean) {
  for (;;) {
    const cat = await load(), mine = cat.tables.filter((t) => t.practice && which(t.practice))
    // 明細表跟著寬表刪除。
    const left = mine.filter((t) => !cat.cellsIn(t.name).length)
    if (!left.length) return
    const from = (t: Table) => [t.name, ...t.fields.flatMap((f) => f.cell?.table ?? [])].flatMap((n) => cat.incomingLinks(n)).filter((l) => l.table !== t && !t.fields.some((f) => f.cell?.table === l.table.name))
    const outside = left.flatMap(from).find((l) => !mine.includes(l.table))
    if (outside) throw new UserError(`「${outside.table.name}」的「${outside.field.name}」連到練習的表格。先刪除那一欄，練習的表格才能換新。`, 409)
    const free = left.find((t) => !from(t).length)
    if (free) { await dropTable(tx, cat, free); continue }
    // 互相連著的，先拿掉其中一欄。
    const loop = from(left[0]!)[0]!
    await dropField(tx, cat, loop.table, loop.field)
  }
}
export const isStale = (p: Practiced, now = Date.now()) => Date.parse(p.at) < now - PRACTICE_DAYS * 86_400_000
