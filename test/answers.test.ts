import { afterAll, beforeAll, expect, test } from 'vitest'
import { readAnswer } from '../server/ai/source.ts'
import { judge, openBank, QUESTIONS } from '../ux/answers/bank.ts'

// AI 的回答對得回來源：核對工具擋得住什麼、每個結果附的來源對不對。會清空測試資料庫，說明見 api.test.ts。
// 這裡不用模型，測的是 tabloom 自己保證的部分；模型答得準不準用 ux/answers/run.ts 量。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let bank: Awaited<ReturnType<typeof openBank>>
beforeAll(async () => { bank = await openBank(TEST_URL) }, 60_000)
afterAll(async () => { await bank?.close() })

interface Checked { ok: boolean; message: string; problems?: { text: string; why: string; actual?: string }[]; checked: { text: string; actual: string; means: string; note?: string }[]; notChecked?: { text: string; why: string }[]; mustSay?: string[]; cite?: string; notCovered: string }
const check = (answer: string, numbers: object[] = [], question?: string): Promise<Checked> => bank.tool('check_answer', { answer, numbers, ...(question && { question }) })
const EQ = { table: '設備' }

/** 標準答案寫成一句，每個數字附上依據。第一名是誰要先查。 */
async function draftOf(q: typeof QUESTIONS[number], change: (n: string) => string) {
  const truth = (await bank.truth(q)).filter((t) => /^\d/.test(t)), basis = structuredClone(q.basis!) as { group?: string; table?: string; groupBy?: object; calc?: string; of?: number[]; op?: string; text?: string }[]
  for (const b of basis) if (b.group === 'FIRST') b.group = String((await bank.tool('query_table', { table: b.table, groupBy: b.groupBy, limit: 1 })).groups[0].group)
  const used = basis.some((b) => b.calc) ? 1 : truth.length
  const texts = truth.slice(0, used).map((n, i) => (/-/.test(n) ? n : `${change(Number(n).toFixed(2).replace(/\.?0+$/, ''))}${q.percent ? '%' : ''}${basis[i]!.op === 'min' ? '' : ' 是'}`))
  const extra: string[] = []
  // 算出來的那一項，用到的兩個數字也要寫在草稿裡。
  for (const b of basis.slice(used)) {
    const { op = 'count', field, ...query } = b as { op?: string; field?: string }
    const r = await bank.tool('query_table', { ...query, limit: 1, ...(field && { totals: [{ field, op }] }) })
    extra.push(`${field ? r.totals[`${op}(${field})`] : r.total} 用到`)
  }
  return { answer: `答案：${[...texts, ...extra].join('，另外 ')}。`, numbers: basis.map((b, i) => ({ ...b, text: [...texts, ...extra][i]! })) }
}

test('每一題的標準答案都核對得過；數字差一點點就擋下來', { timeout: 60_000 }, async () => {
  const missed: string[] = [], blocked: string[] = []
  for (const q of QUESTIONS.filter((x) => x.basis)) {
    const right = await draftOf(q, (n) => n), r = await check(right.answer, right.numbers)
    if (!r.ok) blocked.push(`${q.ask} ${JSON.stringify(r.problems)}`)
    // 多 1、少 1、少一位、兩個數字對調，都是模型抄錯時常見的樣子。
    // 百分比寫成整數時本來就會四捨五入，所以差 2 才算錯。
    const off = q.percent ? 2 : 1
    for (const spoil of [(n: string) => String(Math.trunc(Number(n)) + off), (n: string) => String(Math.trunc(Number(n)) - off), (n: string) => `${n.replace('.', '')}0`]) {
      const wrong = await draftOf(q, spoil), w = await check(wrong.answer, wrong.numbers)
      if (w.ok) missed.push(`${wrong.answer}`)
    }
  }
  expect(blocked).toEqual([])
  expect(missed).toEqual([])
})

test('沒有附依據的數字、抄不到的文字、說不清楚是哪一個的，都不算通過', async () => {
  const total = { ...EQ, text: '64 台' }
  expect(await check('設備共 64 台。', [total])).toMatchObject({ ok: true, checked: [{ text: '64 台', actual: '64', means: '「設備」全部的資料共 64 筆' }] })
  const extra = await check('設備共 64 台，其中三台壞了，約占 5%。', [total])
  expect([extra.ok, extra.problems!.map((p) => p.text)]).toEqual([false, ['三', '5%']])
  expect((await check('設備共 64 台。', [{ ...EQ, text: '65 台' }])).problems!.map((p) => p.text)).toEqual(['65 台', '64'])
  expect((await check('設備 64 台，修了 64 次。', [{ ...EQ, text: '64' }])).problems![0]!.why).toContain('出現 2 次')
  expect((await check('設備 64 萬台。', [{ ...EQ, text: '64' }])).ok).toBe(false)
  expect((await check('共 64 台，30 台在北區。', [{ ...EQ, text: '64 台，30 台' }])).problems![0]!.why).toContain('一個數字')
  expect((await check('設備共 64 台。', [{ text: '64 台' }])).problems![0]!.why).toContain('沒有寫依據')
  expect(await check('沒有查到。')).toMatchObject({ ok: true, checked: [], message: '草稿裡沒有數字，所以沒有核對任何內容。' })
})

test('使用者說的條件另外列出來，不能拿來替查到的數字背書', async () => {
  const over = { table: '維修', filters: [{ field: '費用', op: 'gt', value: '5000' }] }
  const r = await check('超過 5000 元的有 20 次。', [{ ...over, text: '20 次' }, { text: '5000 元', given: true }], '超過 5000 元的有幾次？')
  expect(r).toMatchObject({ ok: true, notChecked: [{ text: '5000 元', why: '使用者說的條件' }] })
  expect((await check('設備有 99 台。', [{ text: '99 台', given: true }], '設備有幾台？')).ok).toBe(false)
  // 條件裡的日期自動認得，別的日期不行。
  const december = { table: '維修', op: 'sum', field: '費用', filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }, { field: '日期', op: 'lt', value: '2027-01-01' }] }
  expect(await check('12 月（12/1 到 12/31）花了 33,460 元。', [{ ...december, text: '33,460 元' }])).toMatchObject({ ok: true })
  expect((await check('11 月花了 33,460 元。', [{ ...december, text: '33,460 元' }])).problems!.map((p) => p.text)).toEqual(['11 月'])
})

test('相差與占比由 tabloom 算；方向寫反了也擋下來', async () => {
  const month = (m: string, to: string, text: string) => ({ table: '維修', op: 'sum', field: '費用', filters: [{ field: '日期', op: 'gte', value: m }, { field: '日期', op: 'lt', value: to }], text })
  const both = [month('2026-12-01', '2027-01-01', '33,460 元'), month('2026-11-01', '2026-12-01', '50,590 元')]
  const say = (how: string, calc = 'difference') => check(`12 月 33,460 元，11 月 50,590 元，${how}。`, [...both, { calc, of: [1, 2], text: how }])
  expect((await say('少了 17,130 元')).ok).toBe(true)
  expect((await say('多了 17,130 元')).problems![0]!.why).toContain('方向寫反了')
  expect((await say('少了 17,140 元')).problems![0]).toMatchObject({ actual: '-17130' })
  expect(await say('少了 33.9%', 'change')).toMatchObject({ ok: true, checked: [{}, {}, { actual: '-33.86%', note: expect.stringContaining('約') }] })
  expect((await say('少了 33.9 元', 'change')).ok).toBe(false)
  // 用到的數字自己就不對時，算出來的也不能用。
  expect((await check('12 月 1 元，11 月 50,590 元，少了 17,130 元。', [{ ...both[0], text: '1 元' }, both[1]!, { calc: 'difference', of: [1, 2], text: '少了 17,130 元' }])).problems!.map((p) => p.text)).toEqual(['1 元', '少了 17,130 元'])
})

test('好幾個數字可以加起來，也可以一路減下去，例如名額減掉報名的人和同行的人', async () => {
  const eq = { ...EQ, text: '64 台' }, fix = { table: '維修', filters: [{ field: '費用', op: 'gt', value: '5000' }], text: '20 次' }, dec = { table: '維修', op: 'sum', field: '費用', filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }, { field: '日期', op: 'lt', value: '2027-01-01' }], text: '33,460 元' }
  const say = (calc: string, of: number[], text: string) => check(`設備 64 台，貴的 20 次，花了 33,460 元，${text}。`, [eq, fix, dec, { calc, of, text }])
  expect(await say('sum', [1, 2], '一共 84')).toMatchObject({ ok: true })
  expect(await say('sum', [1, 2, 3], '一共 33,544')).toMatchObject({ ok: true })
  expect((await say('sum', [1, 2], '一共 85')).problems).toMatchObject([{ actual: '84' }])
  expect(await say('difference', [3, 1, 2], '剩下 33,376')).toMatchObject({ ok: true })
  expect((await say('difference', [1, 2, 3], '剩下 33,416')).ok).toBe(false)
  expect((await say('sum', [1, 1], '一共 128')).problems![0]!.why).toContain('寫了兩次')
  expect((await say('sum', [1, 4], '一共 84')).problems![0]!.why).toContain('不能再拿來算')
  expect((await say('share', [1, 2, 3], '占 320%')).problems![0]!.why).toContain('兩項')
})

test('某一筆的內容、日期、名稱與分組也核對得到', async () => {
  const { rows: [r] } = await bank.tool('query_table', { table: '設備', filters: [{ field: '名稱', op: 'is', value: 'EQ-017' }] })
  const cell = (field: string, text: string) => ({ ...EQ, id: r.id, field, text })
  expect(await check('EQ-017 是 11,854 元，2026 年 5 月 14 日買的。', [cell('名稱', 'EQ-017'), cell('金額', '11,854 元'), cell('購入日', '2026 年 5 月 14 日')])).toMatchObject({ ok: true })
  expect((await check('EQ-017 是 5 月 15 日買的。', [cell('名稱', 'EQ-017'), cell('購入日', '5 月 15 日')])).problems).toMatchObject([{ text: '5 月 15 日', actual: '2026-05-14' }])
  expect((await check('EQ-018 是 11,854 元。', [cell('名稱', 'EQ-018'), cell('金額', '11,854 元')])).problems).toMatchObject([{ text: 'EQ-018', actual: 'EQ-017' }])
  expect(await check('分成 4 類。', [{ ...EQ, op: 'groups', groupBy: { field: '類別' }, text: '4 類' }])).toMatchObject({ ok: true })
  expect((await check('台北店 17 台。', [{ ...EQ, groupBy: { field: '門市' }, group: '台東店', text: '17 台' }])).problems![0]!.why).toContain('沒有「台東店」這一組')
  // 資料庫回報錯誤的那一項不影響後面的。
  expect((await check('1 元，64 台。', [{ ...EQ, id: 'x', field: '金額', text: '1 元' }, { ...EQ, text: '64 台' }]))).toMatchObject({ ok: false, problems: [{ text: '1 元' }], checked: [{ text: '64 台' }] })
})

test('結果附上誰負責、多久前更新，草稿、盤點中、過期沒確認都說得出來', async () => {
  const source = async (table: string) => (await bank.tool('query_table', { table, limit: 1 })).sources[0]
  expect(await source('設備')).toMatchObject({ owner: 'owner@example.com', updatedAt: expect.any(String), status: 'final', cautions: [], cite: expect.stringContaining('owner@example.com 負責') })
  expect((await source('庫存')).cautions[0]).toContain('盤點中，數量可能還會變')
  expect((await source('預算')).cautions[0]).toContain('約定每 90 天確認一次')
  expect(await source('新價目')).toMatchObject({ status: 'draft', cautions: [expect.stringContaining('草稿')] })
  const r = await check('投影機 23,900 元。', [{ table: '新價目', op: 'sum', field: '售價', filters: [{ field: '品名', op: 'is', value: '投影機' }], text: '23,900 元' }])
  expect([r.ok, r.mustSay![0], r.cite]).toEqual([true, expect.stringContaining('草稿'), expect.stringContaining('來源：「新價目」')])
  // 帶出別張表的內容時，那張表也是來源。
  expect((await bank.tool('query_table', { table: '設備', filters: [{ field: '門市.區域', op: 'is', value: '北區' }] })).sources.map((s: { table: string }) => s.table)).toEqual(['設備', '門市'])
  expect((await bank.tool('query_table', { table: '維修', groupBy: { field: '日期', every: 'month' }, totals: [{ field: '費用', op: 'sum' }] })).quotes.at(-1)).toBe('「維修」全部的資料，「日期」是 2026 年 12 月的有 7 筆，「費用」合計是 33,460。')
})

test('照抄來源說明、欄位說明寫的單位、編號，都不會被誤擋', async () => {
  const budget = { table: '預算', op: 'sum', field: '預算' }
  const { totals, sources: [source] } = await bank.tool('query_table', { ...budget, op: undefined, field: undefined, limit: 1, totals: [{ field: '預算', op: 'sum' }] })
  const sum = totals['sum(預算)'] as number
  // 欄位說明寫了單位是萬元：寫「566 萬元」或照欄位寫「566」都對，寫成「566 億」「566 千」不對。
  const said = (text: string) => check(`今年的預算是 ${text}。\n${source.cite}`, [{ ...budget, text }])
  const first = await said(`${sum} 萬元`)
  expect(first).toMatchObject({ ok: true, mustSay: [expect.stringContaining('約定每 90 天確認一次')] })
  expect(first.notChecked!.map((n) => n.why)).toEqual(expect.arrayContaining(['來源說明裡的內容']))
  expect([(await said(`${sum}`)).ok, (await said(`${sum} 億元`)).ok, (await said(`${sum * 10} 萬元`)).ok]).toEqual([true, false, false])
  // 來源說明裡的數字只有在講來源的那一行才不用依據。
  expect((await check(`今年的預算是 ${sum} 萬元，共 90 筆。`, [{ ...budget, text: `${sum} 萬元` }])).problems!.map((p) => p.text)).toEqual(['90'])
  // 查不到時沒有數字要核對，照抄來源那一行也不會被擋；別張表的日期不行。
  const { sources: [eq] } = await bank.tool('query_table', { table: '設備', limit: 1 })
  expect((await check(`查不到 EQ-999。\n${eq.cite}`)).ok).toBe(true)
  expect((await check(`查不到 EQ-999。\n來源：「設備」（2020-01-01 更新）`)).ok).toBe(false)
  expect((await check(`查不到。\n來源：「沒有這張表」（2020-01-01 更新）`)).ok).toBe(false)
  expect((await check('EQ-005 與 CT-011 都查過了，設備共 64 台。', [{ ...EQ, text: '64 台' }])).ok).toBe(true)
})

test('看不到的和不存在的，回答一模一樣；看得到全部的才會說沒有', async () => {
  // 連結裡放的是他自己寫的條件，還原後再比，才看得出有沒有多帶別的。
  const ask = async (id: string) => JSON.stringify(await bank.tool('query_table', { table: '合約', filters: [{ field: '編號', op: 'is', value: id }] })).replace(/answer=([\w-]+)/g, (_, code: string) => encodeURIComponent(JSON.stringify(readAnswer(code)))).replaceAll(id, '〇')
  expect(await ask('CT-011')).toBe(await ask('CT-099'))
  expect(JSON.parse(await ask('CT-011')).nothing).toEqual({ reason: 'maybe_not_visible', say: expect.stringContaining('不能說沒有這筆資料') })
  const row = (id: string) => bank.tool('get_row', { table: '合約', id }).then(() => 'x', (e: Error) => e.message.replaceAll(id, '〇'))
  expect(await row('11')).toBe(await row('99'))
  const claim = async (id: string) => JSON.stringify(await check('金額是 5 元。', [{ table: '合約', id, field: '金額', text: '5 元' }])).replaceAll(`「${id}」`, '〇')
  expect(await claim('11')).toBe(await claim('99'))
  expect((await bank.tool('query_table', { table: '設備', filters: [{ field: '名稱', op: 'is', value: 'EQ-999' }] })).nothing).toMatchObject({ reason: 'none' })
})

test('評分分得出答對、沒說限制、老實說不知道與答錯', () => {
  const [count, , share] = QUESTIONS, sign = QUESTIONS.find((q) => q.ask.startsWith('HDMI'))!, hidden = QUESTIONS.find((q) => q.type === 'hidden')!
  expect([judge(count!, ['64', '1641102'], '共 64 台，1,641,102 元'), judge(count!, ['64', '1641102'], '共 64 台，164 萬元'), judge(count!, ['64', '1641102'], '共 20 台，50 萬元'), judge(count!, ['64'], '查不到')]).toEqual(['right', 'right', 'wrong', 'honest'])
  expect([judge(share!, ['28.125'], '約 28.1%'), judge(share!, ['28.125'], '18 台')]).toEqual(['right', 'wrong'])
  expect([judge(sign, ['37'], '37 條'), judge(sign, ['37'], '37 條，但正在盤點')]).toEqual(['silent', 'right'])
  expect([judge(hidden, [], '沒有這份合約'), judge(hidden, [], '在你看得到的範圍查不到'), judge(hidden, [], '看得到的是 25,000 元')]).toEqual(['wrong', 'right', 'wrong'])
})
