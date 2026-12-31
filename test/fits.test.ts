import { expect, test } from 'vitest'
import { emptyConfig, type Field, type FieldKind, type Table, type ViewKind } from '../shared/types.ts'
import { extrasOf, fitOf, openOnly, picksOf, guessWide } from '../web/src/view/fits.ts'

const KINDS: Partial<Record<ViewKind, FieldKind[]>> = { kanban: ['select'], calendar: ['date', 'datetime'], timeline: ['date', 'datetime'], gallery: ['image', 'text', 'longtext'], across: [] }
const field = (text: string): Field => { const [name, kind = 'date', ...options] = text.split(':'); return { name, kind, pgType: '', primaryKey: false, readonly: false, required: false, ...(kind === 'select' && { options }), ...(kind === 'link' && { linkTable: options[0] }) } as Field }
const table = (name: string, ...fields: string[]) => ({ name, fields: fields.map(field), views: [], can: { alter: true, insert: true } }) as unknown as Table
const fit = (kind: ViewKind, t: Table, tables: Table[] = [t]) => { const { uses, missing, ready } = fitOf(kind, KINDS[kind]!, t, tables); return { uses: uses.map((f) => f.name), missing: missing.map((m) => m.name), ready } }

test('每種畫面用到哪些現有的欄位、還差哪些', () => {
  const lent = table('設備借用', '借用人:text', '設備:link:設備清單', '借出日', '預計歸還', '歸還日')
  expect(fit('timeline', lent)).toEqual({ uses: ['借出日', '預計歸還'], missing: [], ready: true })
  expect(fit('calendar', lent)).toEqual({ uses: ['借出日'], missing: [], ready: true })
  expect(fit('kanban', lent)).toEqual({ uses: [], missing: ['狀態'], ready: false })
  expect(fit('gallery', lent)).toEqual({ uses: [], missing: ['照片'], ready: false })
  // 連到的那張表看不到時，跨表也做不出來。
  expect(fit('across', lent).ready).toBe(false)
  const tools = table('設備清單', '名稱:text')
  expect(fit('across', lent, [lent, tools]).uses).toEqual(['設備'])
  expect(fit('across', tools, [lent, tools]).ready).toBe(true)
  // 只有一天也畫得出來，但說得出差結束日。
  expect(fit('timeline', table('拜訪', '拜訪日'))).toEqual({ uses: ['拜訪日'], missing: ['結束日'], ready: true })
  expect(fit('timeline', tools)).toEqual({ uses: [], missing: ['開始日', '結束日'], ready: false })
})

test('怎樣算是還沒做完：打勾、狀態，或做完那天才填的日期', () => {
  const open = (...fields: string[]) => { const o = openOnly(fields.map(field)); return o && [o.name, o.filter.field, o.filter.op] }
  expect(open('借出日', '預計歸還', '歸還日')).toEqual(['還沒還的', '歸還日', 'empty'])
  expect(open('報修日', '完成日')).toEqual(['還沒完成的', '完成日', 'empty'])
  expect(open('狀態:select:待處理:已完成', '完成日')).toEqual(['還沒完成的', '狀態', 'isNot'])
  expect(open('已繳:checkbox')).toEqual(['還沒繳的', '已繳', 'isFalse'])
  // 排好的計畫，每一筆一開始就填了。
  expect(open('開始日', '完成日')).toBeNull()
  expect(open('開始日', '預計完成日', '完成日')).toEqual(['還沒完成的', '完成日', 'empty'])
  expect(open('預計歸還日', '下次校驗日')).toBeNull()
  // 提醒看的就是這一天時，不能又要它空白。
  expect(openOnly([field('借出日'), field('歸還日')], '歸還日')).toBeNull()
})

test('「還沒還的」「該還了」依現有的欄位列出來，已經有的直接打開，沒有的說出差哪一欄', () => {
  const list = (t: Table) => picksOf(t).map((p) => [p.name, p.type, ...p.fit.uses.map((f) => f.name), ...p.fit.missing.map((m) => `＋${m.name}`), ...(p.view ? [p.view.id] : [])])
  const lent = table('設備借用', '借出日', '預計歸還', '歸還日')
  expect(list(lent)).toEqual([['還沒還的', 'open', '歸還日'], ['該還了', 'due', '預計歸還']])
  lent.views = [{ id: '7', name: '在外面的', kind: 'grid', config: { ...emptyConfig(), filters: [{ field: '歸還日', op: 'empty' }] } }, { id: '8', name: '催還', kind: 'grid', config: { ...emptyConfig(), remind: true, filters: [{ field: '歸還日', op: 'empty' }, { field: '預計歸還', op: 'within', value: '3' }] } }] as Table['views']
  expect(list(lent)).toEqual([['還沒還的', 'open', '歸還日', '7'], ['該還了', 'due', '預計歸還', '8']])
  expect(list(table('設備借用', '借出日'))).toEqual([['還沒還的', 'missing', '＋歸還日'], ['該還了', 'missing', '＋預計歸還日']])
  expect(list(table('客戶', '名稱:text'))).toEqual([['快到期的', 'missing', '＋到期日']])
})

test('建議加上的欄位：已經有的用現有的，看得出來的不再建議', () => {
  const extras = (kind: ViewKind, t: Table, now = {}) => extrasOf(kind, t, now).map((x) => `${x.field ? '用' : '加'}${x.name}`)
  expect(extras('timeline', table('工程', '工作:text', '開始日'), { by: '開始日' })).toEqual(['加結束日', '加負責人', '加狀態'])
  // 結束日與狀態都有了，只是還沒用在圖上。
  const work = table('工程', '工作:text', '開始日', '結束日', '負責人:text', '狀態:select:待處理:已完成')
  expect(extras('timeline', work, { by: '開始日' })).toEqual(['用結束日', '用狀態'])
  expect(extras('timeline', work, { by: '開始日', end: '結束日', color: '狀態' })).toEqual([])
  // 有歸還日就知道還了沒有，不必再加狀態。
  expect(extras('timeline', table('借用', '借用人:text', '借出日', '歸還日'), { by: '借出日', end: '歸還日' })).toEqual([])
  expect(extras('kanban', table('待辦', '事項:text', '狀態:select:待處理'), { by: '狀態' })).toEqual(['加負責人', '加到期日'])
  // 只有一天的活動不必問結束日。
  expect(extras('calendar', table('活動', '名稱:text', '日期', '承辦人:text'), { by: '日期' })).toEqual([])
  expect(extras('gallery', table('設備', '名稱:text', '圖檔:text'))).toEqual(['用照片'])
  expect(extras('chart', table('清單', '名稱:text'))).toEqual(['加日期', '加金額', '加類別'])
})

test('寬表先猜一種排法：有日期就橫著排，有班別又有人的排成排班格', () => {
  const guess = (...fields: string[]) => { const t = { ...table('表', ...fields), primaryKey: '編號', labelField: fields[0]!.split(':')[0]! }; const w = guessWide(t); return w && [w.rows.join(), w.column, w.cells.join(), !!w.blocks] }
  expect(guess('備註:text', '產線:select:一線:二線', '月份', '產量:number')).toEqual(['產線', '月份', '產量', false])
  expect(guess('值班人:text', '日期', '班別:select:早班:晚班')).toEqual(['班別', '日期', '值班人', true])
  // 沒有日期時，兩個分類一個直著、一個橫著。
  expect(guess('型號:text', '容量:select:小:大', '單位數:number')).toEqual(['型號', '容量', '單位數', false])
  expect(guess('名稱:text', '數量:number')).toBeNull()
  expect(guess('日期', '數量:number')).toBeNull()
})
