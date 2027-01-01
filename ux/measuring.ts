import type pg from 'pg'
import type { Recipe } from '../shared/measure/recipe.ts'
import type { Task } from './tasks.ts'

// 數字的算法。目標照平常會說的話寫，不提按鈕的名稱。

const unless = (ok: unknown, why: string) => (ok ? null : why)
const first = (...whys: (string | null)[]) => whys.find((w) => w !== null) ?? null
const zone = { check: false, timeZone: 'Asia/Taipei' }
const VISITS = [['2026-11-03', '送樣品', '林小姐', '2026-11-13', '已完成'], ['2026-11-10', '回報價', '陳先生', '2026-11-30', '未完成'], ['2026-11-20', '寄型錄', '林小姐', '2026-11-26', '已完成'], ['2026-12-01', '約時間', '陳先生', '2026-12-09', '未完成'], ['2026-12-08', '補文件', '林小姐', '2026-12-24', '已完成']]
const visits: NonNullable<Task['before']> = async (call) => { await call('POST', '/import', { ...zone, name: '拜訪紀錄', fields: ['拜訪日', '下一步', '負責人', '期限', '狀態'], kinds: ['date', 'text', 'select', 'date', 'select'], rows: VISITS }) }
const all: Omit<Recipe['first'], 'total'> = { table: '拜訪紀錄', match: 'all', filters: [], date: '拜訪日' }, done = { field: '狀態', op: 'is', value: '已完成' } as const
const RATE: Recipe = { first: { ...all, total: 'count', filters: [done] }, then: { op: 'over', piece: { ...all, total: 'count' } }, percent: true }
const made = async (db: pg.Pool) => (await db.query<{ name: string; recipe: Recipe; n: number; owner: string; also: string[] }>(`select m.name, v.recipe, v.n, u.email as owner, v.also from tabloom.measures m join lateral (select * from tabloom.measure_versions where measure_id = m.id order by n desc limit 1) v on true left join tabloom.users u on u.id = m.owner_id where m.gone_at is null`)).rows

export const MEASURING: Task[] = [
  {
    id: '算法：完成率',
    goal: '大家每次算「拜訪紀錄」的完成率，數字都不一樣。請定一個大家共用的算法，取名「下一步完成率」：狀態是「已完成」的筆數，占全部筆數的百分之幾。做好後，在 done 後面寫下算出來的是多少。', limit: 16, before: visits,
    check: async (db, { answer }) => {
      const [m] = (await made(db)).filter((x) => x.name.includes('完成率')), r = m?.recipe
      return first(unless(m, '沒有大家共用的「下一步完成率」'), unless(r?.first.total === 'count' && r.first.filters.some((f) => f.field === '狀態' && f.value === '已完成'), '分子不是已完成的筆數'), unless(r?.then?.op === 'over' && r.then.piece.total === 'count' && !r.then.piece.filters.length, '不是除以全部的筆數'), unless(/60|66\.?[67]|100|%/.test(answer), '沒有說算出來是多少'))
    },
  },
  {
    id: '算法：平均幾天',
    goal: '主管想知道：拜訪客戶以後，平均給自己幾天把下一步做完（從「拜訪日」到「期限」）。請用「拜訪紀錄」做成大家共用的數字，取名「平均幾天完成」，之後誰問都一樣。', limit: 12, before: visits,
    check: async (db) => {
      const [m] = (await made(db)).filter((x) => x.name.includes('平均幾天')), p = m?.recipe.first
      return first(unless(m, '沒有大家共用的「平均幾天完成」'), unless(p?.total === 'avg' && p.with?.op === 'since', '不是平均幾天'), unless(p?.field === '期限' && p.with?.field === '拜訪日', '從哪一天算到哪一天不對'), unless(!m!.recipe.then, '多減了或多除了別的數字'))
    },
  },
  {
    id: '算法：同事提的修改',
    goal: '你負責「下一步完成率」這個數字。同事阿玫覺得算法要改，已經提出來了。請看看她要改什麼、改了數字會差多少。你覺得這樣不對，請不要換，並讓她知道原因是「沒做完的也要算」。', limit: 7,
    before: async (call, db, colleague) => {
      await visits(call, db)
      const { id } = await call('POST', '/measures', { name: '下一步完成率', unit: '', note: '', also: [], recipe: RATE })
      await (await colleague!('mei@example.com') as (m: string, p: string, b: object) => Promise<void>)('PUT', `/measures/${id}`, { base: 1, why: '沒做完的不要算', unit: '', note: '', also: [], recipe: { ...RATE, then: { op: 'over', piece: { ...all, total: 'count', filters: [done] } } } })
    },
    check: async (db) => {
      const { rows: [c] } = await db.query<{ state: string; said: string }>('select state, said from tabloom.measure_changes order by id desc limit 1')
      return first(unless((await made(db))[0]?.n === 1, '已經換成新的算法'), unless(c && c.state !== 'waiting', '還沒有回覆她'), unless(c?.said.includes('沒做完'), '她不知道原因'))
    },
  },
  {
    id: '算法：我自己的說法',
    goal: '「下一步完成率」是大家共用的數字。你和主管平常都叫它「收尾率」，只想讓工具聽得懂你這樣說，不要影響別人。設定好以後，用「11 月的收尾率是多少」問一次，在 done 後面寫下答案。', limit: 11, as: 'edit',
    before: async (call, db) => { await visits(call, db); await call('POST', '/measures', { name: '下一步完成率', unit: '', note: '', also: [], recipe: RATE }) },
    check: async (db, { answer }) => first(unless((await db.query(`select 1 from tabloom.measure_words where word = '收尾率'`)).rowCount, '工具還聽不懂「收尾率」'), unless((await made(db))[0]?.also.length === 0, '改到大家的說法'), unless(/66\.?[67]|67/.test(answer), '11 月的數字不對')),
  },
]
