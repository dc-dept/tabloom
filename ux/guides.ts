import { photo } from './photo.ts'
import type { Task } from './tasks.ts'

const zone = { check: false, timeZone: 'Asia/Taipei' }

/** 照著教學做時用的資料：設備、借用紀錄、名冊、費用、值日，每一種說明都找得到東西可以試。內容都是虛構的。 */
export const office: Task['before'] = async (call, db) => {
  // 種類、金額、日期、人員與圖片都要有，說明裡的每一件事才做得到。
  await call('POST', '/import', { ...zone, name: '設備', fields: ['編號', '名稱', '類別', '狀態', '數量', '單價', '保固到期日', '下次校驗日', '照片'], kinds: ['text', 'text', 'select', 'select', 'number', 'number', 'date', 'date', 'text'], rows: [
    ['E-001', '投影機', '會議室', '使用中', '2', '18500', '2027-01-10', '2027-01-05', 'https://photos.tabloom.example/1'], ['E-002', '投影機（四樓）', '會議室', '維修中', '1', '21000', '2026-12-20', '2026-12-30', 'https://photos.tabloom.example/2'],
    ['E-003', '相機', '攝影', '使用中', '1', '32000', '2027-06-30', '2027-02-15', 'https://photos.tabloom.example/3'], ['E-004', '碎紙機', '文書', '使用中', '3', '4800', '2026-11-30', '', ''],
    ['E-005', '標籤機', '文書', '報廢', '1', '2600', '2025-08-01', '', 'https://photos.tabloom.example/5'], ['E-006', '電子天平', '實驗', '使用中', '2', '45000', '2027-03-15', '2027-01-20', ''],
    ['E-007', '溫度計', '實驗', '使用中', '6', '900', '2027-01-25', '2026-12-31', ''], ['E-008', '延長線', '文書', '使用中', '12', '350', '', '', ''],
  ] })
  await call('POST', '/import', { ...zone, name: '名冊', fields: ['工號', '姓名', 'email', '部門', '分機', '手機', '生日'], kinds: ['text', 'text', 'text', 'select', 'text', 'text', 'date'], rows: [
    ['0061', '王小明', 'me@example.com', '總務部', '301', '0912-000-061', '1985-01-12'], ['0072', '陳怡君', 'reader@example.com', '採購部', '205', '0912-000-072', '1990-12-30'],
    ['0080', '林志豪', 'lin@example.com', '採購部', '206', '0912-000-080', '1988-07-01'], ['0093', '陳大文', 'chen@example.com', '資訊部', '410', '0912-000-093', '1992-01-25'],
    ['0101', '張美玲', 'mei@example.com', '總務部', '302', '', '1979-10-10'], ['0115', '李建國', 'li@example.com', '資訊部', '411', '0912-000-115', '1983-03-03'],
  ] })
  await call('POST', '/import', { ...zone, name: '借用紀錄', fields: ['用途', '設備', '借用人', '借出日期', '預計歸還日', '已歸還'], kinds: ['text', 'text', 'text', 'date', 'date', 'checkbox'], rows: [
    ['部門會議', '投影機', '陳怡君', '2026-12-21', '2026-12-24', '是'], ['產品拍照', '相機', '林志豪', '2026-12-22', '2026-12-29', ''],
    ['教育訓練', '投影機', '陳大文', '2026-12-26', '2026-12-31', ''], ['年底盤點', '標籤機', '張美玲', '2026-12-28', '2027-01-08', ''],
    ['面試', '投影機', '陳怡君', '2027-01-04', '2027-01-06', ''], ['活動紀錄', '相機', '張美玲', '2027-01-05', '2027-01-07', ''],
  ] })
  await call('POST', '/import', { ...zone, name: '費用', fields: ['項目', '部門', '日期', '金額'], kinds: ['text', 'select', 'date', 'number'], rows: [
    ['影印紙', '總務部', '2026-11-03', '2400'], ['快遞', '採購部', '2026-11-12', '680'], ['網路線', '資訊部', '2026-11-20', '1500'], ['碳粉', '總務部', '2026-12-02', '5200'],
    ['快遞', '採購部', '2026-12-09', '480'], ['隨身碟', '資訊部', '2026-12-15', '3600'], ['茶水', '總務部', '2026-12-18', '1250'], ['聖誕佈置', '總務部', '2026-12-21', '2100'],
  ] })
  await call('POST', '/import', { ...zone, name: '值日表', fields: ['日期', '值日生'], kinds: ['date', 'text'], rows: [['2026-12-21', '王小明'], ['2026-12-22', '陳怡君'], ['2026-12-23', '林志豪'], ['2026-12-24', '王小明'], ['2026-12-25', '陳怡君'], ['2026-12-28', '林志豪']] })
  await call('PUT', '/tables/名冊/ask', { field: 'email', message: '年底更新，請看一下分機和手機對不對。' })
  const form = await call('POST', '/tables/借用紀錄/views', { name: '我要借設備', kind: 'form', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '借用前請先填這張。', fields: ['用途', '借用人', '借出日期', '預計歸還日'], required: ['用途', '借用人'] } } })
  await call('PUT', `/views/${form.id}/anyone`, { anyone: true })
  const { rows: [d] } = await db.query<{ id: string }>('select id::text from tabloom.databases')
  links.form = `https://data.tabloom.example/#${d!.id}//${form.id}`
  links.ask = `https://data.tabloom.example/#${d!.id}/${encodeURIComponent('名冊')}`
}
/** 同事傳來的連結，開始之後才知道。 */
const links = { form: '', ask: '' }

/** 再加上照片欄位、要先同意的修改、留言與申請，後來加的說明才有東西可以試。 */
export const more: Task['before'] = async (call, db, colleague) => {
  await office(call, db, colleague)
  await call('POST', '/tables/設備/fields', { name: '現況照片', kind: 'image' })
  await call('PUT', '/tables/設備/gate', { fields: ['單價'], add: false, del: false, only: null, people: [] })
  const chen = await colleague!('chen@example.com'), { rows } = await db.query<{ id: string }>(`select id::text from public."設備" where "編號" = 'E-003'`)
  await chen('POST', '/tables/設備/changes', { update: [{ id: rows[0]!.id, values: { 單價: '30500' } }] })
  const { rows: people } = await db.query<{ id: string }>(`select id::text from tabloom.users where email = 'me@example.com'`)
  await chen('POST', `/tables/設備/rows/${rows[0]!.id}/comments`, { text: '@me@example.com 相機的鏡頭有刮痕，要送修嗎？', to: [{ user: people[0]!.id, mention: true, fields: [] }] })
  await db.query(`with u as (insert into tabloom.users (email, active, password_hash) values ('lin@example.com', true, 'x') returning id)
    insert into tabloom.requests (database_id, user_id, access, note) select d.id, u.id, 'view', '想查設備在哪裡' from u, tabloom.databases d`)
}

const look: Pick<Task, 'before' | 'limit' | 'check'> = { before: office, limit: 0, check: async () => null }
const follow = '打開畫面上的使用說明，照著每一則真的做一次，記下哪裡對不上、看不懂或做不到。'

/** 盤查使用說明：不看成績，看試用者照著做時在哪裡卡住。 */
export const GUIDES: Task[] = [
  { ...look, id: '教學：維護者', goal: `你管理部門的設備、名冊與費用。${follow}`, clipboard: '編號\t名稱\t類別\t數量\nE-003\t相機\t攝影\t2\nE-021\t白板\t會議室\t4\nE-022\t計算機\t文書\t10' },
  { ...look, id: '教學：第一次進來', first: true, goal: `你是第一次使用的管理者。先看開始的畫面，再${follow}`, clipboard: '品名\t保管人\t存放地點\t到期日\n滅火器\t王小明\t一樓\t2027/1/15\n急救箱\t陳怡君\t二樓\t2027/1/3\n除濕機\t林志豪\t三樓\t' },
  { ...look, id: '教學：維護者，手機', phone: true, goal: `你管理部門的設備、名冊與費用，手邊只有手機。${follow}`, clipboard: 'E-001\nE-003\nE-099' },
  { ...look, id: '教學：協助維護', as: 'edit', goal: `同事請你幫忙維護這些資料。${follow}`, clipboard: 'E-001\nE-003\nE-007\nE-099' },
  { ...look, id: '教學：協助維護，手機', as: 'edit', phone: true, goal: `同事請你幫忙維護這些資料，手邊只有手機。${follow}`, clipboard: 'E-001\nE-003\nE-099' },
  { ...look, id: '教學：查資料', as: 'view', goal: `你偶爾來查設備和分機。${follow}` },
  { ...look, id: '教學：查資料，手機', as: 'view', phone: true, goal: `你偶爾用手機來查設備和分機。${follow}` },
  { ...look, id: '教學：提供資料', as: 'edit', get goal() { return `你是陳怡君。平常不用這個系統，今天收到兩個連結。(1) 總務說要借投影機先填這張：${links.form} （用 open 打開）。12/30 借、1/2 還，教育訓練用。(2) 群組裡說請確認自己的資料：${links.ask} 。你的分機其實已經換成 208，其他都對。做完之後，再看看你剛剛填的在哪裡看得到、填錯了怎麼改。` } },
  { ...look, id: '教學：提供資料，手機', as: 'view', phone: true, get goal() { return `你是陳怡君，手邊只有手機，只能看資料。今天收到兩個連結。(1) 總務說要借投影機先填這張：${links.form} （用 open 打開）。12/30 借、1/2 還，教育訓練用。(2) 群組裡說請確認自己的資料：${links.ask} 。你的分機其實已經換成 208，其他都對。(3) 你還發現「設備」裡相機的數量其實是 2 台，想告訴維護的人。` } },
  { ...look, before: more, files: { '相機.png': photo(3), '投影機.png': photo(5) }, id: '教學：新功能，維護者', goal: `你管理部門的設備、名冊與費用，也是這個工具的系統管理員。${follow}` },
  { ...look, before: more, files: { '相機.png': photo(3) }, id: '教學：新功能，協助維護', as: 'edit', goal: `同事請你幫忙維護這些資料。${follow}` },
  { ...look, before: more, files: { '相機.png': photo(3) }, id: '教學：新功能，維護者，手機', phone: true, goal: `你管理部門的設備、名冊與費用，手邊只有手機。${follow}` },
  { ...look, before: more, id: '教學：新功能，查資料，手機', as: 'view', phone: true, goal: `你偶爾用手機來查設備和分機。${follow}` },
]
