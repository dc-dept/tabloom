// 兩個欄位名稱說的是不是同一件事。「進價(元)」是「進貨價」，「單價」不是「金額」，「預計到貨日」不是「實際到貨日」。

/** 同一件事的不同說法，寫成同一個字。長的先比，所以「不良品」不會讀成「良品」。 */
const WORDS: [string, string][] = Object.entries({
  生日: '生日 出生日期 出生年月日 出生日 birthday dateofbirth birthdate dob',
  分機: '分機 分機號碼 內線 ext extension',
  滿意: '滿意度 滿意 satisfaction', 批: '批 lot batch', 抽驗: '抽驗 抽樣', 領: '領用 領取 領', 月: '每月 月 monthly', 月份: '月份', 坪數: '坪數 面積', 名額: '名額 人數上限 名額上限', 累計: '累計', 剩餘: '剩餘 剩下', 總人數: '總人數', 大人: '大人 成人', 小孩: '小孩 兒童', 校正: '校正 校驗', 上次: '上次 最近一次 前次', 下次: '下次 預定下次 預計下次', 生產: '生產 production', '生產 數': '產量 生產數量 生產數', 工單: '工單 w/o wo workorder', 就診: '就診 看診', 個案: '個案 案主', 訪員: '訪員 訪視人員 訪視員', 經手: '經手 經辦', 名次: '名次 排名 排行', 病患: '病患 病人 患者 patient', 志工: '志工 義工', 戶別: '戶別 戶號 門牌戶別', 序號: '序號 機身序號 serialno serialnumber', '追蹤 編號': '物流編號 追蹤編號 追蹤號碼 物流追蹤號碼 物流單號 貨運單號 trackingno trackingnumber', '訂 編號 ': 'pono ponumber orderno', '實際 收 數': '實收數量 實際收到數量', '月 管理費': '管理費 每月管理費 月管理費', '存放 地點': '架位 儲格 倉位 儲位 存放位置', 紀錄: '紀錄 記錄',
  '訂 編號': '採購單號 採購單編號 訂單號碼 訂單編號 訂單號', '會員 編號': '會編 會員編號', 會員: '會員 member', 戶籍: '戶籍 戶籍地', '戶籍 地址': '戶籍地址', '入住 日': '入住日 入住日期 checkin checkindate', '退房 日': '退房日 退房日期 checkout checkoutdate', '上班 日': '上班時間 簽到時間 簽到', '下班 日': '下班時間 簽退時間 簽退',
  老師: '授課老師 授課教師 講師 老師 教師 teacher', 成績: '得分 成績 分數 考 score', 平時: '平時', 期中: '期中', 期末: '期末', 型號: '型號 機型 車型 車款 model', 進入: '進入 進廠 入廠 進場', 離開: '離開 出廠 離廠 離場', '工 時': '工時 時數', 餘額: '餘額 結餘 balance', 駕駛: '駕駛 司機 driver', 返回: '返回 回程', 出發: '出發 去程', 公升: '公升數 油量', 進度: '進度 完成百分比 完成率 完成度', 保管: '保管', 捐物: '捐贈物品 物資名稱 物資', 主要: '主要',
  '車牌 編號': '車號 車牌 車牌號碼 車牌號 plate plateno', 運: '運', 物流: '物流', 最大: '最大 最高', 里程: '里程 里程數', 開立: '開立', 未付: '未付 未繳 欠', 人數: '招生人數 使用人數 人數 幾位 幾人 人次', 性質: '性質',
  統編: '統編 統一編號 taxid',
  身分證: '身分證字號 身分證 身份證字號 身份證號 身分證號',
  email: 'email 電子郵件 電子信箱 信箱 郵件 電郵 mail',
  傳真: '傳真 傳真號碼 fax',
  備註: '備註 註記 備考 附註 note notes remark remarks memo',
  '電話 手機': '手機 行動電話 手機號碼 mobile cell mobilephone', '公司 電話': '市話 室內電話 officephone',
  電話: '電話 電話號碼 tel phone phonenumber',
  地址: '地址 住址 address',
  '到期 日': '到期日期 到期日 到期 截止日期 截止日 截止時間 截止 期限 有效日期 有效期限 有效期 有效至 效期 保存期限 duedate deadline expirydate expiry validuntil',
  '開始 日': '開始日期 開始時間 開始日 起始日期 起始日 起始時間 起日 開始 起始 startdate starttime start from',
  '到期 日 ': '結束日期 結束時間 結束日 迄止日 迄日 訖日 終止日 結束 迄 終止 enddate endtime end',
  '開始 約 日': '起租日 起租日期 租約開始日 租期開始',
  '到期 約 日': '租約結束日 租約到期日 合約到期日 租約到期 合約期限',
  '數 天': '天數 日數',
  日: '日期 時間 日 時刻 date time at',
  訂: '訂購 訂單 下單 訂貨 訂製 order ordered',
  買: '取得 購買 購入 購置 採購 買進 purchase purchased',
  進: '進貨 進料 cost', '進 金': '進價 進貨價 進貨價格 成本 成本價',
  送: 'receiver shipto 到貨 送達 抵達 配送 送貨 收貨 收件 交貨 送件 delivery', '預計 送 日': '交期 預計交期 預定交期 希望交期 交貨期',
  出: '寄件 出貨 寄出 寄送 發貨 shipping shipped ship',
  入庫: '入庫', 預計: '預計 預定 計畫 計劃 預估 估計 估價 應 planned expected estimated', 實際: '實際 實 actual', '實際 收': '實收 已收 實繳 已繳', '預計 收': '應收 應繳',
  還: '還書 歸還 還', 借: '借閱 借書 借用 借出 借', '還 日 實際': '歸還日 歸還日期', 拜訪: '拜訪 訪視 關懷', 長者: '長者 長輩 受訪長輩',
  人: '人員 人 者 姓名 名字 本人 員', 聯絡: '聯絡 連絡 contact', '聯絡 人': '聯絡人 聯絡窗口 窗口 連絡人 contactperson contact',
  緊急: '緊急',
  編號: '編號 代號 號碼 單號 單編號 單號碼 流水號 號 碼 id no number code',
  '員工 編號': '工號 員工編號 員編 employeeid', '學生 編號': '學號 studentid', '料 編號': '料號 partno partnumber', '貨 編號': '品號 貨號 商品編號 產品編號 sku', '案 編號': '案號 案件編號 caseno', '設備 編號': '財編 財產編號 資產編號 設備編號 assetno assettag', '模 編號': '模號 模具編號', '房 編號': '房號 room roomno',
  員工: '員工 同仁 職員 employee staff', 學生: '學生 學員 孩子 小朋友 student', 家長: '家長 監護人 parent', 案: '案件 案', 設備: '儀器 量具 設備 機台 機器 儀器 資產 財產 器材 equipment asset', 模: '模具', 料: '料件 物料 part', 房: '房間',
  名: '名稱 名 name', 貨: '物品名稱 物品 商品 產品 貨品 品項 品名 餐點 品 貨 item itemname product productname',
  供應商: '廠商 供應商 vendor supplier', 客戶: '客人 客戶 顧客 customer client', 公司: '公司 單位 對方 company 單位名稱 服務單位 對方單位 對方公司',
  部門: '部門 處室 組別 department dept',
  '每單位 金': '單價 unitprice', '小計 金': '小計 subtotal', '總 金': '總額 總計 合計 總價 總金額 total totalamount', 總: '總',
  '售 金': '售價 定價 賣價 零售價 sellingprice', 金: '金額 價格 價 費用 費 款項 款 錢 額 amount price fee',
  '含稅': '含稅', '未稅': '未稅 稅前', '稅 金': '稅額 營業稅 稅金 tax',
  數: '數量 件數 數 量 qty quantity count', 庫存: '剩餘數量 儲存 儲存量 現存量 庫存 現有庫存 在庫 存量 現有數量 stock inventory', '庫存 ': '庫存數量 庫存量 現有庫存量 stockqty stockquantity onhand', 安全: '安全 最低',
  良: '良品 合格品 合格', 不良: '不良品 不良 不合格 ng', 送驗: '送驗 送檢 檢驗',
  到職: '到職 入職 報到 hire', 離職: '離職', 入會: '加入 入會 join joined', 職稱: '職稱 職務名稱 職務 title jobtitle position',
  完成: '完工 完成 修復 竣工 結案 closed completed finished', 報修: '通報 申報 報修 叫修 送修', 受理: '受理 進線',
  問題: '故障 問題 異常 issue', 說明: '摘要 說明 描述 內容 狀況 情形 留言 敘述 description detail details', 原因: '目的 原因 事由 理由 reason',
  師傅: '師傅 技師 維修人員 維修人', 飼主: '飼主 主人', 寵物: '寵物 毛孩 pet', 租客: '租客 房客 承租人 租戶 tenant', 屋主: '區分所有權人 屋主 房東 區權人 所有權人 landlord', 住戶: '現住人 現住戶 住戶',
  押金: '押金 保證金 deposit', 租金: '租金 rent', 約: '租約 合約 契約 contract lease', 簽約: '簽約 簽署 簽訂 signed',
  付: '付款 繳費 繳款 支付 付 繳 paid payment', 捐款: '捐款 捐助 捐贈 donation', '捐款 人': '芳名 捐贈者 捐贈單位 捐款者 捐贈人 donor', 收據: '收據 receipt', 課: '課程 課', 上課: '上課 開課',
  存放: '存放 放置 擺放 放', 地點: '位置 地點 場地 location place', 薪資: '薪資 待遇 薪水 salary', 期望: '期望 希望 預期', 發: '核發 實發 發放', 投遞: '投遞 應徵 applied applicationdate',
  規格: '規格 spec specification', 國語: '國語 國文 chinese', 英語: '英語 英文 english', 數學: '數學 math', 過敏: '藥物及食物過敏 過敏史 藥物過敏 過敏 allergy allergies', 追蹤: '追蹤 tracking',
  '時 金': '時租 每小時費用 每小時', 目前: '目前 現在 現有 最新 current', 性別: '性別 gender sex', 狀態: '狀態 進度 status', 類別: '類別 分類 種類 類型 category type',
  單據: '單據',
}).flatMap(([to, from]) => from.split(' ').map((w): [string, string] => [w, to.trim()])).sort((a, b) => b[0].length - a[0].length)

const ATOMS = new Set(WORDS.flatMap(([, to]) => to.split(' ')))

/** 少寫了也是同一件事。 */
const LOOSE = new Set(['名', '聯絡', '實際', '總', '目前', '手機', '人', '物流', '開立', '可', '需', '主要'])
/** 多了這個字，就是另一件事。 */
/** 表格裡每一筆就是這個人。 */
const SELF = new Set(['學生', '員工', '會員', '客戶', '病患', '個案', '志工', '住戶', '租客'])
const APART = new Set(['提醒', '每單位', '小計', '含稅', '未稅', '稅', '預計', '安全', '不良', '良', '緊急', '進', '售', '庫存', '到期', '開始', '結束', '時', '數', '編號', '日', '金', '運', '累計', '剩餘', '總人數', '大人', '小孩', '上次', '下次', '最大', '未付', '人數', '公司', '說明', '原因', '電話', '還', '課', '家長'])

const EVENT = new Set(['訂', '買', '進', '送', '出', '入庫', '還', '借', '付', '收', '送驗', '抽驗', '到職', '離職', '完成', '報修', '受理', '簽約', '投遞', '領', '催'])

const known = new Map<string, Set<string>>()
/** 「採購單號」是「買」和「編號」。 */
export function meaning(name: string): Set<string> {
  let found = known.get(name)
  if (found) return found
  let s = name.normalize('NFKC').toLowerCase().replaceAll('臺', '台').replaceAll('連絡', '聯絡').replaceAll('帳', '賬')
  // 括號裡大多是單位，寫著含稅、實際、月的才有意思。
  s = s.replace(/[(\[【（]([^)\]】）]*)[)\]】）]/g, (_, inner: string) => (/稅|實|預|月|日/.test(inner) && inner.length < 5 ? inner : ''))
  s = s.replace(/[\s*＊_\-./／:：#]+/g, '').replace(/^(是否已?|有無|有沒有|已)(?=.{2})(?!收)/, '').replace(/(公斤|公里|公分|kg|km|cm|ntd|twd|元)$/, '')
  found = new Set()
  let rest = ''
  const leave = () => { if (rest) found!.add(rest); rest = '' }
  while (s) {
    const hit = WORDS.find(([w]) => s.startsWith(w) && (!/^[a-z]/.test(w) || !/[a-z]$/.test(rest) && (w.length > 3 || !/^[a-z]/.test(s.slice(w.length)) || WORDS.some(([x]) => s.slice(w.length) === x || x.length > 2 && s.slice(w.length).startsWith(x)))))
    if (hit) { leave(); hit[1].split(' ').forEach((a) => found!.add(a)); s = s.slice(hit[0].length) } else { rest += s[0]; s = s.slice(1) }
  }
  leave()
  if (found.has('庫存')) found.delete('數')
  if (known.size >= 20_000) known.clear()
  known.set(name, found)
  return found
}

/** 0 是不同的事，2.5 是同一件事，1.5 到 2 是少說了一點、但不會弄錯。context 是表格的名稱。 */
export function sameMeaning(head: string, field: string, context: string, label = false): number {
  const h = new Set(meaning(head)), f = new Set(meaning(field))
  // 認不得的字，一邊包含另一邊時拆開：「會議主題」和「主題」。
  for (const [x, y] of [[h, f], [f, h]] as const) for (const a of [...x]) for (const b of [...y]) if (a !== b && !y.has(a) && !ATOMS.has(b) && !ATOMS.has(a) && a.includes(b)) { x.delete(a); x.add(b); a.split(b).filter(Boolean).forEach((r) => x.add(r)) }
  // 公司的電話不是手機。
  if ((h.has('手機') && f.has('公司') || f.has('手機') && h.has('公司')) && h.has('電話') && f.has('電話')) return 0
  // 「公司」在廠商的表裡就是廠商。
  for (const [x, y] of [[h, f], [f, h]] as const) for (const a of ['供應商', '客戶']) if (x.has('公司') && y.has(a) && !y.has('公司')) { x.delete('公司'); x.add(a) }
  const shared = [...h].filter((a) => f.has(a))
  if (!shared.length) return 0
  const eventOf = (s: Set<string>) => [...s].filter((a) => EVENT.has(a))
  // 兩邊各說一個不同的動作：進貨日期、檢驗日期。
  const eh0 = eventOf(h), ef0 = eventOf(f)
  if (eh0.length && ef0.length && !eh0.some((a) => f.has(a))) return 0
  const extraHead = [...h].filter((a) => !f.has(a)), extraField = [...f].filter((a) => !h.has(a))
  if (!extraHead.length && !extraField.length) return 2.5
  const about = meaning(context)
  const strict = (a: string) => !LOOSE.has(a) && !about.has(a) && !(a.length > 1 && context.includes(a))
  const eh = extraHead.filter(strict), ef = extraField.filter(strict)
  // 「資產名稱」就是設備清單的「名稱」。
  if (shared.every((a) => a === '名') && [...extraHead, ...extraField].every((a) => about.has(a) || a.length > 1 && context.includes(a))) return 1.6
  // 「姓名」就是病患名單的「病患姓名」；「緊急聯絡人」不是。
  if (shared.every((a) => LOOSE.has(a))) return h.has('人') && f.has('人') && (h.size === 1 || f.size === 1) && ((h.size === 1 || f.size === 1 && extraHead.every((a) => SELF.has(a))) && label && !f.has('緊急') && !f.has('聯絡') || [...eh, ...ef].every((a) => about.has(a) || context.includes(a))) ? 1.6 : 0
  if (!eh.length && !ef.length) return 2.2
  // 表格名稱裡有的字，只在另一邊沒有別的意思時才能省略：「訂單」裡的「訂購日期」不是「送達日期」。
  if (ef.length && extraHead.some((a) => !LOOSE.has(a)) || eh.length && extraField.some((a) => !LOOSE.has(a)) || [...eh, ...ef].some((a) => APART.has(a))) return 0
  // 「數量」放進「訂購數量」；「承諾贊助金額」放進「承諾金額」。
  if (!eh.length) return 1.7
  return shared.filter((a) => !LOOSE.has(a)).length > 1 && eh.every((a) => a.length > 1) ? 1.6 : 0
}

const PART = new Set(['編號', '金', '數', '人數', '日', '名'])
/** 「實到」少寫了「人數」：是同一件事時，傳回那件事。 */
export function shortFor(head: string, field: string): string[] | null {
  const h = meaning(head), f = meaning(field)
  const extra = [...[...h].filter((a) => !f.has(a)), ...[...f].filter((a) => !h.has(a))]
  const core = [...h].filter((a) => f.has(a) && !PART.has(a))
  return core.some((a) => !LOOSE.has(a)) && extra.length > 0 && extra.every((a) => PART.has(a)) && (core.length === h.size || core.length === f.size) ? core : null
}
