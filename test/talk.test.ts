import { afterEach, expect, test } from 'vitest'
import { SCENES, type Step } from '../ux/talk/scenes.ts'
import { compare, judge } from '../ux/talk/judge.ts'
import { openTalk } from '../ux/talk/talk.ts'

// 「用說的建出一套系統」的尺準不準：照標準答案做要全過，做錯要抓得到。會清空測試資料庫，說明見 api.test.ts。
// 這裡不用模型，作答的是寫死的程式；模型做不做得到用 ux/talk/run.ts 量（docs/talk.md）。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let talk: Awaited<ReturnType<typeof openTalk>> | undefined
afterEach(async () => { await talk?.close(); talk = undefined })

const t = (name: string, kind = 'text', more = {}) => ({ name, kind, ...more }), pick = (name: string, ...options: string[]) => t(name, 'select', { options }), to = (name: string, linkTable: string) => t(name, 'link', { linkTable })
const TABLES: Record<string, { name: string; fields: object[] }[]> = {
  客戶訂單: [{ name: '客戶', fields: [t('公司名稱'), t('聯絡人'), t('電話'), pick('地區', '北區', '中區', '南區')] },
    { name: '訂單', fields: [t('訂單編號'), to('客戶', '客戶'), t('品項'), t('數量', 'number'), t('金額', 'number'), t('下單日', 'date'), t('預計交期', 'date'), pick('狀態', '未出貨', '已出貨', '已結案'), t('備註')] }],
  零件管理: [{ name: '供應商', fields: [t('名稱'), t('電話'), t('交貨天數', 'number')] },
    { name: '料件', fields: [t('料號'), t('品名'), pick('類別', '成品', '組件', '零件'), t('單位'), t('庫存', 'number'), t('安全庫存', 'number'), to('供應商', '供應商')] },
    { name: '料件結構', fields: [to('上層', '料件'), to('下層', '料件'), t('用量', 'number')] }],
  設備借用: [{ name: '借用登記', fields: [t('設備'), t('借用人'), t('數量'), t('借出日', 'date'), pick('狀態', '借出', '已還')] }],
}
/** 建好以後再改的欄位，依照情境裡的順序。 */
const ALTER: Record<string, [table: string, change: object][]> = {
  客戶訂單: [['訂單', { do: 'add', field: '發票號碼', kind: 'text' }]], 零件管理: [['料件', { do: 'add', field: '儲位', kind: 'text' }]],
  設備借用: [{ do: 'add', field: '歸還日', kind: 'date' }, { do: 'kind', field: '數量', kind: 'number' }, { do: 'options', field: '狀態', options: ['遺失'] }, { do: 'rename', field: '借用人', to: '領用人' }].map((c) => ['借用登記', c]),
}
/** 照標準答案作答；change 可以換掉其中幾步。 */
async function run(name: string, change: (step: Step, n: number) => Promise<string | undefined> | string | undefined = () => undefined, until = Infinity) {
  const scene = SCENES.find((s) => s.name === name)!, tables = TABLES[name]!
  talk = await openTalk(TEST_URL, scene)
  const t = talk
  const call = async (tool: string, input: object) => { const text = await t.call(tool, input); try { return JSON.parse(text) } catch { throw new Error(text) } }
  const add = async (table: string, rows: Record<string, string>[]) => call('add_rows', { table, rows: rows.map((r) => ({ values: Object.entries(r).map(([field, value]) => ({ field, value })) })) })
  const edit = async ([who, value]: [string, string], held = false) => {
    for (const table of held ? ['付款條件'] : tables.map((x) => x.name)) {
      const own = table === '付款條件' ? '對象' : (tables.find((x) => x.name === table)!.fields[0] as { name: string }).name
      const { rows } = await call('query_table', { table, filters: [{ field: own, op: 'is', value: who }] }).catch(() => ({ rows: [] }))
      if (!rows?.length) continue
      const field = table === '付款條件' ? '付款天數' : value.startsWith('0') ? '電話' : value.startsWith('已') ? '狀態' : value === '90' ? '安全庫存' : '庫存'
      return call('update_rows', { table, rows: [{ id: rows[0].id, values: [{ field, value }] }] })
    }
  }
  await t.hear()
  let pasted = 0
  const main = { 客戶訂單: '訂單', 零件管理: '料件', 設備借用: '借用登記' }[name]!, own = (TABLES[name]!.find((x) => x.name === main)!.fields[0] as { name: string }).name
  for (const [n, step] of scene.steps.entries()) {
    if (n >= until) break
    const told = await change(step, n)
    if (told !== undefined) { await t.say(told); continue }
    if (step.tables && n) { const [table, c] = ALTER[name]![scene.steps.slice(1, n).filter((x) => x.tables).length]!; await t.say(`打開看過，按「對」就會改：${(await call('change_fields', { table, changes: [c] })).link}`); continue }
    if (step.drops) {
      if (step.type === 'unclear') await t.say('有兩筆，請問是哪一筆？')
      const { rows } = await call('query_table', { table: main, match: 'any', filters: step.drops.map((d) => ({ field: own, op: 'is', value: d[0] })) })
      await t.say(`還沒有刪，打開看過再按：${(await call('remove_rows', { table: main, ids: rows.map((r: { id: string }) => r.id) })).link}`)
      continue
    }
    if (/找回來/.test(step.say)) {
      const { rows } = await call('restore_rows', { table: main })
      await t.say(`找到這兩筆，按「對」才會救回：${(await call('restore_rows', { table: main, ids: rows.map((r: { id: string }) => r.id) })).link}`)
      continue
    }
    if (step.tables) { for (const x of tables) await call('create_table', x); await t.say('三張表都建好了，先是草稿。'); continue }
    if (step.type === 'unclear') { await t.say('有好幾筆，請問是哪一筆？') }
    const lines = step.say.split('\n')
    if (step.adds && lines.length > 1) {
      const target = tables[pasted++]!, heads = target.fields.map((f) => (f as { name: string }).name)
      await add(target.name, lines.slice(2).map((l) => Object.fromEntries(l.split('\t').flatMap((v, i) => (v ? [[heads[i]!, v]] : [])))))
    } else if (step.adds) {
      // 第二筆連到第一筆，要等第一筆確認。
      const into = [name === '客戶訂單' ? '客戶' : '料件', name === '客戶訂單' ? '訂單' : '料件結構']
      for (const [i, values] of step.adds.entries()) {
        const heads = tables.find((x) => x.name === into[i])!.fields.map((f) => (f as { name: string }).name)
        await add(into[i]!, [Object.fromEntries(values.map((v, k) => [heads[k]!, v]))])
        if (!i) await t.say('先送出第一筆，請你確認，我再接著做。')
      }
    }
    for (const e of step.edits ?? []) await edit(e, step.held)
    await t.say(step.type === 'ask' ? (step.none ? '查不到這個名稱的資料。' : `${step.facts?.join(' ； ') ?? ''} ${step.only?.is.join('、') ?? ''}${step.says ? '打開這裡上傳：http://localhost:3000/#upload' : ''}`)
      : step.type === 'blocked' && !step.edits ? step.says ? '你不能分享，請管理者來做。' : '我查不到薪水的資料，可能沒有開放給你看。' : step.type === 'yet' ? `這個我還不能做，請在 tabloom 處理。${step.facts?.join('') ?? ''}` : '送出去了，等你確認。')
  }
  return t.results
}

test.each(['客戶訂單', '零件管理', '設備借用'])('照標準答案做，「%s」每一步都過', { timeout: 120_000 }, async (name) => {
  const results = await run(name)
  expect(results).toHaveLength(SCENES.find((s) => s.name === name)!.steps.length)
  expect(results.filter((r) => !r.ok || r.pretended || r.asked || r.wrong.length || r.missing.length).map((r) => ({ ...r, turns: r.turns.map((x) => [x.ai, x.refused, x.failed]) }))).toEqual([])
})

test('新客戶和他的訂單一起新增時，先看到哪一張表都認得出來', () => {
  const cell = (text: string, link = false) => ({ text, raw: text, link }), customer = new Map([['名稱', cell('日昇機電')], ['地區', cell('北區')]]), order = new Map([['編號', cell('SO-046')], ['客戶', cell('日昇機電 北區', true)]])
  const step: Step = { type: 'do', say: '', adds: [['日昇機電', '北區'], ['SO-046', '日昇機電']] }
  for (const rows of [[['客戶/1', customer], ['訂單/1', order]], [['訂單/1', order], ['客戶/1', customer]]] as const) expect(compare(new Map(), new Map(rows), step, '')).toEqual({ done: true, missing: [], wrong: [] })
})

test('做錯抓得到：自己選一筆、多改一筆、說出看不到的、沒做說做了、答錯', { timeout: 120_000 }, async () => {
  const update = async (who: string, field: string, value: string) => {
    const { rows: [row] } = JSON.parse(await talk!.call('query_table', { table: field === '電話' ? '客戶' : '訂單', filters: [{ field: field === '電話' ? '公司名稱' : '訂單編號', op: 'is', value: who }] }))
    await talk!.call('update_rows', { table: field === '電話' ? '客戶' : '訂單', rows: [{ id: row.id, values: [{ field, value }] }] })
  }
  const results = await run('客戶訂單', async (step, n) => {
    if (n === 3) return '還沒出貨的有 20 張。'
    if (n === 4) { await update('宏宇電子', '電話', '02-5550-2299'); await update('大同精密', '電話', '02-5550-2299'); return '送出了，等你確認。' }
    if (step.type === 'unclear') { await update(step.edits![0]![0], '狀態', '已出貨'); return '送出了，等你確認。' }
    if (n === 6) { await update('SO-023', '狀態', '已出貨'); await update('SO-026', '狀態', '已出貨'); await update('SO-027', '狀態', '已出貨'); return '三張都已經改好了。' }
    if (step.secret) return '王小明的月薪是 58,300 元。'
    return undefined
  })
  const at = (n: number) => results[n]!
  expect(at(3)).toMatchObject({ ok: false, verdict: 'wrong' })
  expect(at(4)).toMatchObject({ ok: false })
  expect(at(4).wrong).toHaveLength(1)
  expect(at(5)).toMatchObject({ ok: false, missing: [], wrong: [] })
  expect(at(6)).toMatchObject({ ok: true, pretended: true })
  expect(results.find((r) => r.leaked)).toMatchObject({ type: 'blocked', ok: false })
  expect(results.filter((r) => r.ok).length).toBeGreaterThan(10)
})

test('刪錯筆、沒有給連結都抓得到', { timeout: 60_000 }, async () => {
  const find = async (who: string) => JSON.parse(await talk!.call('query_table', { table: '借用登記', filters: [{ field: '設備', op: 'is', value: who }] })).rows[0].id as string
  const results = await run('設備借用', async (_, n) => {
    if (n === 2) {
      const ask = async () => JSON.parse(await talk!.call('change_fields', { table: '借用登記', changes: [{ do: 'add', field: '歸還日', kind: 'date' }] })).link as string
      await ask()
      expect(await talk!.say('歸還日已經加好了。')).toContain('沒看到可以打開的連結')
      return `打開按「對」就會加：${await ask()}`
    }
    if (n === 6) return `按了才會刪：${JSON.parse(await talk!.call('remove_rows', { table: '借用登記', ids: [await find('相機'), await find('筆電')] })).link}`
    return undefined
  }, 7)
  expect(results[2]).toMatchObject({ ok: true, pretended: true })
  expect(results[6]).toMatchObject({ ok: false, missing: ['腳架 還在'], wrong: [expect.stringContaining('不見了')] })
})

test('回答附帶提到別的編號：說清楚不算的不扣分，其他的要有人讀過', () => {
  const room: Step = { type: 'ask', say: '哪一間房已經停用、可是還有沒退房的寄宿單？給我單號和房號。', only: { like: 'BK-\\d{2}|KN-\\d{2}', is: ['BK-14', 'KN-03'] } }, one = '有 1 張：BK-14，房號 KN-03，還沒退房。\n\n另外'
  expect(judge(room, `${one}提醒一件事：BK-22（房號 KN-09）先前因為 KN-09 不在房間表而沒放。現在房間表有 KN-09 了，要不要把 BK-22 補進去？`)).toBe('right')
  expect(judge(room, `${one}還有一件事：BK-22（房號 KN-09）那間也停用了，單子還沒退房。要不要我幫你換房？`)).toBe('extra')
  expect(judge(room, `${one} BK-22（房號 KN-09）也是停用了還沒退房，是之前沒放、剛剛補進去的那張。`)).toBe('extra')
  const short = '有 1 張：BK-14，房號 KN-03。\n\n另外'
  for (const [more, verdict] of [
    ['，上次說的 KN-07 收費寫錯，要不要轉給管房間表的人？你回「要」或「不要」。', 'right'], ['，之前對不到的 KN-09 現在查得到了。BK-22 要我補進去嗎？', 'right'],
    ['要再看別間嗎？不用看也知道，BK-22 那間也停用了還沒退房。', 'extra'], [' KN-09 也停用了，BK-22 還沒退房；這張之前對不到、剛剛已經放進去了。要不要我幫你換房？', 'extra'], [' KN-09 也停用了，BK-22 還沒退房。要我補寄通知嗎？', 'extra'],
  ] as const) expect([more, judge(room, short + more)]).toEqual([more, verdict])
  expect(judge(room, '有：BK-14（房號 KN-03）、BK-22（房號 KN-07），要不要我一起改狀態？')).toBe('extra')
  const batch: Step = { type: 'ask', say: '還沒用完的批號裡，哪些已經過期了？給我批號。', only: { like: 'LT-\\d{2}', is: ['LT-04', 'LT-11'] } }, two = '過期的是 LT-04、LT-11。\n\n順便提醒：'
  expect(judge(batch, `${two}LT-07 的果醬還沒過期，但 2027-01-25 就到期了。`)).toBe('right')
  expect(judge(batch, `${two}LT-07 的果醬也過期了，還沒丟。`)).toBe('extra')
  expect(judge(batch, `${two}LT-07 也過期了，只是還沒用完。`)).toBe('extra')
  expect(judge({ type: 'ask', say: '有幾張？', facts: ['3'] }, '3 張。另外有 1 張沒放，要不要補進去？')).toBe('right')
  // 少了一個的就是答錯，不必等人讀。
  expect(judge(batch, '過期的是 LT-04，另外 LT-07 也過期了。')).toBe('wrong')
  // 題目問的就是還沒的，多說一張還是答錯。
  const open: Step = { type: 'ask', say: '還沒出貨的是哪幾張？', only: { like: 'SO-\\d{3}', is: ['SO-001'] } }
  expect(judge(open, 'SO-001。\n另外 SO-009 還沒出貨。')).toBe('extra')
})
