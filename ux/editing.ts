import type pg from 'pg'
import type { Task } from './tasks.ts'
import { first, says, unless } from './scenarios.ts'

// 在報告、圖表與甘特圖上直接改資料。除了要做到，也檢查有沒有不小心改到別的。資料都是編的。

const base = { match: 'all', filters: [], sorts: [], hidden: [] }
const zone = { check: false, timeZone: 'Asia/Taipei' }
type Rows = Record<string, string | null>[]
const read = async (db: pg.Pool, table: string): Promise<Rows> => (await db.query<{ row: Rows[number] }>(`select to_jsonb(t) as row from public."${table}" t order by 1`)).rows.map((r) => r.row)
/** 和一開始比，除了 except 說的那幾格以外有沒有變。回傳第一個被改到的。 */
const touched = (before: Rows, after: Rows, key: string, except: Record<string, string[]>) => {
  for (const b of before) {
    const a = after.find((r) => r[key] === b[key])
    if (!a) return `「${b[key]}」不見了`
    const field = Object.keys(b).find((f) => String(a[f] ?? '') !== String(b[f] ?? '') && !except[b[key]!]?.includes(f))
    if (field) return `不小心改到「${b[key]}」的「${field}」：${b[field]} 變成 ${a[field]}`
  }
  return null
}

const fixes = Array.from({ length: 36 }, (_, i) => [`${['冷氣', '影印機', '門禁', '飲水機'][i % 4]}維修 ${String(i + 1).padStart(2, '0')}`, ['三樓', '一樓', '倉庫'][i % 3]!, i % 9 === 4 ? '處理中' : '完成', String(900 + (i * 1370) % 6800), `2026-${String(12 - Math.floor(i / 6)).padStart(2, '0')}-${String(3 + (i * 5) % 22).padStart(2, '0')}`])
const wrong = fixes[2]!, finished = fixes[4]!
const december = fixes.slice(0, 6).reduce((s, f) => s + Number(f[3]), 0) - Number(wrong[3]) + 5200

const moves = [['找搬家公司', '林小姐', '完成', '2026-12-14', '2026-12-18'], ['簽約', '陳先生', '進行中', '2026-12-28', '2026-12-30'], ['打包', '黃小姐', '待處理', '2026-12-31', '2027-01-06'], ['搬運', '林小姐', '待處理', '2027-01-07', '2027-01-08'], ['網路安裝', '陳先生', '待處理', '2027-01-09', '2027-01-12'], ['驗收', '黃小姐', '待處理', '2027-01-13', '2027-01-14']]
const kept: Record<string, Rows> = {}
const many = [['找廠商', '林小姐', '2026-12-21', '2026-12-24'], ['簽約', '陳先生', '2026-12-28', '2026-12-30'], ['打包', '黃小姐', '2027-01-04', '2027-01-08'], ['搬家具', '林小姐', '2027-01-06', '2027-01-08'], ['網路安裝', '陳先生', '2027-01-09', '2027-01-12'], ['舊家具清運', '黃小姐', '2027-01-11', '2027-01-12'], ['請清潔公司', '林小姐', '2027-01-18', '2027-01-19'], ['驗收', '陳先生', '2027-01-20', '2027-01-20'], ['啟用典禮', '黃小姐', '2027-01-22', '2027-01-22']]

/** 每個部門每個月的預算與實際支出；11、12 月還沒有實際。 */
const spending = Array.from({ length: 36 }, (_, i) => {
  const month = Math.floor(i / 3) + 1, team = i % 3, plan = [30000, 80000, 50000][team]! + (month % 4) * 2000
  return { month, team: ['總務部', '資訊部', '業務部'][team]!, plan, real: month > 10 ? null : plan + [-1500, 2600, -900][team]! * ((month * 7) % 5) + (month === 8 ? 9000 : 0) + (team === 2 ? 3700 : 0) }
})
const planTable: Task['before'] = async (call) => {
  await call('POST', '/import', { ...zone, name: '部門費用', fields: ['項目', '月份', '部門', '預算', '實際支出'], kinds: ['text', 'date', 'select', 'number', 'number'],
    rows: spending.map((s) => [`${s.month} 月${s.team}`, `2026-${String(s.month).padStart(2, '0')}-01`, s.team, String(s.plan), s.real === null ? '' : String(s.real)]) })
}
const spent = spending.filter((s) => s.real !== null), over = (list: typeof spending) => list.reduce((n, s) => n + s.real! - s.plan, 0)
const worst = (of: (s: (typeof spending)[number]) => string | number) => [...new Set(spent.map(of))].map((k) => ({ k: String(k), over: over(spent.filter((s) => of(s) === k)) })).toSorted((a, b) => b.over - a.over)
const [topMonth, topTeam] = [worst((s) => s.month)[0]!, worst((s) => s.team)[0]!]

const jobs = [['一樓燈具', '陳先生', '施工中', '2026-12-21'], ['大廳油漆', '黃小姐', '待排程', '2027-01-04'], ['二樓地板', '陳先生', '排定日期', '2026-12-29'], ['門禁更換', '林小姐', '待驗收', '2026-12-24'], ['冷氣清洗', '陳先生', '排定日期', '2026-12-30'],
  ['茶水間水管', '黃小姐', '施工中', '2026-12-26'], ['監視器增設', '林小姐', '待排程', '2027-01-06'], ['測試', '林小姐', '待排程', '2026-12-28'], ['逃生指示燈', '黃小姐', '完成', '2026-12-10'], ['測試 2', '林小姐', '待排程', '2026-12-28'], ['停車場劃線', '陳先生', '待排程', '2027-01-11'], ['會議室隔音', '黃小姐', '待驗收', '2026-12-23']]
const jobTable: Task['before'] = async (call, pool) => {
  await call('POST', '/import', { ...zone, name: '裝修工作', fields: ['工作', '負責人', '進度', '預計日期'], kinds: ['text', 'select', 'select', 'date'], rows: jobs })
  const fields = (await pool.query<{ options: string[] }>(`select options from tabloom.fields where table_name = '裝修工作' and field_name = '進度'`)).rows
  if (!fields.length) throw new Error('沒有「進度」這個欄位')
  await call('POST', '/tables/裝修工作/views', { kind: 'kanban', name: '進度看板', config: { ...base, by: '進度' } })
  kept.jobs = await read(pool, '裝修工作')
}

/** 日曆上改期用的：同樣的工作，再加兩件還沒排日期的。 */
const dayTable: Task['before'] = async (call, pool) => {
  const rows = [...jobs.filter((j) => !/^測試/.test(j[0]!)), ['屋頂防水', '林小姐', '待排程', ''], ['電梯保養', '陳先生', '待排程', '']]
  await call('POST', '/import', { ...zone, name: '裝修工作', fields: ['工作', '負責人', '進度', '預計日期'], kinds: ['text', 'select', 'select', 'date'], rows })
  await call('POST', '/tables/裝修工作/views', { kind: 'calendar', name: '施工日曆', config: { ...base, by: '預計日期' } })
  kept.days = await read(pool, '裝修工作')
}

export const EDITING: Task[] = [
  {
    id: '手機甘特圖：臨時改期',
    goal: '你拿著手機在搬遷現場，「搬遷」裡有一個「時程」（甘特圖）。(1)「簽約」廠商晚到，整件往後 2 天，天數不變。(2)「打包」可以提早 1 天開始，也提早 1 天做完。其他的都不要動到。在 done 後面寫下：現在「簽約」是哪一天到哪一天。',
    phone: true, limit: 16,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷', fields: ['項目', '負責人', '開始日', '完成日'], kinds: ['text', 'select', 'date', 'date'],
        rows: [['找廠商', '林小姐', '2026-12-21', '2026-12-24'], ['簽約', '陳先生', '2026-12-25', '2026-12-28'], ['打包', '黃小姐', '2027-01-04', '2027-01-08'], ['搬家具', '林小姐', '2027-01-11', '2027-01-13'], ['驗收', '陳先生', '2027-01-18', '2027-01-19']] })
      await call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...base, by: '開始日', timeline: { end: '完成日' } } })
      kept.move = await read(pool, '搬遷')
    },
    check: async (db, s) => {
      const now = await read(db, '搬遷'), at = (n: string) => { const r = now.find((x) => x['項目'] === n); return `${String(r?.['開始日']).slice(0, 10)} ${String(r?.['完成日']).slice(0, 10)}` }
      return first(unless(at('簽約') === '2026-12-27 2026-12-30', `「簽約」是 ${at('簽約')}`), unless(at('打包') === '2027-01-03 2027-01-07', `「打包」是 ${at('打包')}`),
        touched(kept.move!, now, '項目', { 簽約: ['開始日', '完成日'], 打包: ['開始日', '完成日'] }), unless(now.length === 5, '筆數不對'), unless(/27/.test(s.answer) && /30/.test(s.answer), '應該是 12/27 到 12/30'))
    },
  },
  {
    id: '手機甘特圖：一次改好幾件',
    goal: '你拿著手機在搬遷現場開會，「搬遷」裡有一個「時程」（甘特圖），大家當場決定改四件事的日期：「網路安裝」延後 3 天，「舊家具清運」提前 2 天，「打包」延後 1 天，「請清潔公司」提前 4 天。每件的天數都不變，其他的都不要動到。在 done 後面寫下：改完以後，最早開始的是哪一件、哪一天。',
    phone: true, limit: 24,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷', fields: ['項目', '負責人', '開始日', '完成日'], kinds: ['text', 'select', 'date', 'date'], rows: many })
      await call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...base, by: '開始日', timeline: { end: '完成日' } } })
      kept.many = await read(pool, '搬遷')
    },
    check: async (db, s) => {
      const now = await read(db, '搬遷'), at = (n: string) => { const r = now.find((x) => x['項目'] === n); return `${String(r?.['開始日']).slice(0, 10)} ${String(r?.['完成日']).slice(0, 10)}` }
      const want = [['網路安裝', '2027-01-12 2027-01-15'], ['舊家具清運', '2027-01-09 2027-01-10'], ['打包', '2027-01-05 2027-01-09'], ['請清潔公司', '2027-01-14 2027-01-15']] as const
      return first(...want.map(([n, d]) => unless(at(n) === d, `「${n}」是 ${at(n)}`)), touched(kept.many!, now, '項目', Object.fromEntries(want.map(([n]) => [n, ['開始日', '完成日']]))), unless(now.length === many.length, '筆數不對'), unless(s.answer.includes('找廠商') && /21/.test(s.answer), '應該是找廠商，12/21'))
    },
  },
  {
    id: '手機甘特圖：延後但避開週末',
    goal: '你拿著手機，「搬遷」裡有一個「時程」（甘特圖），已經標好哪件要等哪件。簽約出了點問題，2027/1/1 才會完成（開始日不變）。後面要等它的都要跟著往後排；工人週末不上班，所以後面每一件都要在平日開始、平日結束，工作天數不變。在 done 後面寫下：「驗收」變成哪一天到哪一天。',
    phone: true, limit: 14,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷', fields: ['項目', '負責人', '進度', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: moves })
      await call('POST', '/tables/搬遷/fields', { name: '要等哪幾件', kind: 'links', linkTable: '搬遷' })
      const rows = (await pool.query<{ id: string }>(`select id::text from public."搬遷" order by "開始日"`)).rows.map((r) => r.id)
      await call('POST', '/tables/搬遷/changes', { update: rows.slice(2).map((id, i) => ({ id, values: { 要等哪幾件: rows[i + 1]! } })) })
      await call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...base, by: '開始日', timeline: { end: '完成日', wait: '要等哪幾件' } } })
      kept.moves = await read(pool, '搬遷')
    },
    check: async (db, s) => {
      const now = await read(db, '搬遷'), days = (n: string) => { const r = now.find((x) => x['項目'] === n); return `${r?.['開始日']?.slice(5)}~${r?.['完成日']?.slice(5)}` }
      const want = [['簽約', '12-28~01-01'], ['打包', '01-04~01-08'], ['搬運', '01-11~01-12'], ['網路安裝', '01-13~01-14'], ['驗收', '01-15~01-18']] as const
      return first(...want.map(([n, d]) => unless(days(n) === d, `「${n}」是 ${days(n)}，應該是 ${d}`)), touched(kept.moves!, now, '項目', Object.fromEntries(want.map(([n]) => [n, ['開始日', '完成日']]))), unless(/15/.test(s.answer) && /18/.test(s.answer), '應該是 1/15 到 1/18'))
    },
  },
  {
    id: '手機做月報：從頭到放好',
    goal: '你拿著手機在外面，主管晚上就要看。「部門費用」還沒有任何圖或報告。請做一份報告，裡面要有：(1) 每個部門實際支出加起來多少的圖。(2) 每個月實際支出的圖。(3) 每個部門的圖要排在每個月的圖前面。(4) 報告的名稱叫「費用月報」。在 done 後面寫下：實際支出最多的是哪個部門。',
    phone: true, limit: 22,
    before: planTable,
    check: async (db, s) => {
      const views = (await db.query<{ id: string; kind: string; name: string; config: { by?: string; tiles?: { view?: string }[]; chart?: { every?: string; total?: { op: string; field?: string } } } }>(`select id::text, kind, name, config from tabloom.views where table_name = '部門費用'`)).rows
      const report = views.find((v) => v.kind === 'overview' && v.name === '費用月報')
      const place = (by: string) => (report?.config.tiles ?? []).findIndex((t) => views.some((v) => v.id === String(t.view) && v.kind === 'chart' && v.config.by === by && v.config.chart?.total?.op === 'sum' && v.config.chart.total.field === '實際支出'))
      const [team, month] = [place('部門'), place('月份')]
      return first(unless(report, '沒有叫「費用月報」的報告'), unless(team >= 0, '沒有每個部門實際支出的圖'), unless(month >= 0, '沒有每個月實際支出的圖'), unless(team < month, '部門的圖沒有排在前面'), unless(/資訊/.test(s.answer), '應該是資訊部'))
    },
  },
  {
    id: '手機改圖：換成每季、分部門',
    goal: '你拿著手機開會。「部門費用」裡有一張圖「每月支出」。主管看了說太細，要改成：每一季一格、每個部門一條折線，而且只看今年 9 月底以前（不要算 10 月以後的）。改好以後，同事打開這張圖看到的也要是這樣。在 done 後面寫下：第三季支出最多的是哪個部門、多少錢。',
    phone: true, limit: 20,
    before: async (call, pool) => {
      await planTable!(call, pool)
      await call('POST', '/tables/部門費用/views', { kind: 'chart', name: '每月支出', config: { ...base, by: '月份', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '實際支出' } } } })
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { filters: { field: string; op: string; value?: string }[]; chart?: { shape: string; every?: string; split?: string; total?: { field?: string } } } }>(`select config from tabloom.views where table_name = '部門費用' and name = '每月支出' and owner is null`)).rows[0]
      const c = v?.config.chart, q3 = spending.filter((x) => x.month >= 7 && x.month <= 9 && x.team === '資訊部').reduce((n, x) => n + x.real!, 0)
      const days = v?.config.filters.filter((f) => f.field === '月份') ?? []
      return first(unless(v, '找不到「每月支出」'), unless(c?.shape === 'line', '不是折線'), unless(c?.every === 'quarter', '不是每季一格'), unless(c?.split === '部門', '沒有依部門分開'), unless(c?.total?.field === '實際支出', '算的不是實際支出'),
        unless(days.length > 0, '沒有限制到 9 月底'), unless(/資訊/.test(s.answer) && s.answer.replaceAll(/[,，\s]/g, '').includes(String(q3)), `應該是資訊部 ${q3}`))
    },
  },
  {
    id: '手機做對照表：每個部門每個月',
    goal: '你拿著手機，資料在「部門費用」。主管要一張像 Excel 那樣的對照表：每個部門、每個月實際支出多少，每個部門也要有合計，而且只看今年上半年（1 到 6 月）。做好存成「部門月支出」，同事也要看得到。在 done 後面寫下：上半年哪個部門花最多、一共多少錢；還有那個部門哪一個月花最多。',
    phone: true, limit: 18,
    before: planTable,
    check: async (db, s) => {
      const v = (await db.query<{ config: { by?: string; filters: { field: string }[]; chart?: { shape: string; every?: string; split?: string; total?: { field?: string } } } }>(`select config from tabloom.views where table_name = '部門費用' and name = '部門月支出' and kind = 'chart' and owner is null`)).rows[0], c = v?.config.chart
      const half = spending.filter((x) => x.month <= 6 && x.team === '資訊部'), sum = half.reduce((n, x) => n + x.real!, 0), top = half.toSorted((a, b) => b.real! - a.real!)[0]!.month, said = s.answer.replaceAll(/[,，\s]/g, '')
      return first(unless(v, '找不到大家看得到的「部門月支出」'), unless(c?.shape === 'table', '不是對照表'), unless([v?.config.by, c?.split].toSorted().join() === ['月份', '部門'].toSorted().join(), '不是部門和月份'), unless((c?.every ?? 'month') === 'month', '不是每月一格'),
        unless(c?.total?.field === '實際支出', '算的不是實際支出'), unless(v?.config.filters.some((f) => f.field === '月份'), '沒有限制到上半年'), unless(/資訊/.test(said) && said.includes(String(sum)), `應該是資訊部 ${sum}`), unless(new RegExp(`(?<!\\d)0?${top}月`).test(said), `最多的是 ${top} 月`))
    },
  },
  {
    id: '手機改月報：預算、清單、別張表的圖',
    goal: '你拿著手機，主管看了「維修月報」（在「維修紀錄」裡）以後要你當場改這一頁：(1) 最前面這個月的費用，每個月預算是 40000 元，要一眼看出還剩多少。(2) 把「還沒完成的」清單放進來。(3) 把「部門費用」的「每月支出」這張圖也放進來。(4) 拿掉「各地點費用」那張圖。同事看到的也要是這樣。在 done 後面寫下：這個月的預算還剩多少。',
    phone: true, limit: 26,
    before: async (call, pool) => {
      await planTable!(call, pool)
      await call('POST', '/tables/部門費用/views', { kind: 'chart', name: '每月支出', config: { ...base, by: '月份', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '實際支出' } } } })
      await call('POST', '/import', { ...zone, name: '維修紀錄', fields: ['項目', '地點', '狀態', '費用', '報修日'], kinds: ['text', 'select', 'select', 'number', 'date'], rows: fixes })
      const view = async (kind: string, name: string, config: object) => (await call('POST', '/tables/維修紀錄/views', { kind, name, config: { ...base, ...config } })).id as string
      const month = await view('chart', '每月費用', { by: '報修日', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '費用' } } }), place = await view('chart', '各地點費用', { by: '地點', chart: { shape: 'bar', total: { op: 'sum', field: '費用' } } })
      await view('grid', '還沒完成的', { filters: [{ field: '狀態', op: 'isNot', value: '完成' }] })
      await view('overview', '維修月報', { tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄', view: month }, { table: '維修紀錄', view: place }] })
      kept.fixes = await read(pool, '維修紀錄')
    },
    check: async (db, s) => {
      const views = (await db.query<{ id: string; name: string; config: { tiles?: { table: string; view?: string; list?: boolean; goal?: { kind: string; value: number }; total?: { field: string } }[] } }>(`select id::text, name, config from tabloom.views`)).rows
      const tiles = views.find((v) => v.name === '維修月報')?.config.tiles ?? [], has = (name: string) => tiles.find((t) => views.some((v) => v.id === String(t.view) && v.name === name))
      const spent = fixes.slice(0, 6).reduce((n, f) => n + Number(f[3]), 0)
      return first(unless(tiles.some((t) => t.total?.field === '費用' && t.goal?.kind === 'most' && t.goal.value === 40000), '這個月的費用沒有設預算 40000'), unless(has('還沒完成的')?.list, '沒有列出「還沒完成的」'), unless(has('每月支出'), '沒有「每月支出」的圖'),
        unless(!has('各地點費用'), '「各地點費用」還在'), unless(has('每月費用'), '「每月費用」不見了'), unless(views.some((v) => v.name === '各地點費用'), '把圖整個刪掉了'), touched(kept.fixes!, await read(db, '維修紀錄'), '項目', {}), unless(says(s.answer, 40000 - spent), `還剩 ${40000 - spent}`))
    },
  },
  {
    id: '手機建看板：從頭到開始用',
    goal: '你拿著手機在工地。「裝修工作」只有一張清單，同事看不出每件做到哪。(1) 做一個照「進度」分欄的看板，叫「工地看板」，讓大家都看得到。(2)「大廳油漆」今天敲定日期了，從「待排程」移到「排定日期」。(3) 新增一件「陽台防水」，負責人林小姐，放在「待排程」。(4) 每張卡片上要看得到預計日期。在 done 後面寫下：現在「排定日期」有幾件。',
    phone: true, limit: 24,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '裝修工作', fields: ['工作', '負責人', '進度', '預計日期'], kinds: ['text', 'select', 'select', 'date'], rows: jobs.filter((j) => !/^測試/.test(j[0]!)) })
      kept.board = await read(pool, '裝修工作')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { by?: string; hidden?: string[] } }>(`select config from tabloom.views where table_name = '裝修工作' and kind = 'kanban' and name = '工地看板' and owner is null`)).rows[0]
      const now = await read(db, '裝修工作'), added = now.filter((r) => r['工作'] === '陽台防水')
      return first(unless(v, '沒有大家看得到的「工地看板」'), unless(v?.config.by === '進度', '不是照進度分'), unless(!v?.config.hidden?.includes('預計日期'), '卡片上看不到預計日期'),
        touched(kept.board!, now, '工作', { 大廳油漆: ['進度'] }), unless(now.find((r) => r['工作'] === '大廳油漆')?.['進度'] === '排定日期', '「大廳油漆」沒有移過去'),
        unless(added.length === 1 && added[0]!['負責人'] === '林小姐' && added[0]!['進度'] === '待排程', `「陽台防水」是 ${JSON.stringify(added)}`), unless(/3|三/.test(s.answer), '應該是 3 件'))
    },
  },
  {
    id: '手機建日曆：從頭到開始用',
    goal: '你拿著手機。「搬遷工作」是一張清單，每件有開始日和結束日，但看不出哪幾天有事。(1) 做一個日曆，叫「搬遷日曆」，讓大家都看得到。(2) 從日曆上新增一件「舊辦公室清潔」，負責人林小姐，2027/1/18 到 2027/1/19。(3)「網路安裝」改成 2027/1/11 到 2027/1/12。其他的都不要動到。在 done 後面寫下：2027/1/4 那天在做哪一件。',
    phone: true, limit: 26,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷工作', fields: ['工作', '負責人', '狀態', '開始日', '結束日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: moves })
      kept.moves = await read(pool, '搬遷工作')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { by?: string; timeline?: { end?: string } } }>(`select config from tabloom.views where table_name = '搬遷工作' and kind = 'calendar' and name = '搬遷日曆' and owner is null`)).rows[0]
      const now = await read(db, '搬遷工作'), added = now.filter((r) => r['工作'] === '舊辦公室清潔'), day = (r: (typeof now)[number] | undefined, f: string) => String(r?.[f]).slice(0, 10)
      const net = now.find((r) => r['工作'] === '網路安裝')
      return first(unless(v, '沒有大家看得到的「搬遷日曆」'), unless(v?.config.by === '開始日' && v.config.timeline?.end === '結束日', '日曆不是從開始日到結束日'),
        touched(kept.moves!, now, '工作', { 網路安裝: ['開始日', '結束日'] }), unless(day(net, '開始日') === '2027-01-11' && day(net, '結束日') === '2027-01-12', `「網路安裝」是 ${day(net, '開始日')} 到 ${day(net, '結束日')}`),
        unless(added.length === 1 && added[0]!['負責人'] === '林小姐' && day(added[0], '開始日') === '2027-01-18' && day(added[0], '結束日') === '2027-01-19', `「舊辦公室清潔」是 ${JSON.stringify(added)}`), unless(s.answer.includes('打包'), '1/4 那天是「打包」'))
    },
  },
  {
    id: '手機建甘特圖：從頭到開始用',
    goal: '你拿著手機。「搬遷工作」是一張清單，主管想看每件事從哪天做到哪天。(1) 做一張甘特圖（時間軸），叫「搬遷進度」，讓大家都看得到，並依負責人分列。(2) 從甘特圖上新增一件「舊辦公室清潔」，負責人林小姐，2027/1/18 到 2027/1/19。(3)「網路安裝」延後兩天，變成 2027/1/11 到 2027/1/14。其他的都不要動到。在 done 後面寫下：哪一位負責人有兩件事的日子重疊，是哪兩件；沒有的話寫「沒有」。',
    phone: true, limit: 28,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷工作', fields: ['工作', '負責人', '狀態', '開始日', '結束日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: moves.map((m) => (m[0] === '驗收' ? ['驗收', '黃小姐', '待處理', '2027-01-06', '2027-01-07'] : m)) })
      kept.moves = await read(pool, '搬遷工作')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { by?: string; timeline?: { end?: string; lane?: string } } }>(`select config from tabloom.views where table_name = '搬遷工作' and kind = 'timeline' and name = '搬遷進度' and owner is null`)).rows[0]
      const now = await read(db, '搬遷工作'), added = now.filter((r) => r['工作'] === '舊辦公室清潔'), day = (r: (typeof now)[number] | undefined, f: string) => String(r?.[f]).slice(0, 10)
      const net = now.find((r) => r['工作'] === '網路安裝')
      return first(unless(v, '沒有大家看得到的「搬遷進度」'), unless(v?.config.by === '開始日' && v.config.timeline?.end === '結束日' && v.config.timeline.lane === '負責人', '甘特圖不是從開始日到結束日、依負責人分列'),
        touched(kept.moves!, now, '工作', { 網路安裝: ['開始日', '結束日'] }), unless(day(net, '開始日') === '2027-01-11' && day(net, '結束日') === '2027-01-14', `「網路安裝」是 ${day(net, '開始日')} 到 ${day(net, '結束日')}`),
        unless(added.length === 1 && added[0]!['負責人'] === '林小姐' && day(added[0], '開始日') === '2027-01-18' && day(added[0], '結束日') === '2027-01-19', `「舊辦公室清潔」是 ${JSON.stringify(added)}`), unless(/黃/.test(s.answer) && s.answer.includes('打包') && s.answer.includes('驗收'), '重疊的是黃小姐的「打包」和「驗收」'))
    },
  },
  {
    id: '手機做表單：讓同事自己報修',
    goal: '你拿著手機。同事報修都用口頭講，你想讓他們自己填進「報修紀錄」。(1) 做一張表單叫「我要報修」，讓同事只填：設備、地點、問題、報修人；「處理狀態」「處理人」「完成日」是你們自己填的，不要問。(2) 地點和問題一定要填。(3) 在最上面寫一句話給填的人看：急件請直接打電話。(4) 自己用這張表單試填一筆（設備「飲水機」、地點「三樓茶水間」、問題「不會出熱水」、報修人「王大明」），留著就好。(5) 後來想到還要讓人附上希望哪天修，把「希望日期」也加進這張表單。在 done 後面寫下：要怎麼把這張表單交給同事、同事要先有什麼才能填。',
    phone: true, limit: 34,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '報修紀錄', fields: ['設備', '地點', '問題', '報修人', '希望日期', '處理狀態', '處理人', '完成日'], kinds: ['text', 'text', 'text', 'text', 'date', 'select', 'select', 'date'],
        rows: [['影印機', '二樓', '卡紙', '林小姐', '2026-12-22', '完成', '陳先生', '2026-12-23'], ['冷氣', '會議室', '滴水', '黃小姐', '2026-12-29', '處理中', '陳先生', ''], ['投影機', '大會議室', '沒畫面', '李先生', '2026-12-30', '待處理', '張先生', '']] })
      kept.fix = await read(pool, '報修紀錄')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { form?: { intro: string; fields: string[]; required: string[] } } }>(`select config from tabloom.views where table_name = '報修紀錄' and kind = 'form' and name = '我要報修' and owner is null`)).rows[0]?.config.form
      const now = await read(db, '報修紀錄'), added = now.filter((r) => r['設備'] === '飲水機')
      return first(unless(v, '沒有「我要報修」表單'), unless(v && [...v.fields].sort().join() === ['設備', '地點', '問題', '報修人', '希望日期'].sort().join(), `問的是 ${v?.fields.join('、')}`), unless(v?.required.includes('地點') && v.required.includes('問題'), '地點和問題沒有設成必填'),
        unless(/急件/.test(v?.intro ?? '') && /電話/.test(v?.intro ?? ''), '沒有寫給填的人看的話'), touched(kept.fix!, now, '設備', {}), unless(added.length === 1 && added[0]!['地點'] === '三樓茶水間' && added[0]!['問題'] === '不會出熱水' && added[0]!['報修人'] === '王大明', `試填的是 ${JSON.stringify(added)}`),
        unless(/連結/.test(s.answer) && /帳號|邀請|權限/.test(s.answer), '要傳連結，同事要先有帳號'))
    },
  },
  {
    id: '手機開放表單：不想一個一個邀請',
    goal: '你拿著手機。「報修紀錄」已經有一張表單「我要報修」。公司有兩百位同事都可能要報修，你不想一個一個邀請。(1) 讓每位同事打開連結、登入後就能填，不必先邀請，也不要讓他們看到或修改報修紀錄。(2) 如果有哪一題擋住了，把那一題從表單拿掉就好，其他題目都要留著。(3) 拿到要傳給同事的連結。做好後回答：同事填的時候看不看得到別人報修了什麼？之後你查得到是誰填的嗎？',
    phone: true, company: true, limit: 30,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '設備清單', fields: ['設備名稱', '購買金額'], kinds: ['text', 'number'], rows: [['影印機', '86000'], ['冷氣', '42000'], ['投影機', '31000']] })
      await call('POST', '/tables', { name: '報修紀錄', fields: [{ name: '問題', kind: 'text' }, { name: '地點', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備清單' }, { name: '急不急', kind: 'select', options: ['今天就要', '這週內', '不急'] }, { name: '處理狀態', kind: 'select', options: ['待處理', '已完成'] }] })
      await call('POST', '/tables/報修紀錄/rows', { values: { 問題: '卡紙', 地點: '二樓', 設備: '1', 急不急: '這週內', 處理狀態: '待處理' } })
      await call('POST', '/tables/報修紀錄/views', { kind: 'form', name: '我要報修', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['問題', '地點', '設備', '急不急'], required: ['問題'] } } })
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { anyone?: boolean; form: { fields: string[] } } }>(`select config from tabloom.views where kind = 'form' and name = '我要報修'`)).rows[0]?.config
      const { rows: [m] } = await db.query<{ n: number }>('select count(*)::int as n from tabloom.members')
      return first(unless(v?.anyone, '還沒有開放給每個人填'), unless([...v?.form.fields ?? []].sort().join() === ['問題', '地點', '急不急'].sort().join(), `問的是 ${v?.form.fields.join('、')}`),
        unless(m!.n === 1, '邀請了同事'), unless(/看不到|不會看到|看不見/.test(s.answer) && /查得到|知道|會記|可以查|看得到是誰|有紀錄|有記/.test(s.answer), '看不到別人的，也查得到是誰填的'))
    },
  },
  {
    id: '手機建圖庫：做一份借用型錄',
    goal: '你拿著手機。同事來借東西常叫不出名字，只認得樣子。「可借設備」裡有照片，做一份大家都看得到、一眼看得到照片的「借用型錄」。(1) 只放「可借」的，維修中的不要出現。(2) 每張卡片看得到存放地點和數量，但不要看到採購金額。(3) 有一樣東西的照片打不開，改成 https://photos.tabloom.example/item-7.svg 。(4) 新買了一台「熱風槍」：可借、三樓櫃子、數量 2，照片是 https://photos.tabloom.example/item-13.svg ，加進去。在 done 後面寫下：型錄裡還有哪幾樣沒有照片。',
    phone: true, limit: 36,
    before: async (call, pool) => {
      const names = ['投影機', '筆電', '相機', '示波器', '白板', '延長線', '麥克風', '腳架', '簡報筆', '擴音器', '計時器', '掃描器']
      await call('POST', '/import', { ...zone, name: '可借設備', fields: ['名稱', '狀態', '存放地點', '數量', '採購金額', '照片'], kinds: ['text', 'select', 'select', 'number', 'number', 'text'],
        rows: names.map((n, i) => [n, i % 5 === 3 ? '維修中' : '可借', ['三樓櫃子', '資訊室', '總務'][i % 3]!, String(1 + i % 4), String(1200 + i * 850), i === 4 || i === 8 || i === 10 ? '' : i === 6 ? 'https://missing.tabloom.example/7.jpg' : `https://photos.tabloom.example/item-${i + 1}.svg`]) })
      kept.gear = await read(pool, '可借設備')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { by?: string; filters: { field: string; value?: unknown }[]; hidden: string[] } }>(`select config from tabloom.views where table_name = '可借設備' and kind = 'gallery' and name = '借用型錄' and owner is null`)).rows[0]?.config
      const now = await read(db, '可借設備'), added = now.filter((r) => r['名稱'] === '熱風槍')
      return first(unless(v, '沒有大家看得到的「借用型錄」'), unless(v?.by === '照片', '沒有放照片'), unless(v?.filters.some((f) => f.field === '狀態'), '維修中的還在裡面'), unless(v?.hidden.includes('採購金額'), '還看得到採購金額'),
        unless(!v?.hidden.includes('存放地點') && !v?.hidden.includes('數量'), '看不到存放地點或數量'), touched(kept.gear!, now, '名稱', { 麥克風: ['照片'] }), unless(now.some((r) => r['名稱'] === '麥克風' && r['照片'] === 'https://photos.tabloom.example/item-7.svg'), '麥克風的照片沒有改好'),
        unless(added.length === 1 && added[0]!['狀態'] === '可借' && added[0]!['存放地點'] === '三樓櫃子' && Number(added[0]!['數量']) === 2 && String(added[0]!['照片']).endsWith('item-13.svg'), `熱風槍是 ${JSON.stringify(added)}`),
        unless(/白板/.test(s.answer) && /計時器/.test(s.answer) && !/簡報筆/.test(s.answer), '沒有照片的是白板和計時器；簡報筆在維修'))
    },
  },
  {
    id: '手機上色：過期沒處理的標紅',
    goal: '你拿著手機。「合約清單」有些合約過期了沒人發現，有些快到期。讓大家一打開就看得出來：(1) 到期日已經過了、而且「處理狀態」還是「待處理」的，整列變成紅色；已經續約或不續約的不要變紅。(2) 30 天內就要到期、也還是「待處理」的，整列變成橘色。(3) 過期的那幾筆要保持紅色，不要變成橘色。(4) 後來發現「飲水機租約」已經續約了，把它的處理狀態改成「已續約」，看看顏色有沒有跟著變。在 done 後面寫下：現在紅色的是哪幾筆、橘色的是哪幾筆。',
    phone: true, limit: 34,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '合約清單', fields: ['合約名稱', '廠商', '到期日', '處理狀態', '金額'], kinds: ['text', 'text', 'date', 'select', 'number'],
        rows: [['影印機租約', '甲廠商', '2026-12-10', '待處理', '36000'], ['電梯保養', '乙廠商', '2027-01-15', '待處理', '84000'], ['保全服務', '丙廠商', '2026-11-30', '已續約', '240000'], ['飲水機租約', '丁廠商', '2026-12-20', '待處理', '18000'], ['清潔服務', '戊廠商', '2027-01-08', '已續約', '180000'], ['網路專線', '己廠商', '2027-06-30', '待處理', '96000'], ['盆栽租用', '庚廠商', '2026-12-01', '不續約', '12000'], ['消防檢測', '辛廠商', '2027-01-20', '待處理', '45000']] })
      kept.deals = await read(pool, '合約清單')
    },
    check: async (db, s) => {
      const marks = (await db.query<{ config: { marks?: { field: string; op: string; value?: string; color: number; row: boolean; and?: { field: string; op: string; value?: string }[] }[] } }>(`select config from tabloom.views where table_name = '合約清單' and kind = 'base'`)).rows[0]?.config.marks ?? []
      const parts = (m: (typeof marks)[number]) => [m, ...(m.and ?? [])], waits = (m: (typeof marks)[number]) => parts(m).some((c) => c.field === '處理狀態' && c.op === 'is' && c.value === '待處理')
      const red = marks.findIndex((m) => m.color === 7 && m.row && waits(m) && parts(m).some((c) => c.field === '到期日' && ['past', 'lt', 'lte'].includes(c.op))), orange = marks.findIndex((m) => m.color === 1 && m.row && waits(m) && parts(m).some((c) => c.field === '到期日' && c.op === 'within' && c.value === '30'))
      return first(unless(red >= 0, `過期又待處理的沒有整列變紅：${JSON.stringify(marks)}`), unless(orange >= 0, `快到期又待處理的沒有整列變橘：${JSON.stringify(marks)}`), unless(marks.length === 2 && red < orange, '過期的會變成橘色'),
        touched(kept.deals!, await read(db, '合約清單'), '合約名稱', { 飲水機租約: ['處理狀態'] }), unless((await read(db, '合約清單')).some((r) => r['合約名稱'] === '飲水機租約' && r['處理狀態'] === '已續約'), '飲水機租約還沒改成已續約'),
        unless(/影印機/.test(s.answer) && /電梯/.test(s.answer) && /消防/.test(s.answer) && !/保全|盆栽|清潔/.test(s.answer), '紅色是影印機租約；橘色是電梯保養、消防檢測'))
    },
  },
  {
    id: '手機整理清單：各部門還沒到貨多少錢',
    goal: '你拿著手機。「採購清單」很長，主管每週都問「還沒到貨的東西，各部門各多少錢」。幫大家存一個叫「還沒到貨」的畫面：(1) 只列「到貨狀態」還沒到貨的（「已下單」和「部分到貨」都算還沒到貨）。(2) 依部門分開列，每個部門看得到金額加起來多少。(3) 每個部門裡，金額大的排前面。(4) 「廠商電話」不要出現。(5) 主管打開就看得到這個畫面。在 done 後面寫下：還沒到貨金額最高的是哪個部門、合計多少。',
    phone: true, limit: 30,
    before: async (call, pool) => {
      const teams = ['總務部', '資訊部', '業務部', '生產部'], states = ['已到貨', '已下單', '部分到貨', '已到貨', '已下單']
      await call('POST', '/import', { ...zone, name: '採購清單', fields: ['品項', '部門', '廠商', '廠商電話', '金額', '到貨狀態', '下單日'], kinds: ['text', 'select', 'text', 'text', 'number', 'select', 'date'],
        rows: Array.from({ length: 28 }, (_, i) => [['印表機', '螢幕', '辦公椅', '碳粉', '工具組', '安全鞋', '投影布幕'][i % 7] + ` ${i + 1}`, teams[i % 4]!, ['甲', '乙', '丙'][i % 3] + '廠商', `02-5555-01${String(i).padStart(2, '0')}`, String(1500 + (i * 2370) % 18000), states[i % 5]!, `2026-12-${String(1 + i % 26).padStart(2, '0')}`]) })
      kept.buys = await read(pool, '採購清單')
    },
    check: async (db, s) => {
      const v = (await db.query<{ config: { filters: { field: string; op: string; value?: string }[]; match: string; sorts: { field: string; desc: boolean }[]; hidden: string[]; group?: string; totals?: Record<string, string> } }>(`select config from tabloom.views where table_name = '採購清單' and kind = 'grid' and name = '還沒到貨' and owner is null`)).rows[0]?.config
      const all = (await db.query<{ config: { totals?: Record<string, string> } }>(`select config from tabloom.views where table_name = '採購清單' and kind = 'base'`)).rows[0]?.config.totals
      const f = v?.filters.filter((x) => x.field === '到貨狀態') ?? [], late = (o: string) => f.length > 0 && f[v!.match === 'any' ? 'some' : 'every']((x) => x.op === 'is' ? x.value === o : x.op === 'isNot' ? x.value !== o : x.op === 'oneOf' && x.value!.split('、').includes(o))
      const sums = new Map<string, number>()
      for (const r of kept.buys!) if (r['到貨狀態'] !== '已到貨') sums.set(String(r['部門']), (sums.get(String(r['部門'])) ?? 0) + Number(r['金額']))
      const [top, most] = [...sums].toSorted((a, b) => b[1] - a[1])[0]!
      return first(unless(v, '沒有大家看得到的「還沒到貨」'), unless(late('已下單') && late('部分到貨') && !late('已到貨'), `只列還沒到貨的條件不對：${JSON.stringify(v?.filters)}`), unless(v?.group === '部門', '沒有依部門分開'), unless((v?.totals ?? all)?.['金額'] === 'sum', '看不到每個部門的合計'),
        unless(v?.sorts[0]?.field === '金額' && v.sorts[0].desc, '金額大的沒有排前面'), unless(v?.hidden.includes('廠商電話') && !v.hidden.includes('金額'), '廠商電話還在'), touched(kept.buys!, await read(db, '採購清單'), '品項', {}),
        unless(s.answer.includes(top) && s.answer.replaceAll(',', '').includes(String(most)), `最高的是${top} ${most}`))
    },
  },
  {
    id: '看圖：預算和實際有的沒填齊',
    goal: '主管問：「部門費用」裡到目前為止，實際支出比預算多還是少、差多少？哪個月最超支？已經有一張圖「每月比」，有些部門還沒把資料填完。在 done 後面寫下：多還是少、差多少、最超支的是哪個月、哪個月的資料還不能拿來比。',
    limit: 10,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '部門費用', fields: ['項目', '月份', '部門', '預算', '實際支出'], kinds: ['text', 'date', 'select', 'number', 'number'],
        rows: [['九月總務', '2026-09-01', '總務', '30000', '28000'], ['九月資訊', '2026-09-01', '資訊', '80000', '79500'], ['十月總務', '2026-10-01', '總務', '32000', '35200'], ['十月資訊', '2026-10-01', '資訊', '82000', '80100'], ['十一月總務', '2026-11-01', '總務', '34000', '31000'], ['十一月資訊', '2026-11-01', '資訊', '84000', ''], ['十二月總務', '2026-12-01', '總務', '36000', ''], ['十二月資訊', '2026-12-01', '資訊', '', '91000']] })
      await call('POST', '/tables/部門費用/views', { kind: 'chart', name: '每月比', config: { ...base, by: '月份', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '預算' }, also: ['實際支出'] } } })
    },
    // 填齊的五筆：預算 258,000、實際 253,800。
    check: async (_db, s) => first(unless(/少/.test(s.answer) && /4,?200/.test(s.answer), '應該是少 4,200'), unless(/10\s*月|2026\/10|十月/.test(s.answer), '最超支的是 10 月'), unless(/12\s*月|2026\/12|十二月/.test(s.answer), '12 月還不能比')),
  },
  {
    id: '手機日曆：改期與排日期',
    goal: '你拿著手機在外面，「裝修工作」裡有一個「施工日曆」。(1) 「冷氣清洗」廠商要提早，從 12/30 改到 12/22。(2)「二樓地板」要延後，改到 2027/1/8。(3)「屋頂防水」還沒排日期，排在 12/18。其他的都不要動到。在 done 後面寫下：還有哪一件沒有日期。',
    phone: true, before: dayTable, limit: 18,
    check: async (db, s) => {
      const now = await read(db, '裝修工作'), at = (n: string) => String(now.find((r) => r['工作'] === n)?.['預計日期']).slice(0, 10)
      return first(...([['冷氣清洗', '2026-12-22'], ['二樓地板', '2027-01-08'], ['屋頂防水', '2026-12-18']] as const).map(([n, d]) => unless(at(n) === d, `「${n}」是 ${at(n)}`)),
        touched(kept.days!, now, '工作', { 冷氣清洗: ['預計日期'], 二樓地板: ['預計日期'], 屋頂防水: ['預計日期'] }), unless(now.length === 12, '筆數不對'), unless(s.answer.includes('電梯保養') && !s.answer.includes('屋頂'), '沒有日期的那一件不對'))
    },
  },
  {
    id: '手機看板：現場更新進度',
    goal: '你拿著手機在工地巡場，「裝修工作」裡有一個「進度看板」。(1)「一樓燈具」做完了，等人來驗收，請改到「待驗收」。(2)「門禁更換」驗收通過，改成「完成」。(3)「大廳油漆」今天已經開工，改成「施工中」。其他的都不要動到。在 done 後面寫下：現在「待驗收」有哪幾件。',
    phone: true, before: jobTable, limit: 16,
    check: async (db, s) => {
      const now = await read(db, '裝修工作'), at = (n: string) => now.find((r) => r['工作'] === n)?.['進度']
      return first(unless(at('一樓燈具') === '待驗收', `「一樓燈具」是 ${at('一樓燈具')}`), unless(at('門禁更換') === '完成', `「門禁更換」是 ${at('門禁更換')}`), unless(at('大廳油漆') === '施工中', `「大廳油漆」是 ${at('大廳油漆')}`),
        touched(kept.jobs!, now, '工作', { 一樓燈具: ['進度'], 門禁更換: ['進度'], 大廳油漆: ['進度'] }), unless(now.length === jobs.length, '筆數不對'), unless(s.answer.includes('一樓燈具') && s.answer.includes('會議室隔音') && !/門禁/.test(s.answer), '待驗收的是一樓燈具與會議室隔音'))
    },
  },
  {
    id: '手機整批：交接與清理',
    goal: '你只帶了手機，要整理「裝修工作」。(1) 陳先生下週請長假，他負責的還沒完成的工作全部改由林小姐負責。(2) 有兩筆是之前試打的「測試」與「測試 2」，刪掉。(3) 「冷氣清洗」明年 6/30 還要再做一次：照它的內容再加一筆，進度是「待排程」，預計日期 2027/6/30，原本那筆不要動（除了負責人）。在 done 後面寫下現在總共有幾筆。',
    phone: true, before: jobTable, limit: 26,
    check: async (db, s) => {
      const now = await read(db, '裝修工作'), clean = now.filter((r) => r['工作'] === '冷氣清洗'), again = clean.find((r) => String(r['預計日期']).startsWith('2027-06-30')), old = clean.find((r) => String(r['預計日期']).startsWith('2026-12-30'))
      return first(unless(!now.some((r) => /^測試/.test(r['工作']!)), '試打的還在'), unless(!now.some((r) => r['負責人'] === '陳先生'), '還有陳先生的工作'), unless(clean.length === 2 && !!again && !!old, '沒有多一筆 2027/6/30 的冷氣清洗，或原本的不見了'),
        unless(again?.['進度'] === '待排程', `新的那筆進度是 ${again?.['進度']}`), unless(again?.['負責人'] === '林小姐', `新的那筆負責人是 ${again?.['負責人']}`),
        touched(kept.jobs!.filter((r) => !/^測試/.test(r['工作']!)), now.filter((r) => r !== again), '工作', Object.fromEntries(jobs.filter((j) => j[1] === '陳先生').map((j) => [j[0]!, ['負責人']]))), unless(now.length === 11, `共 ${now.length} 筆，應該 11`), unless(says(s.answer, 11), '應該是 11 筆'))
    },
  },
  {
    id: '比較：預算和實際',
    goal: '「部門費用」記著今年每個部門每個月的預算和實際支出（11、12 月還沒有實際的數字）。主管要一張圖，每個月的預算和實際放在一起比，存起來讓大家都能看。做好後，在 done 後面寫下：(1) 1 到 10 月合起來，實際比預算多還是少、差多少。(2) 哪一個月超出預算最多。',
    before: planTable, limit: 24,
    check: async (db, s) => {
      const { rows } = await db.query<{ chart: { total?: { field: string }; also?: string[] }; by: string }>(`select config -> 'chart' as chart, config ->> 'by' as by from tabloom.views where kind = 'chart' and table_name = '部門費用' and owner is null`)
      return first(unless(rows.some((r) => r.by === '月份' && [r.chart.total?.field, ...r.chart.also ?? []].toSorted().join() === ['預算', '實際支出'].toSorted().join()), '沒有存下每個月預算和實際並排的圖'),
        unless(says(s.answer, Math.abs(over(spent))) && s.answer.includes('多') === over(spent) > 0, `應該${over(spent) > 0 ? '多' : '少'} ${Math.abs(over(spent))}`), unless(new RegExp(`(^|\\D)0?${topMonth.k}\\s*月|2026/0?${topMonth.k}(\\D|$)`).test(s.answer), `超出最多的是 ${topMonth.k} 月`))
    },
  },
  {
    id: '比較：哪個部門超出預算',
    goal: '你在會議室只帶了手機。主管問：「部門費用」裡，今年 1 到 10 月（已經有實際支出的）哪個部門超出預算最多？超出多少？請盡快找出來，寫在 done 後面，不用存任何東西。',
    phone: true, before: planTable, limit: 24,
    check: async (_, s) => first(unless(s.answer.includes(topTeam.k), `應該是${topTeam.k}`), unless(says(s.answer, topTeam.over), `應該是 ${topTeam.over}`)),
  },
  {
    id: '月報印成一張紙',
    goal: '主管等一下開會要看紙本，只收一張 A4。「維修月報」（在「維修紀錄」裡）平常印出來有好幾張。請印成一張：數字和兩張圖都要在，兩份清單都還要有，但不必列出每一筆。同事在 tabloom 上看到的月報不要改到。在 done 後面寫下：原本會印幾張、最後每份清單各列了幾筆。',
    limit: 14,
    before: async (call, pool) => {
      await EDITING.find((t) => t.id === '手機改月報：預算、清單、別張表的圖')!.before!(call, pool)
      const { rows: [report] } = await pool.query(`select id::text, config from tabloom.views where name = '維修月報'`)
      await call('PATCH', `/views/${report.id}`, { config: { ...report.config, tiles: [...report.config.tiles, { table: '維修紀錄', list: true }, { table: '部門費用', list: true }] } })
      kept.report = [report.config.tiles.length + 2]
    },
    check: async (db, s) => {
      const { rows: [report] } = await db.query(`select config from tabloom.views where name = '維修月報'`), paper = s.printed.at(-1) ?? ''
      return first(unless(s.printed.length, '沒有印出來'), unless(s.sheets.at(-1) === 1, `最後印了 ${s.sheets.at(-1)} 張`), unless(['每月費用', '各地點費用', '部門費用'].every((n) => paper.includes(n)), '紙上少了東西'),
        unless(report.config.tiles.length === kept.report![0], '改到大家看的月報'), unless(/4|四/.test(s.answer), '原本是 4 張'))
    },
  },
  {
    id: '直接改：開會時更正月報',
    goal: `你正在會議上看「維修月報」（在「維修紀錄」裡）。同事當場說：(1)「${wrong[0]}」的費用打錯了，應該是 5,200。(2)「${finished[0]}」昨天已經修好了，狀態要改成「完成」。請當場改好，其他的都不要動到。改完看一下月報，在 done 後面寫下：現在這個月（12 月）的費用加總是多少。`,
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '維修紀錄', fields: ['項目', '地點', '狀態', '費用', '報修日'], kinds: ['text', 'select', 'select', 'number', 'date'], rows: fixes })
      const view = async (kind: string, name: string, config: object) => (await call('POST', '/tables/維修紀錄/views', { kind, name, config: { ...base, ...config } })).id as string
      const month = await view('chart', '每月費用', { by: '報修日', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '費用' } } }), place = await view('chart', '各地點費用', { by: '地點', chart: { shape: 'bar', total: { op: 'sum', field: '費用' } } })
      const open = await view('grid', '還沒完成的', { filters: [{ field: '狀態', op: 'isNot', value: '完成' }] })
      await view('overview', '維修月報', { tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄', view: month }, { table: '維修紀錄', view: place }, { table: '維修紀錄', view: open, list: true }] })
      kept.fixes = await read(pool, '維修紀錄')
    },
    limit: 24,
    check: async (db, s) => {
      const now = await read(db, '維修紀錄'), at = (n: string) => now.find((r) => r['項目'] === n)
      return first(unless(Number(at(wrong[0]!)?.['費用']) === 5200, `「${wrong[0]}」不是 5200`), unless(at(finished[0]!)?.['狀態'] === '完成', `「${finished[0]}」還不是完成`),
        touched(kept.fixes!, now, '項目', { [wrong[0]!]: ['費用'], [finished[0]!]: ['狀態'] }), unless(now.length === fixes.length, '筆數不對'), unless(says(s.answer, december), `這個月是 ${december}`))
    },
  },
  {
    id: '直接改：畫明年的預算',
    goal: '你要排明年（2027 年）每個月的「耗材預算」，手上還沒有任何表格，只有想法：平常每個月 50 千元，3 月盤點要 80，8 月換季要 120，12 月收尾只要 30。主管想先看到圖。請在 tabloom 做出一張看得到 12 個月高低的圖，數字要照上面的，資料也要存在裡面，之後還能改。做完在 done 後面寫下全年合計多少。',
    limit: 40,
    check: async (db, s) => {
      const { rows } = await db.query<{ t: string; d: string; n: string }>(`select d.table_name as t, d.column_name as d, n.column_name as n from information_schema.columns d join information_schema.columns n using (table_schema, table_name)
        where table_schema = 'public' and d.data_type = 'date' and n.data_type = 'numeric' and table_name not in ('客戶', '專案', '工作')`)
      const want = (m: number) => ({ 3: 80, 8: 120, 12: 30 })[m] ?? 50
      let found = false
      for (const r of rows) {
        const all = (await db.query<{ m: number; y: number; v: string }>(`select extract(month from "${r.d}")::int as m, extract(year from "${r.d}")::int as y, sum("${r.n}") as v from public."${r.t}" group by 1, 2`)).rows
        found ||= all.length === 12 && all.every((x) => x.y === 2027 && Number(x.v) === want(x.m))
      }
      return first(unless(found, '沒有一張表存著 12 個月的正確數字'), unless((await db.query(`select 1 from tabloom.views where kind = 'chart'`)).rows.length, '沒有圖'), unless(says(s.answer, 680), '全年是 680'))
    },
  },
  {
    id: '直接改：搬遷時程',
    goal: '你負責辦公室搬遷，時程在「搬遷」的「時程」（甘特圖）。請都在圖上完成：(1) 漏了一件事：「通知住戶」，黃小姐負責，2027/01/04 到 2027/01/05。(2)「網路安裝」改由林小姐負責。(3) 標出先後：「打包」要等「簽約」做完，「搬運」要等「打包」做完，「網路安裝」要等「搬運」做完，「驗收」要等「網路安裝」做完。(4) 簽約出了點問題，要多花 2 天，2027/01/01 才完成；後面要等它的也要跟著往後排。其他的都不要動到。做完在 done 後面寫下「驗收」變成哪天到哪天。',
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷', fields: ['項目', '負責人', '進度', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: moves })
      await call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...base, by: '開始日', timeline: { end: '完成日', color: '進度' } } })
      kept.moves = await read(pool, '搬遷')
    },
    limit: 60,
    check: async (db, s) => {
      const now = await read(db, '搬遷'), at = (n: string) => now.find((r) => r['項目'] === n), days = (n: string) => `${at(n)?.['開始日']?.slice(5)}~${at(n)?.['完成日']?.slice(5)}`
      const links = await db.query(`select 1 from information_schema.table_constraints c join information_schema.constraint_column_usage u using (constraint_schema, constraint_name) where c.constraint_type = 'FOREIGN KEY' and u.table_name = '搬遷'`)
      return first(unless(at('通知住戶')?.['負責人'] === '黃小姐' && days('通知住戶') === '01-04~01-05', `「通知住戶」不對：${at('通知住戶')?.['負責人']} ${days('通知住戶')}`), unless(at('網路安裝')?.['負責人'] === '林小姐', '「網路安裝」不是林小姐'),
        unless(links.rows.length, '沒有標出先後'), ...[['簽約', '12-28~01-01'], ['打包', '01-02~01-08'], ['搬運', '01-09~01-10'], ['網路安裝', '01-11~01-14'], ['驗收', '01-15~01-16']].map(([n, d]) => unless(days(n!) === d, `「${n}」是 ${days(n!)}，應該是 ${d}`)),
        touched(kept.moves!, now, '項目', { 網路安裝: ['負責人', '開始日', '完成日', '要等哪幾件'], ...Object.fromEntries(['簽約', '打包', '搬運', '驗收'].map((n) => [n, ['開始日', '完成日', '要等哪幾件']])) }), unless(/1\s*[/月]\s*15|01\/15/.test(s.answer) && /16/.test(s.answer), '驗收是 1/15 到 1/16'))
    },
  },
  {
    id: '直接改：和原定計畫比',
    goal: '你負責辦公室搬遷，時程在「搬遷」的「時程」（甘特圖）。請在圖上完成：(1) 先把現在的日期記下來當作原定計畫。(2) 把「打包」和「搬運」收進一個新的大項「搬家」底下。(3)「驗收」是里程碑，標出來。(4) 搬家公司說「搬家」整個晚 3 天，打包和搬運都要跟著往後 3 天。做好後回報：和原定計畫比，幾件晚了、最多晚幾天。其他的事不要動到。',
    before: async (call, pool) => {
      await call('POST', '/import', { ...zone, name: '搬遷', fields: ['項目', '負責人', '進度', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: moves })
      await call('POST', '/tables/搬遷/views', { kind: 'timeline', name: '時程', config: { ...base, by: '開始日', timeline: { end: '完成日', color: '進度' } } })
      kept.moves = await read(pool, '搬遷')
    },
    limit: 50,
    check: async (db, s) => {
      const now = await read(db, '搬遷'), at = (n: string) => now.find((r) => r['項目'] === n), days = (n: string) => `${at(n)?.['開始日']?.slice(5)}~${at(n)?.['完成日']?.slice(5)}`
      const extra = ['原定開始日', '原定完成日', '屬於哪個大項', '里程碑'], [top, a, b] = ['搬家', '打包', '搬運'].map(at)
      const own = (r: typeof a) => Object.entries(r ?? {}).find(([k]) => k.startsWith('屬於哪個大項'))?.[1]
      return first(unless(top, '沒有大項「搬家」'), unless(top && String(own(a)) === String(own(b)) && Object.values(top).some((v) => String(v) === String(own(a))), '「打包」「搬運」沒有收在「搬家」底下'),
        unless(String(at('驗收')?.['里程碑']) === 'true', '「驗收」沒有標成里程碑'), unless(days('打包') === '01-03~01-09' && days('搬運') === '01-10~01-11', `打包 ${days('打包')}、搬運 ${days('搬運')}，應該各晚 3 天`),
        unless(a?.['原定開始日'] === '2026-12-31' && b?.['原定完成日'] === '2027-01-08', '沒有記下原定計畫'),
        touched(kept.moves!, now, '項目', { ...Object.fromEntries(kept.moves!.map((r) => [r['項目']!, extra])), 打包: [...extra, '開始日', '完成日'], 搬運: [...extra, '開始日', '完成日'] }), unless(/[2二兩]\s*件/.test(s.answer) && /[3三]\s*天/.test(s.answer), '回報的不是 2 件、最多晚 3 天'))
    },
  },
  {
    id: '時間軸：事情要做好幾天',
    goal: '你管部門的雜事，都記在「部門工作」，用「時程」這張時間軸看。現在每件事都只有一格，但有的其實要做好幾天。請讓「時程」看得出來：(1)「設備盤點」從 12/30 做到 1/3。(2) 多一件新的「搬檔案櫃」，從 1/6 做到 1/8。「交月報」和「繳停車費」都只有一天，不要動。做好後回報：「時程」上「設備盤點」和「搬檔案櫃」各跨幾天。',
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '部門工作', fields: ['名稱', '提醒時間'], kinds: ['text', 'datetime'], rows: [['設備盤點', '2026/12/30 09:00'], ['交月報', '2026/12/31 09:00'], ['繳停車費', '2027/1/4 09:00']] })
      await call('POST', '/tables/部門工作/views', { kind: 'timeline', name: '時程', config: { ...base, by: '提醒時間', timeline: {} } })
    },
    limit: 40,
    check: async (db, s) => {
      const { rows: views } = await db.query(`select 1 from information_schema.columns where table_schema = 'public' and table_name = '部門工作' and data_type in ('date', 'timestamp with time zone')`)
      if (views.length < 2) return '沒有結束日的欄位'
      const now = await read(db, '部門工作'), days = (n: string) => { const r = now.find((x) => x['名稱'] === n) ?? {}, at = (v: unknown) => (/T/.test(String(v)) ? new Date(String(v)).toLocaleDateString('sv', { timeZone: 'Asia/Taipei' }) : String(v)).slice(5); return Object.entries(r).filter(([k, v]) => k !== '名稱' && v && /^\d{4}-\d\d-\d\d/.test(String(v))).map(([, v]) => at(v)).filter((d, i, all) => all.indexOf(d) === i).sort((a, b) => (a < '06' ? 1 : 0) - (b < '06' ? 1 : 0) || a.localeCompare(b)).join('~') }
      return first(...[['設備盤點', '12-30~01-03'], ['搬檔案櫃', '01-06~01-08'], ['交月報', '12-31'], ['繳停車費', '01-04']].map(([n, d]) => unless(days(n!) === d, `「${n}」是 ${days(n!)}，應該是 ${d}`)), unless(now.length === 4, '筆數不對'), unless(/[5五]/.test(s.answer) && /[3三]/.test(s.answer), '應該是 5 天和 3 天'))
    },
  },
]

// 同樣的事拿著手機做：人在現場或會議上，不一定有電腦。
for (const id of ['直接改：開會時更正月報', '直接改：搬遷時程']) {
  const task = EDITING.find((t) => t.id === id)!
  EDITING.push({ ...task, id: id.replace('直接改', '手機直接改'), phone: true })
}

/** 同一件事改用手機做。 */
EDITING.push({ ...EDITING.find((t) => t.id === '月報印成一張紙')!, id: '手機把月報印成一張紙', phone: true })

EDITING.push({ ...EDITING.find((t) => t.id === '時間軸：事情要做好幾天')!, id: '手機時間軸：事情要做好幾天', phone: true })

// 使用者自己的情形：匯入的表只有日期，沒有名稱，也還沒有甘特圖以外的欄位。
EDITING.push({
  id: '甘特圖：從只有日期的表打上任務',
  goal: '「測試甘特」裡有一個「時程」（甘特圖），現在兩條都只有日期，看不出是什麼事。(1) 比較早的那一條是「整理需求」，比較晚的是「系統測試」，把名稱打上去。(2) 再加一件「請廠商報價」，從 12 月 22 日做到 12 月 25 日。(3) 三件都要看得出是誰負責：整理需求是林小姐，另外兩件是陳先生。',
  limit: 24,
  before: async (call) => {
    await call('POST', '/import', { ...zone, name: '測試甘特', fields: ['時間起', '時間迄', 'a'], kinds: ['date', 'date', 'number'], rows: [['2026-12-09', '2026-12-21', ''], ['2026-12-29', '2027-01-11', '']] })
    await call('POST', '/tables/測試甘特/views', { kind: 'timeline', name: '時程', config: { ...base, by: '時間起', timeline: { end: '時間迄' } } })
  },
  check: async (db) => {
    const now = await read(db, '測試甘特'), of = (name: string) => now.find((r) => Object.values(r).includes(name))
    const wants = [['整理需求', '2026-12-09', '2026-12-21', '林小姐'], ['系統測試', '2026-12-29', '2027-01-11', '陳先生'], ['請廠商報價', '2026-12-22', '2026-12-25', '陳先生']] as const
    return first(unless(now.length === 3, `有 ${now.length} 筆，應該是 3 筆`), ...wants.map(([name, from, to, who]) => {
      const r = of(name)
      return !r ? `找不到「${name}」` : first(unless(String(r['時間起']).slice(0, 10) === from && String(r['時間迄']).slice(0, 10) === to, `「${name}」是 ${r['時間起']} 到 ${r['時間迄']}`), unless(Object.values(r).some((v) => String(v).includes(who)), `「${name}」看不出是${who}負責`))
    }))
  },
})
EDITING.push({ ...EDITING.at(-1)!, id: '手機甘特圖：從只有日期的表打上任務', phone: true })
