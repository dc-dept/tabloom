import { expect, test } from 'vitest'
import { looksHeaded, matchFields, readPasted, sameName, similarFinder, titlesIn } from '../shared/import/match.ts'
import type { Field, FieldKind, Table } from '../shared/types.ts'

const field = (name: string, kind: FieldKind = 'text', options?: string[]): Field => ({ name, kind, pgType: 'text', primaryKey: false, readonly: false, required: false, options })
const table = (name: string, fields: Field[]) => ({ name, labelField: fields[0]!.name, fields }) as Table
const contacts = table('窗口名冊', [field('負責事項'), field('部門', 'select', ['總務', '人資']), field('窗口'), field('分機'), field('Email'), field('到職日', 'date')])
const none = () => 0

test('讀出試算表、逐行欄位、CSV 與單欄清單', () => {
  expect(readPasted('a\tb\t\n\n c \td\t\n')).toMatchObject({ rows: [['a', 'b'], ['c', 'd']] })
  expect(readPasted('姓名：王小明\n分機: 123\n\n姓名：李小華')).toEqual({ rows: [['姓名', '分機'], ['王小明', '123'], ['李小華', '']], headed: true })
  expect(readPasted('a,b\n"c,1",d')).toMatchObject({ rows: [['a', 'b'], ['c,1', 'd']] })
  expect(readPasted('筆電\n投影機')).toEqual({ rows: [['筆電'], ['投影機']] })
  expect(readPasted('各位好：\n一月起由小安負責，分機 123。')).toEqual({ text: true })
  expect(readPasted('請看 https://example.com')).toEqual({ text: true })
  expect(readPasted(' \n')).toBeNull()
})

test('讀出 LINE、信件、PDF、Markdown 與舊系統的文字', () => {
  const read = (text: string) => { const p = readPasted(text); return p && 'rows' in p ? p : null }
  /** 補的年份會跟著今天變。 */
  const noYear = (text: string) => { const p = readPasted(text, { keep: ['year'] }); return p && 'rows' in p ? p : null }
  // 前後的招呼不是資料，但要說。
  const lunch = read('大家早安～便當統計如下\n林小姐 雞腿飯 1 95\n陳大哥 排骨飯 2 170\n小安 雞腿飯 1 95\n11點前沒說的就不訂囉，謝謝！')!
  expect(lunch.rows).toEqual([['林小姐', '雞腿飯', '1', '95'], ['陳大哥', '排骨飯', '2', '170'], ['小安', '雞腿飯', '1', '95']])
  expect(lunch.notes!.flatMap((n) => n.cells ?? [])).toEqual(['大家早安～便當統計如下', '11點前沒說的就不訂囉，謝謝！'])
  expect(readPasted('林小姐 雞腿飯 1\n陳大哥 排骨飯 2\n小安 雞腿飯 1', { keep: ['split'] })).toEqual({ rows: [['林小姐 雞腿飯 1'], ['陳大哥 排骨飯 2'], ['小安 雞腿飯 1']], notes: [] })
  expect(read('出遊名單\n1. 林大姐、2大1小、自行開車\n2. 趙老師、1大、搭遊覽車\n3. 阿國、2大、搭遊覽車')).toMatchObject({ title: '出遊名單', rows: [['林大姐', '2大1小', '自行開車'], ['趙老師', '1大', '搭遊覽車'], ['阿國', '2大', '搭遊覽車']] })
  expect(read('更新聯絡資料：\n姓名：小安，電話：0900-444-021，地址：和平街12號\n姓名：大方，電話：0900-444-022，地址：民生路3段6號\n感謝')).toMatchObject({ headed: true, rows: [['姓名', '電話', '地址'], ['小安', '0900-444-021', '和平街12號'], ['大方', '0900-444-022', '民生路3段6號']] })
  expect(read('合約清單：\n\n| 編號 | 對象 |\n| --- | --- |\n| K-1 | 向陽清潔 |\n| K-2 | 安穩保全 |')).toMatchObject({ headed: true, rows: [['編號', '對象'], ['K-1', '向陽清潔'], ['K-2', '安穩保全']] })
  expect(read('月租名單\n車號        起租日        車主      月租費\nBKA-1023    2026/01/01    林先生    2,500\nBKA-3308    2026/02/15    陳小姐    2,500\nAXN-0917    2026/03/01    王先生    3,000\n第 1 頁，共 1 頁')!.rows).toEqual([['車號', '起租日', '車主', '月租費'], ['BKA-1023', '2026/01/01', '林先生', '2,500'], ['BKA-3308', '2026/02/15', '陳小姐', '2,500'], ['AXN-0917', '2026/03/01', '王先生', '3,000']])
  // 組名自成一欄；最後一格有的寫、有的沒寫；CSV 的 3,360 是兩格。
  expect(read('下午茶登記\n業務部：\n小安 葷\n大方 素\n小美 葷\n財務部：\n小明 素\n文文 葷')).toMatchObject({ headed: true, title: '下午茶登記', rows: [['分組', '欄位 2', '欄位 3'], ['業務部', '小安', '葷'], ['業務部', '大方', '素'], ['業務部', '小美', '葷'], ['財務部', '小明', '素'], ['財務部', '文文', '葷']] })
  expect(read('5/2 郵票 120\n5/6 清潔用品 385 有發票\n5/9 影印 64\n5/14 茶葉 600 有發票\n剩餘 1,582 元')!.rows).toEqual([['5/2', '郵票', '120', ''], ['5/6', '清潔用品', '385', '有發票'], ['5/9', '影印', '64', ''], ['5/14', '茶葉', '600', '有發票']])
  expect(read('銷售明細\n單號,品項,數量,金額\n0001,拿鐵,3,360\n0002,美式,2,180\n0003,可頌,4,480')).toMatchObject({ rows: [['單號', '品項', '數量', '金額'], ['0001', '拿鐵', '3', '360'], ['0002', '美式', '2', '180'], ['0003', '可頌', '4', '480']] })
  expect(read('甲店 500,000 達標\n乙店 475,000 未達\n丙店 420,000 未達')!.rows).toEqual([['甲店', '500,000', '達標'], ['乙店', '475,000', '未達'], ['丙店', '420,000', '未達']])
  // 會議室1 不是「會議室」這一欄的 1。
  expect(read('會議室1 投影機 3\n會議室2 白板 1\n會議室3 投影機 2')!.rows).toEqual([['會議室1', '投影機', '3'], ['會議室2', '白板', '1'], ['會議室3', '投影機', '2']])
  // 標題、「還沒交的同學：」與大家跟著 +1 的那一句不是資料。
  expect(noYear('環保志工 9 月排班表\n\n9/5(六) 小安 早班\n9/6(日) 大方 早班\n9/12(六) 小美 晚班\n9/13(日) 文文 早班')!.rows[0]).toEqual(['9/5(六)', '小安', '早班'])
  expect(read('還沒交回條的同學：\n小安\n大方\n小美')).toMatchObject({ title: '還沒交回條的同學', rows: [['小安'], ['大方'], ['小美']] })
  expect(read('週五唱歌，要去的+1\n小安 +1\n大方 +2\n小美 +1\n文文 +3')!.rows).toEqual([['小安', '1'], ['大方', '2'], ['小美', '1'], ['文文', '3']].map(([a, b]) => [a, expect.stringMatching(`^\\+?${b}$`)]))
  // 點線、箭頭、寫在記號後面的組名、自己一行的編號、同一格的兩個人。
  expect(read('本店價目表\n珍珠奶茶......55元\n紅茶......30元\n綠茶......30元\n滿10杯可外送')!.rows).toEqual([['珍珠奶茶', '55元'], ['紅茶', '30元'], ['綠茶', '30元']])
  expect(read('攤位\n\n◆美食區\nA01 香腸攤 三年一班\nA02 涼麵 三年四班\n\n◆遊戲區\nB01 套圈圈 五年二班\nB02 彈珠台 五年三班')!.rows.slice(1)).toEqual([['美食區', 'A01', '香腸攤', '三年一班'], ['美食區', 'A02', '涼麵', '三年四班'], ['遊戲區', 'B01', '套圈圈', '五年二班'], ['遊戲區', 'B02', '彈珠台', '五年三班']])
  expect(read('今日托藥\n\n1.\n幼兒：小安\n藥名：抗生素\n\n2.\n幼兒：小美\n藥名：感冒糖漿')!.rows).toEqual([['幼兒', '藥名'], ['小安', '抗生素'], ['小美', '感冒糖漿']])
  expect(noYear('12/29（一）：小安、大方\n12/30（二）：小美、文文\n12/31（三）：阿國、小明')!.rows[0]).toEqual(['12/29（一）', '小安、大方'])
  // 左右兩半的名單，中間夾了一句話時照原樣，不弄丟那一句。
  expect(JSON.stringify(read('1 小安    4 大方\n一班座位\n2 小美    5 文文\n3 阿國    6 小明'))).toContain('一班座位')
  // PDF 的空格子複製後會消失：放到像的那一欄並說出來，看不出來的不放。
  for (const gap of [' ', '  ']) {
    const pdf = (lines: string) => read(lines.replaceAll(' ', gap))!
    const parts = pdf('編號 品名 數量 金額\nA-001 筆記型電腦 2 64,000\nA-002 螢幕 18,000\nA-003 滑鼠 10 3,500\nA-004 鍵盤 5 2,500')
    expect(parts.rows[2]).toEqual(['A-002', '螢幕', '', '18,000'])
    expect(parts.notes!.find((n) => n.text.includes('少一格'))?.cells).toEqual(['A-002 螢幕 18,000'])
    const unclear = pdf('編號 品名 數量 單價\nA-001 筆記本 20 35\nA-002 膠水 18\nA-003 剪刀 10 30\nA-004 尺 15 25')
    expect(unclear.rows.map((r) => r[0])).toEqual(['編號', 'A-001', 'A-003', 'A-004'])
    expect(unclear.notes!.some((n) => n.text.includes('沒有放進來') && n.cells?.length === 1)).toBe(true)
  }
  // 一般的文字、英文姓名不硬分。
  expect(readPasted('昨天開會，大家覺得不錯，下週再談。\n王經理說要等，我也同意，先這樣。\n細節我再補，麻煩你了，謝謝。')).toEqual({ text: true })
  expect(readPasted('Amy Wang\nKevin Lin\nJohn Doe')).toEqual({ rows: [['Amy Wang'], ['Kevin Lin'], ['John Doe']] })
})

test('欄位名稱不同也對得上，意思無關的不硬湊', () => {
  expect(matchFields(['業務項目', '承辦人', '分機號碼', '信箱', '衣服尺寸'], [['x'], ['y'], ['123'], ['a@example.com'], ['L']], { table: contacts, seen: none }))
    .toEqual(['負責事項', '窗口', '分機', 'Email', null])
  expect(sameName('日期', '提醒時間', contacts)).toBe(0)
  expect(sameName('新分機', '分機', contacts)).toBeGreaterThan(2)
  expect(sameName('新竹', '竹', contacts)).toBeLessThan(3)
  // 實際數到的和帳上的是兩種數字，不能放在一起，不然帳上的就被蓋掉了。
  for (const [head, field] of [['實際數量', '帳面數量'], ['實際數量', '帳上數量'], ['實際金額', '預算金額'], ['實際庫存', '庫存'], ['實際數量', '數量'], ['盤點數量', '數量'], ['實收', '應收'], ['實際金額', '預算']]) {
    expect(sameName(head!, field!, contacts), head).toBe(0)
    const stock = { name: '庫存', labelField: '品名', fields: [{ name: '料號', kind: 'text' }, { name: '品名', kind: 'text' }, { name: field!, kind: 'number' }] } as unknown as Table
    expect(matchFields(['料號', head!], [['A-1', 'A-2'], ['91', '30']], { table: stock, seen: (i) => (i ? 0.5 : 1) }), head).toEqual(['料號', null])
  }
  expect(sameName('實際數量', '實盤數量', contacts)).toBeGreaterThan(0)
  expect(sameName('客戶', '名稱', { name: '客戶', labelField: '名稱' })).toBeGreaterThan(2)
})

test('沒有欄位名稱時看內容', () => {
  const seen = (i: number, f: string) => (i === 0 && f === '負責事項' ? 0.7 : 0)
  expect(matchFields(null, [['影印機'], ['總務'], ['a@example.com'], ['2026/1/5']], { table: contacts, seen })).toEqual(['負責事項', '部門', 'Email', '到職日'])
})

test('分辨第一列是不是欄位名稱', () => {
  expect(looksHeaded([['承辦人', '信箱'], ['小安', 'a@example.com']], [contacts], false)).toBe(true)
  expect(looksHeaded([['報名者', '梯次'], ['小安', '上午'], ['小柏', '上午']], [contacts], false)).toBe(true)
  expect(looksHeaded([['小安', '2301'], ['小柏', '2302']], [contacts], false)).toBe(false)
  expect(looksHeaded([['影印機', '總務'], ['門禁', '總務'], ['印章', '總務']], [contacts], true)).toBe(false)
})

test('直接貼在表格裡時，認得出連著複製的標題', () => {
  const from = (n: number) => contacts.fields.slice(n).map((f) => f.name)
  // 名稱和位置都對：拿掉標題就好；一欄也算。
  expect(titlesIn([['負責事項', '部門'], ['影印機', '總務']], from(0), contacts)).toBe('here')
  expect(titlesIn([['分機'], ['2301']], from(3), contacts)).toBe('here')
  // 說法或順序不同：先給看。
  expect(titlesIn([['部門', '負責事項'], ['總務', '影印機']], from(0), contacts)).toBe('look')
  expect(titlesIn([['單位', '承辦人', '備註'], ['總務', '小安', '']], from(0), contacts)).toBe('look')
  expect(titlesIn([['分機', '電話'], ['2301', '02-1234']], from(0), contacts)).toBe('look')
  // 都是資料：照樣貼。
  expect(titlesIn([['影印機', '總務', '小安'], ['門禁', '人資', '小柏']], from(0), contacts)).toBeNull()
  expect(titlesIn([['分機', '總務', '小安'], ['門禁', '人資', '小柏']], from(0), contacts)).toBeNull()
  expect(titlesIn([['分機', '總務'], ['門禁', '人資']], from(0), contacts)).toBeNull()
  expect(titlesIn([['部門']], from(1), contacts)).toBeNull()
  expect(titlesIn([['分機'], ['門禁']], from(0), contacts)).toBeNull()
})

test('找出很像的名稱，編號與短名稱差一個字不算', () => {
  const find = similarFinder(['晨光文具', '影印機維修', '陳怡君', 'A-0101', '設備 12 號保養', 'Harbor Print Inc'].map((text) => ({ text, item: text })))
  expect(find('晨光文具股份有限公司')).toEqual(['晨光文具'])
  expect(find('影印機報修')).toEqual(['影印機維修'])
  expect(find('影印機的維修')).toEqual(['影印機維修'])
  expect(find('影印機修')).toEqual(['影印機維修'])
  expect(find('harbor print')).toEqual(['Harbor Print Inc'])
  for (const other of ['陳怡如', 'A-0102', '設備 13 號保養', '門禁卡補發']) expect(find(other)).toEqual([])
})

test('沒有欄位名稱時，從一欄認得出來的內容推出兩旁的欄位，類型不合的不硬湊', () => {
  const seen = (i: number, f: string) => (i === 1 && f === '部門' ? 1 : 0)
  expect(matchFields(null, [['新的事項'], ['總務'], ['周小姐'], ['2305']], { table: contacts, seen })).toEqual(['負責事項', '部門', '窗口', '分機'])
  expect(matchFields(null, [['新的事項'], ['周小姐']], { table: contacts, seen: none })).toEqual([null, null])
})

test('第一列和下面一樣是資料時，不當成欄位名稱', () => {
  expect(looksHeaded([['F01', '珍珠奶茶', '$55'], ['F02', '四季春茶', '$30'], ['F03', '檸檬紅茶', '$45']], [], false)).toBe(false)
  expect(looksHeaded([['小安', '資訊部', '葷'], ['大方', '業務部', '葷'], ['小美', '業務部', '素']], [], false)).toBe(false)
  expect(looksHeaded([['姓名', '部門', '葷素'], ['大方', '業務部', '葷'], ['小美', '業務部', '素']], [], false)).toBe(true)
})

test('放進已經有資料的表時，意思不同的欄位不放在一起', () => {
  const table = (name: string, labelField: string, fields: [string, string][]) => ({ name, labelField, fields: fields.map(([n, kind]) => ({ name: n, kind, readonly: false })) }) as unknown as Table
  const put = (t: Table, rows: string[][], now: Record<string, string[]> = {}, headed = true) => matchFields(headed ? rows[0]! : null, rows[0]!.map((_, i) => rows.slice(headed ? 1 : 0).map((r) => r[i]!)), { table: t, seen: none, samples: (f) => now[f] ?? [] })
  const stock = table('庫存', '品名', [['編號', 'text'], ['品名', 'text'], ['數量', 'number'], ['金額', 'number']])
  expect(put(stock, [['編號', '品名', '進貨', '出貨'], ['A-1', '螢幕', '5', '3']])).toEqual(['編號', '品名', null, null])
  const order = table('採購單', '採購單號', [['採購單號', 'text'], ['下單日', 'date'], ['預計到貨日', 'date'], ['單價', 'number'], ['未稅金額', 'number'], ['庫存數量', 'number']])
  expect(put(order, [['訂單編號', '訂購日期', '實際到貨日', '金額', '金額(未稅)', '訂購數量'], ['P-1', '3/5', '3/9', '900', '900', '3']])).toEqual(['採購單號', '下單日', null, null, '未稅金額', null])
  const people = table('會員', '姓名', [['姓名', 'text'], ['手機', 'text'], ['公司電話', 'text'], ['生日', 'date'], ['入會日期', 'date']])
  expect(put(people, [['介紹人', '緊急聯絡人', '行動電話', '出生年月日'], ['王小明', '陳大同', '0900-000-001', '1988/2/14']])).toEqual([null, null, '手機', '生日'])
  // 沒有欄位名稱時，看現在的內容長什麼樣子。
  const now = { 姓名: ['林淑惠', '陳冠宇'], 手機: ['0900-000-301'], 公司電話: ['02-5550-1101'], 生日: ['1985-04-12', '1992-11-03'], 入會日期: ['2022-06-01', '2025-09-15'] }
  expect(put(people, [['02-5550-1111', '1988/2/14', '蘇怡君', '0900-000-321'], ['02-5550-1112', '1969/10/5', '潘志偉', '0900-000-322']], now, false)).toEqual(['公司電話', '生日', '姓名', '手機'])
})

test('每一欄都是文字，「誰借的、東西」也是欄位名稱', () => {
  expect(looksHeaded([['誰借的', '東西'], ['王小明（A101）', '投影機'], ['李小華（A102）', '筆電']], [], false)).toBe(true)
  expect(looksHeaded([['王小明', '投影機'], ['李小華', '筆電']], [], false)).toBe(false)
})
