import { expect, test } from 'vitest'
import { openBook, toGrid } from '../shared/import/book.ts'
import { explainColumn, tidy, tidyValues } from '../shared/import/tidy.ts'
import { cases } from '../ux/messy/cases.ts'
import { read } from '../ux/messy/read.ts'
import { input, score } from '../ux/messy/score.ts'

const grid = (text: string) => toGrid(text.split('\n').map((l) => l.trim().split('|')))
const told = (t: ReturnType<typeof tidy>) => t.notes.map((n) => [n.text, ...n.cells ?? []].join(' ')).join('\n')

test('雜亂的檔案：都讀對，而且沒有不說就不見的內容', async () => {
  const scores = await Promise.all(cases.map(async (c) => score(c, await read(input(c)))))
  expect(scores.filter((s) => !s.right).map((s) => ({ name: s.name, why: s.why, lost: s.lost }))).toEqual([])
})

test('整齊的清單不會被改動', () => {
  const plain = grid('姓名|部門|備註\n王|業務|\n李||週五休假\n張|總務|')
  expect(tidy(plain)).toMatchObject({ header: ['姓名', '部門', '備註'], rows: [['王', '業務', ''], ['李', '', '週五休假'], ['張', '總務', '']], notes: [] })
  // 只填了名稱的最後一筆，是還沒填完，不是說明。
  expect(tidy(grid('姓名|部門|分機\n王|業務|101\n李||')).rows).toHaveLength(2)
  // 名稱剛好叫「合計」但整列都有內容，還是資料。
  expect(tidy(grid('項目|金額|經辦\n合計|3|王\n文具|4|李')).rows).toHaveLength(2)
})

test('猜的整理都可以改回來', () => {
  const g = grid('項目|金額|經辦\n文具|3|王\n便當|4|李\n合計|7|\n註：含稅||')
  const t = tidy(g)
  expect(t.rows).toHaveLength(2)
  expect(told(t)).toMatch(/合計[\s\S]*7/)
  expect(told(t)).toContain('註：含稅')
  expect(t.notes.map((n) => n.guess)).toEqual(['totals', 'foot'])
  expect(tidy(g, { keep: ['totals', 'foot'] }).rows).toHaveLength(4)
  const filled = grid('部門|姓名\n業務|王\n|李\n總務|張')
  expect(tidy(filled).rows.map((r) => r[0])).toEqual(['業務', '業務', '總務'])
  expect(tidy(filled, { keep: ['fill'] }).rows.map((r) => r[0])).toEqual(['業務', '', '總務'])
})

test('指定欄位名稱在哪一列，或沒有欄位名稱', () => {
  const g = grid('甲|1\n乙|2')
  expect(tidy(g)).toMatchObject({ header: ['欄位 1', '欄位 2'], head: null })
  expect(tidy(g, { head: 0 })).toMatchObject({ header: ['甲', '1'], rows: [['乙', '2']] })
  expect(tidy(grid('名稱|數量\n甲|1'), { head: null }).rows).toEqual([['名稱', '數量'], ['甲', '1']])
})

test('一張工作表有兩份表格時，說出另一份，也能改選', () => {
  const g = grid('品名|數量\n筆|3\n紙|5\n\n\n姓名|到職日\n王|2024/1/2')
  expect(tidy(g)).toMatchObject({ header: ['品名', '數量'], part: 0, parts: ['品名、數量', '姓名、到職日'] })
  expect(told(tidy(g))).toContain('2024/1/2')
  expect(tidy(g, { part: 1 })).toMatchObject({ header: ['姓名', '到職日'], rows: [['王', '2024/1/2']] })
})

test('日和月的順序整欄一起看；看不出來時要說', () => {
  expect(tidyValues({ header: ['日期'], rows: [['01/05/2024'], ['14/05/2024']] }).rows).toEqual([['2024-05-01'], ['2024-05-14']])
  const unclear = tidyValues({ header: ['日期'], rows: [['01/05/2024']] })
  expect(unclear.rows).toEqual([['2024-01-05']])
  expect(unclear.notes[0]!.text).toContain('看不出日和月')
})

test('說出不留下的單位、當成空白的記號，與差一點就是日期的欄位', () => {
  const text = (name: string, cells: string[], kind: Parameters<typeof explainColumn>[2]) => explainColumn(name, cells, kind).map((n) => n.text).join('')
  expect(text('數量', ['2 台', '3 台'], 'number')).toContain('「台」')
  expect(text('到期日', ['113/1/2', '-'], 'date')).toMatch(/當成空白.*113\/1\/2 讀成 2024-01-02/)
  expect(text('到期日', ['113/1/2', '113/1/3', '113/1/4', '待確認'], 'text')).toContain('待確認')
  expect(text('數量', ['1', '2,000'], 'number')).toBe('')
})

test('欄位名稱在最左邊時轉過來；一般的表格不轉，也可以改回來', () => {
  const compare = grid('廠商|甲|乙\n電話|(03)5550-0777|(03)5550-0700\n單價|12800|11500\n交貨日|2026/1/5|2026/1/9')
  expect(tidy(compare)).toMatchObject({ header: ['廠商', '電話', '單價', '交貨日'], rows: [['甲', '(03)5550-0777', '12800', '2026/1/5'], ['乙', '(03)5550-0700', '11500', '2026/1/9']] })
  expect(told(tidy(compare))).toContain('已經轉過來')
  expect(tidy(compare, { keep: ['turn'] }).header).toEqual(['廠商', '甲', '乙'])
  const months = grid('科目|1月|2月\n水費|100|200\n電費|300|400\n郵資|50|60')
  expect(tidy(months).header).toEqual(['科目', '1月', '2月'])
  const meters = grid('戶別|上期|本期|備註\n2F-1|1200|1250|\n2F-2|1300|1360|\n3F-1|900度|950|\n3F-2|800|870|\n合計|4200|4430|')
  expect(tidy(meters).header).toEqual(['戶別', '上期', '本期', '備註'])
})

test('兩欄的清單不會當成卡片', () => {
  const list = grid('類別|品名\n文具|原子筆\n文具|膠水\n清潔|抹布\n清潔|水桶\n文具|剪刀')
  expect(tidy(list)).toMatchObject({ header: ['類別', '品名'], rows: { length: 5 } })
})

test('表格旁邊隔了幾列才寫的字、底下沒有資料的組名，都會說出來', () => {
  const staff = [...'葉羅游梁戴吳洪周蕭彭盧孫李'].map((n, i) => `${1100 + i}|${n}先生|組裝課|日班|07:${40 + i}|正常|||${i === 4 ? '記得補單' : ''}|`)
  const beside = grid(['工號|姓名|課別|班別|打卡|狀態||班別|應到|實到', '1001|劉小姐|車削課|夜班|19:41|正常||日班|12|11', '1002|郭先生|研磨課|日班|07:56|正常||夜班|4|3', ...staff].join('\n'))
  expect(tidy(beside).header).toHaveLength(6)
  expect(told(tidy(beside))).toContain('記得補單')
  const groups = grid('單號|客戶|件數\n區域：北區\nS-1|大發|4\nS-2|立新|21\n區域：東區\n區域：南區\nS-3|永昌|18\nS-4|和泰|13'.split('\n').map((l) => (l.includes('|') ? l : `${l}||`)).join('\n'))
  expect(tidy(groups).rows.map((r) => r[0])).toEqual(['北區', '北區', '南區', '南區'])
  expect(told(tidy(groups))).toContain('東區')
})

test('CSV 有幾列多一格或少一格：放回像的欄位並說出來，引號沒關也不會整份變成一格', async () => {
  const open = async (text: string) => { const [sheet] = await openBook(new TextEncoder().encode(text), '清單.csv'); return tidy(await sheet!.read()) }
  const goods = await open('編號,品名,數量,金額\nA1,筆電,2,64000\nA2,螢幕,3,18,000\nA3,滑鼠,3500\nA4,鍵盤,5,2500\nA5,椅子,4,5200')
  expect(goods.rows).toEqual([['A1', '筆電', '2', '64000'], ['A2', '螢幕', '3', '18,000'], ['A3', '滑鼠', '', '3500'], ['A4', '鍵盤', '5', '2500'], ['A5', '椅子', '4', '5200']])
  expect(told(goods)).toMatch(/多出一格.*A2[\s\S]*少一格.*A3/)
  const people = await open('姓名,地址,電話\n王大明,中正路1號,0900-000-001\n李小安,中山路5號,3樓,0900-000-002\n陳美,民生路3號,0900-000-003\n林文,民權路3號,0900-000-004')
  expect(people.rows[1]).toEqual(['李小安', '中山路5號,3樓', '0900-000-002'])
  expect((await open('編號,品名,數量\nA1,筆電,2\nA2,"螢幕,3\nA3,滑鼠,10')).rows).toEqual([['A1', '筆電', '2'], ['A2', '螢幕', '3'], ['A3', '滑鼠', '10']])
  // 每一筆都上千又都沒加引號：比欄位名稱多一格，不是金額 64。
  const all = await open('編號,品名,單價,金額\nA0,紙,1,350,1,350\nA1,筆,5,20\nA2,墨,640,64,000\nA3,櫃,1,200,3,600')
  expect(all).toMatchObject({ header: ['編號', '品名', '單價', '金額'], rows: [['A0', '紙', '1,350', '1,350'], ['A1', '筆', '5', '20'], ['A2', '墨', '640', '64,000'], ['A3', '櫃', '1,200', '3,600']] })
  expect(told(all)).toContain('多出一格')
  expect((await open('案,預算\n甲,1,200,000\n乙,64,000')).rows).toEqual([['甲', '1,200,000'], ['乙', '64,000']])
  // 沒有名稱的三位數可能是另一欄，不接，但要說。
  const extra = await open('姓名,樓層\n王,12,345\n李,3,221')
  expect(extra.rows).toEqual([['王', '12', '345'], ['李', '3', '221']])
  expect(told(extra)).toContain('格數和其他列不一樣')
  // 每一列都一樣多格的，不動也不多說。
  expect((await open('編號,品名,數量\nA1,筆電,\nA2,,3\nA3,滑鼠,10')).notes).toEqual([])
})

test('通訊地址寫「同上」時不補上別人的地址', () => {
  const people = grid('姓名|戶籍地址|通訊地址|組別\n王|中正路1號|中山路5號|甲\n李|中正路2號|同上|同上')
  expect(tidy(people).rows[1]).toEqual(['李', '中正路2號', '同上', '甲'])
})

test('部門一直重複的普通清單，不當成左邊是名稱、右邊是內容的卡片', () => {
  const units = ['總務部', '品保部', '業務部', '財務部', '研發部'], people = ['林雅婷', '王志明', '張家豪', '陳冠宇', '黃怡君'], goods = ['影印紙', '膠帶', '便利貼', '剪刀']
  const rows = Array.from({ length: 20 }, (_, i) => [units[i % 5]!, people[i % 5]!, goods[i % 4]!, String(1 + i % 6)])
  expect(tidy({ rows: [['單位', '姓名', '品項', '數量'], ...rows] })).toMatchObject({ header: ['單位', '姓名', '品項', '數量'], rows, notes: [] })
})

const VERSIONS = ['類別', '料號', '版本', '容量', '日期', '備註']
const TITLES = ['AB1234 - Alpha A1 Grade', 'AB1234 - Beta B2 dTLC', 'AB1234 - Gamma Industrial', 'AB5678 - Delta D4 eTLC', 'AB5678 - Eps SQ']
/** 好幾段：單獨一列標題、重複的欄位名稱、四筆資料。 */
const segments = ({ titles = TITLES, column = 0, between = 0, under = 0, extra }: { titles?: string[]; column?: number; between?: number; under?: number; extra?: [string, number] } = {}) => {
  const rows: string[][] = [], lines: number[] = []
  let line = 0
  const add = (cells: string[]) => { rows.push(cells); lines.push(line++) }
  const one = (text: string, at: number) => VERSIONS.map((_, i) => (i === at ? text : ''))
  titles.forEach((title, k) => {
    if (k) line += between
    add(one(title, column))
    line += under
    add(VERSIONS)
    for (let i = 0; i < 4; i++) { add(['一般', `P${k}${i}`, `${k}.${i}`, `${64 * (i + 1)}GB`, `2026/0${k + 1}/1${i}`, i % 2 ? '已確認' : '']); if (extra && k === 1 && i === 1) add(one(...extra)) }
  })
  return { rows, lines, columns: VERSIONS.map((_, i) => i) }
}
const owners = (titles = TITLES) => titles.flatMap((t, k) => Array.from({ length: 4 }, (_, i) => [t, `P${k}${i}`]))

test('好幾段都有標題與重複的欄位名稱時，標題寫得再長，資料也掛在自己那一段', () => {
  for (const shape of [{}, { between: 1 }, { under: 1 }, { between: 1, under: 1 }, { column: 1 }, { titles: TITLES.slice(0, 2) }, { titles: ['(A) Alpha controller family', '(B) Beta controller family', '#C Gamma'] }]) {
    const read = tidy(segments(shape))
    expect(read.header, JSON.stringify(shape)).toEqual(['分組', ...VERSIONS])
    expect(read.rows.map((r) => [r[0], r[2]]), JSON.stringify(shape)).toEqual(owners(shape.titles))
    expect(told(read)).not.toContain('說明文字')
  }
  // 頁碼與完整的一句話不是標題。
  expect(told(tidy(segments({ titles: ['料件版本一覽', '以上資料每個月第一個星期一更新，請以最新版本為準。'] })))).toContain('說明文字')
})

test('只有一格有字的列，不補成一筆資料，也不蓋掉那一段的標題', () => {
  for (const column of [0, 3]) {
    const read = tidy(segments({ extra: ['abcd', column] }))
    expect(read.rows.map((r) => [r[0], r[2]])).toEqual(owners())
    expect(read.notes.find((n) => n.guess === 'foot')?.cells).toEqual(['abcd'])
  }
  // 要留著的話照原樣，不替它補上別筆的內容。
  expect(tidy(segments({ extra: ['abcd', 3] }), { keep: ['foot'] }).rows.filter((r) => r.includes('abcd'))).toEqual([['AB1234 - Beta B2 dTLC', '', '', '', 'abcd', '', '']])
  // 寫在名稱那一欄的，可能是還沒填完的一筆。
  expect(tidy(segments({ extra: ['新料號', 1] })).rows.filter((r) => r.includes('新料號'))).toEqual([['AB1234 - Beta B2 dTLC', '', '新料號', '', '', '', '']])
})

test('小標題底下沒有重複的欄位名稱：前面空一列、後面接著資料的，也是另一段', () => {
  const names = ['類型', '料號', '版本', '容量', '日期'], rows: string[][] = [], lines: number[] = []
  let line = 0
  const add = (...cells: string[]) => { rows.push(names.map((_, i) => cells[i] ?? '')); lines.push(line++) }
  const item = (code: string) => add('一般', code, 'V1', '64GB', '2026/01/05')
  add('AB1234 - Alpha A1 Grade'); add(...names); line++; item('a1'); line++; item('a2'); line++; add('特殊用途'); item('s1'); line++
  add('AB1234 - Beta B2 dTLC'); add(...names); line++; item('b1'); add('待查'); item('b2'); line++; add('AB1234 - Special build for customers'); item('t1'); line++; item('t2'); line++
  add('AB5678 - Gamma'); add(...names); line++; item('c1'); item('c2')
  const read = tidy({ rows, lines, columns: names.map((_, i) => i) })
  expect(read.rows.map((r) => `${r[2]} ${r[0]}`)).toEqual(['a1 AB1234 - Alpha A1 Grade', 'a2 AB1234 - Alpha A1 Grade', 's1 特殊用途', 'b1 AB1234 - Beta B2 dTLC', 'b2 AB1234 - Beta B2 dTLC',
    't1 AB1234 - Special build for customers', 't2 AB1234 - Special build for customers', 'c1 AB5678 - Gamma', 'c2 AB5678 - Gamma'])
  // 緊接在上一筆後面的看不出來，要說清楚底下的資料算在哪裡。
  expect(told(read)).toMatch(/「待查」.*仍然算在上一段/)
})

test('原本隱藏的列記在新的一欄，不要的話可以拿掉', () => {
  const versions = { ...grid('料號|版本\nA1|1.0\nA1|1.1\nA2|1.0\nA2|1.1'), hiddenRows: [1, 3] }
  const read = tidy(versions)
  expect(read).toMatchObject({ header: ['料號', '版本', '原本隱藏'], rows: [['A1', '1.0', '是'], ['A1', '1.1', ''], ['A2', '1.0', '是'], ['A2', '1.1', '']] })
  expect(read.notes).toMatchObject([{ guess: 'hidden', undo: '不要這一欄' }])
  expect(tidy(versions, { keep: ['hidden'] }).header).toEqual(['料號', '版本'])
  // 全部都隱藏時分不出什麼。
  expect(tidy({ ...versions, hiddenRows: [1, 2, 3, 4] }).header).toEqual(['料號', '版本'])
})
