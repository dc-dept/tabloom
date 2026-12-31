import { ANNUALS, canArrange, canKeep, canBeAsked, canBeUnique, canGroup, isBorrowed, type Field, type FieldKind, type Filter, type Formula, type NewRule, type Rollup, type Table, type ViewKind } from '../../../shared/types.ts'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { amountOf, leftOver, ROOM_NAME, seatsIn, type Amount } from '../row/amount.ts'
import { LOT_NAME } from '../row/lots.ts'
import { ageOf, companions, deeperIn, ENDS, owing, OWE_NAME, gapOf, nextOf, yearsOf, runningOf, isMoney, lowOf, moneyIn, PICTURES, spentFirst, STARTS, WHO } from '../ui/names.ts'

/** 按下去會做的事，由表格的畫面執行。 */
export type GainAction =
  | { type: 'remind'; date?: string } | { type: 'mark'; field: string } | { type: 'layout'; kind: ViewKind; by?: string } | { type: 'group'; field: string; /** 還要看金額，所以真的分組。 */ sum?: boolean; /** 一定要加總的那一欄。 */ total?: string; /** 直接列出這個月每一類的合計，不用先做報告。 */ month?: { by: string; total: string } }
  | { type: 'rules'; field?: Field; kind?: NewRule['kind'] } | { type: 'newForm' } | { type: 'room'; name: string } | { type: 'lots'; name: string } | { type: 'cross'; /** 每一組裡面再分，各有幾筆。 */ field: string; sub?: string; title?: string } | { type: 'look'; /** 只看符合的，照 by 由早到晚排。 */ filters: Filter[]; by: string } | { type: 'gap'; formula: Formula; name?: string } | { type: 'lowest'; by: string; price: string } | { type: 'check' } | { type: 'askPeople' } | { type: 'invite' } | { type: 'part'; field: Field } | { type: 'amount'; amount: Amount } | { type: 'people'; /** 另外帶幾個人的那一欄。 */ field: string } | { type: 'latest'; /** 加在哪張表，看哪張表裡最晚的那一天；only 是只算哪一種。 */ to: string; from: string; link: string; date: string; only: { field: string; value: string } } | { type: 'sum'; /** 加在哪張表，把哪張表的加起來；through 是要先替那張表加上的合計。 */ to: string; from: string; link: string; through?: { name: string; rollup: Rollup } }

/** 維護這份資料之後能得到的一件事。 */
export interface Gain {
  text: string
  /** 為什麼值得，滑過去時看得到。 */
  why: string
  /** 因為有這個欄位才做得到；和欄位無關時沒有。 */
  field?: string
  action: GainAction
}

/** 填了這種內容能換到什麼，選欄位類型時顯示。 */
export const KIND_GIVES: Partial<Record<FieldKind | 'formula' | 'lookup' | 'rollup', string>> = {
  text: '打幾個字就能找到這一筆。',
  longtext: '說明寫在這裡，搜尋時也找得到。',
  number: '自動加總與平均，也能拿來計算其他欄位。',
  date: '快到期時自動提醒，也能排成日曆。',
  datetime: '排成日曆，還能擋下同一時段重複預約。',
  checkbox: '打勾做記號，之後可以只看打勾的或沒打勾的。',
  select: '變成可以拖曳的看板，並看到每一類有幾筆。',
  multi: '一筆可以屬於好幾類，都能篩選出來。',
  person: '每個人只看到自己負責的，快到期時提醒本人。',
  image: '照片直接看得到，按一下放大，也能排成圖庫。',
  file: '規格書、合約跟著這一筆走，點檔名就能下載。',
  link: '不必重複輸入對方的內容，還能統計每一筆被用了幾次。',
  links: '兩邊都看得到彼此，還能統計有幾個。',
}

/** 常被別人拿來查的表，最常被問「這是最新的嗎」。 */
const LOOKED_UP = /規格|對照|名冊|通訊錄|分機|窗口|價目|價格|清冊|一覽|問答|問題|FAQ/i
const DUE = /截止|到期|期限|下次|預計|歸還|應[還繳交]/
const pick = (fields: Field[], name: RegExp) => fields.find((f) => name.test(f.name)) ?? fields[0]

/** 別人來說、自己代打的那一類表，最省事的是讓他們自己填。 */
const ASKED = /報修|申請|報名|回報|通報|意見|問卷|許願|請購|叫修/
/** 一人有好幾張證照這種表：每個人的某一種到哪一天，最常被問，也最難在 Excel 做。 */
function latestOf(from: Table, to: Table): Extract<GainAction, { type: 'latest' }>[] {
  const link = from.fields.find((f) => f.kind === 'link' && !f.lookup && f.linkTable === to.name)
  const date = from.fields.find((f) => f.kind === 'date' && !isBorrowed(f) && /截止|到期|期限|有效/.test(f.name))
  const which = from.fields.find((f) => f.kind === 'select' && !isBorrowed(f) && /證照|證書|種類|類別|課程|項目|名稱/.test(f.name) && f.options!.length > 0)
  if (!link || !date || !which || !to.can.alter || to === from) return []
  return which.options!.filter((o) => !to.fields.some((f) => f.rollup?.table === from.name && f.rollup.only?.field === which.name && f.rollup.only.value === o)).slice(0, 2)
    .map((value) => ({ type: 'latest', to: to.name, from: from.name, link: link.name, date: date.name, only: { field: which.name, value } }))
}

/** 這張表已經有的內容還能換到什麼；用過的不再列出來，最有感的排前面。 */
export function gainsOf(table: Table, owner: boolean, tables: Table[] = []): Gain[] {
  if (!canArrange(table)) return []
  const { fields, views, can } = table
  const has = (kind: ViewKind) => views.some((v) => v.kind === kind)
  // 生日、到職日這類已經過去的日期，提醒快到期沒有意義。
  // 「應還日期」和「歸還日期」都有時，後面那個是已經還了的那一天。
  const dues = fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f) && DUE.test(f.name) && !/實際|已/.test(f.name)), due = dues.find((f) => /應|預計/.test(f.name)) ?? dues[0]
  // 統計其他表格得到的日期（例如最近一次借出）不能改，也和這一筆自己的日期無關。
  const day = due ?? fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f) && !/生日|到職|建立|購買/.test(f.name))
  const status = fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name))
  const dates = fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f)), money = spentFirst(fields).find((f) => isMoney(f) && !f.primaryKey && !f.formula?.running)
  const start = dates.find((f) => STARTS.test(f.name)), who = fields.find((f) => ['person', 'select', 'link'].includes(f.kind) && WHO.test(f.name))
  const last = start && dates.find((f) => f !== start && ENDS.test(f.name) && !/保固|保養|校驗|合約|證/.test(f.name.replace(start.name, ''))), spans = !!last
  const picture = fields.find((f) => f.kind === 'image') ?? fields.find((f) => (f.kind === 'text' || f.kind === 'longtext') && PICTURES.test(f.name))
  const sort = pick(fields.filter((f) => !/（原本填的）\d*$/.test(f.name)).filter((f) => f.kind === 'select' || (f.kind === 'text' && /類別|部門|分類|單位|地點/.test(f.name))), /類別|部門|分類/)
  // 比價表：同一種東西問了好幾家。
  const price = fields.find((f) => f.kind === 'number' && /單價|報價|價格|售價/.test(f.name)), item = fields.find((f) => (f.kind === 'select' || f.kind === 'text' || f.kind === 'link') && /品項|品名|項目|物品|產品|商品|料號/.test(f.name))
  // 幣別不同的單價不能直接比誰便宜。
  const compared = price && item && !fields.some((f) => /幣別|幣種|currency/i.test(f.name)) && fields.some((f) => f !== item && /廠商|供應商|店家|賣家/.test(f.name)) && can.update && table.primaryKey ? { price, item } : undefined
  // 剛算好金額，接著多半是問每個單位一共多少。
  const owed = fields.find((f) => f.formula && f.kind === 'number' && /金額|小計|費用|總[價額]/.test(f.name))
  const graded = fields.find((f) => f.formula?.bands)
  const lead = fields.find((f) => (f.kind === 'person' || f.kind === 'select') && /負責|承辦|擔當|經辦|處理人|業務員/.test(f.name))
  const code = fields.find((f) => can.alter && table.primaryKey && canBeUnique(f) && !f.primaryKey && (CODE_NAME.test(f.name) || /^e-?mail$|信箱/i.test(f.name)) && !/電話|手機|分機/.test(f.name)
    && !table.rules.some((r) => r.kind === 'unique' && r.fields.includes(f.name)))
  const low = lowOf(fields)
  const amount = amountOf(table, tables), rest = leftOver(table)
  // 別張表的明細已經連過來，卻還沒有把金額加起來。
  const paid = !can.alter ? undefined : tables.flatMap((t) => { const money = moneyIn(t); return !money || t === table ? [] : t.fields.flatMap((f) => (f.kind === 'link' && !f.lookup && f.linkTable === table.name && !fields.some((x) => x.rollup?.table === t.name && x.rollup.link === f.name) ? [{ from: t.name, link: f.name, money: money.name }] : [])) })[0]
  // 連過來的那張表自己沒有金額，再下一層才有：兩層一起加。
  const below = !can.alter || paid || !table.primaryKey ? undefined : tables.flatMap((t) => (t === table ? [] : t.fields.filter((f) => f.kind === 'link' && !f.lookup && f.linkTable === table.name && !fields.some((x) => x.rollup?.table === t.name && x.rollup.link === f.name && x.rollup.total)).flatMap((f) =>
    deeperIn(t, tables).filter((d) => /金額|總額|小計|費用/.test(d.of)).map((through) => ({ from: t.name, link: f.name, through })))))[0]
  const each = moneyIn(table)
  const owes = !each ? undefined : fields.flatMap((f) => { const to = f.kind === 'link' && !f.lookup ? tables.find((t) => t.name === f.linkTable) : undefined; return to?.can.alter && !to.fields.some((x) => x.rollup?.table === table.name && x.rollup.link === f.name) ? [{ to: to.name, link: f.name, money: each.name }] : [] })[0]
  const latest = [...tables.flatMap((t) => latestOf(t, table)), ...fields.flatMap((f) => { const to = f.kind === 'link' && !f.lookup ? tables.find((t) => t.name === f.linkTable) : undefined; return to ? latestOf(table, to) : [] })].slice(0, 2)
  const others = can.alter ? companions(fields) : undefined
  /** 有收入也有支出的，最常問這個月哪一類花最多。 */
  const spent = runningOf(fields) && money
  const run = can.alter && table.primaryKey && !fields.some((f) => f.formula?.running) ? runningOf(fields) : undefined
  const gap = can.alter && !fields.some((f) => f.formula?.steps.some((s) => s.op === '-')) ? gapOf(fields) : undefined
  // 有結案日期這種做完才填的，最想知道還沒做完的拖了多久。
  const age = can.alter && !fields.some((f) => f.formula?.steps.some((s) => s.op === 'to')) ? ageOf(fields) : undefined, ended = age?.steps[0]!.field
  // 週期記了、下次是哪天卻要自己數月份的。
  const coming = can.alter && !fields.some((f) => /下次|到期/.test(f.name)) ? nextOf(fields) : undefined
  const years = can.alter && !fields.some((f) => /年資|年齡/.test(f.name)) ? yearsOf(fields) : undefined
  // 名額在這張表、報名在另一張表，中間要一筆一筆數。
  const seats = can.alter && table.primaryKey && !fields.some((f) => f.kind === 'number' && ROOM_NAME.test(f.name)) ? seatsIn(table) : undefined
  const room = seats && tables.find((t) => t !== table && t.fields.some((f) => (f.linkTable === table.name && !f.lookup) || (t.can.alter && f.name === table.labelField && ['text', 'select'].includes(f.kind) && !/^(名稱|姓名|標題|name)$/i.test(f.name))))
  // 只看過期會把已經還的也算進去，催錯人。
  const back = due && /應|預計/.test(due.name) ? fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && f !== due && !isBorrowed(f) && !f.formula && /歸還|實際|繳交|完成|結案|回收/.test(f.name) && !/應|預計/.test(f.name)) : undefined
  const born = fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && /生日|出生/.test(f.name))
  // 要一個一個通知的：有人、也有哪一天。
  const owed1 = fields.find((f) => f.kind === 'number' && f.formula && OWE_NAME.test(f.name)), short = can.alter && !owed1 ? owing('還要補多少', fields) : undefined
  const lots = can.alter && can.update && table.primaryKey && /尾牙|春酒|聚餐|分組|分桌|分梯|梯次|座位/.test(table.name) && !fields.some((f) => LOT_NAME.test(f.name)) ? (/尾牙|春酒|聚餐|分桌|座位/.test(table.name) ? '桌次' : /梯/.test(table.name) ? '梯次' : '組別') : undefined
  const told = can.alter && table.primaryKey && (due || born || owed1) && !fields.some((f) => f.formula?.text) && fields.some((f) => /^(姓名|員工|同事|學員|借用人|申請人|使用人|保管人|聯絡人)$/.test(f.name))
  const lot = fields.find((f) => LOT_NAME.test(f.name) && canGroup(f.kind)), taste = lot && fields.find((f) => f.kind === 'select' && /葷|素|餐|飲食|口味|尺寸|便當/.test(f.name))
  return ([
    lot && taste && { text: `每${/[桌組梯車隊班]/.exec(lot.name)![0]}的「${taste.name}」各有幾份`, why: '一組一列的小表，可以直接複製或印給餐廳。', field: taste.name, action: { type: 'cross', field: lot.name, sub: taste.name, title: `每${/[桌組梯車隊班]/.exec(lot.name)![0]}的「${taste.name}」各有幾份` } },
    lots && { text: `每幾個人排一${lots[0]}`, why: `照順序自動編好「${lots}」，同部門的也能先排在一起；有人取消，再編一次就好。`, action: { type: 'lots', name: lots } },
    short && { text: '算出每一筆還要補多少', why: '用應繳的減掉已經繳的；之後登記繳了多少，數字自己變。', field: short.steps.at(-1)!.field!, action: { type: 'room', name: '還要補多少' } },
    owed1 && told && { text: '自動寫好給還沒繳清的人', why: '每個人的名字和還差多少錢自動填進去，繳清的不會寫；複製就能傳出去。', field: owed1.name, action: { type: 'room', name: '催繳通知' } },
    owed1 && { text: '只看還沒繳清的', why: `「${owed1.name}」大於 0 的，差最多的看得到，也能直接下載這幾筆。`, field: owed1.name, action: { type: 'look', filters: [{ field: owed1.name, op: 'gt', value: '0' }], by: owed1.name } },
    owed1 && sort && { text: `每個「${sort.name}」還差多少`, why: `照「${sort.name}」把「${owed1.name}」加起來。`, field: sort.name, action: { type: 'group', field: sort.name, sum: true, total: owed1.name } },
    born && { text: '看這個月的壽星', why: `不管哪一年生的，「${born.name}」在這個月的都列出來，照幾號排好；也可以換成下個月。`, field: born.name, action: { type: 'look', filters: [{ field: born.name, op: 'during', value: ANNUALS[0]! }], by: born.name } },
    back && due && { text: `只看過期還沒${/歸還|還/.test(due.name) ? '還' : /繳/.test(due.name) ? '繳' : '完成'}的`, why: `「${due.name}」過了、「${back.name}」還空白的，過期最久的排最前面。`, field: back.name, action: { type: 'look', filters: [{ field: due.name, op: 'past' }, { field: back.name, op: 'empty' }], by: due.name } },
    told && !due && !owed1 && { text: '自動寫好給每個人的祝賀', why: '打一次文字，每一筆自動換成他的名字，複製就能傳出去。', action: { type: 'room', name: '祝賀內容' } },
    coming && { text: `算出「${coming.name}」`, why: `「${coming.formula.first}」加上「${coming.formula.steps[0]!.field}」。之後改了上次的日期，下一次自己往後排。`, field: coming.formula.first, action: { type: 'gap', ...coming } },
    years && { text: `算出每個人的${years.name}`, why: `從「${years.formula.first}」到今天滿幾年，每天自己更新。`, field: years.formula.first, action: { type: 'gap', ...years } },
    room && seats && { text: `看每一筆還剩幾個${seats.name}`, why: `用「${seats.name}」減掉「${room.name}」裡已經有幾筆；之後有人登記，數字自己變。`, field: seats.name, action: { type: 'room', name: `剩餘${seats.name}` } },
    age && ended && { text: '看每一筆已經幾天', why: `從「${age.first}」算到「${ended}」；還沒有「${ended}」的算到今天，每天自己更新。`, field: ended, action: { type: 'gap', formula: age } },
    run && { text: '每一筆算出還剩多少', why: `照「${run.running!.by}」一筆一筆往下算：加上「${run.first}」、減去「${run.steps[0]!.field}」。之後補登或改金額，後面的也會跟著重算。`, field: run.first, action: { type: 'gap', formula: run } },
    sort && spent && dates[0] && { text: `這個月每個「${sort.name}」的「${spent.name}」`, why: '直接列出來看，不會多存什麼；也能換成上個月或今年。', field: spent.name, action: { type: 'group', field: sort.name, month: { by: dates[0].name, total: spent.name } } },
    can.insert && !has('form') && ASKED.test(table.name) && { text: '做成表單請同事填', why: '變成一頁表單，傳連結給同事，你不用再代打。', action: { type: 'newForm' } },
    gap && { text: `算出差多少（${gap.real} − ${gap.booked}）`, why: '每一筆自動算好；還沒數到的先空著，不會算成少很多。', field: gap.real, action: { type: 'gap', formula: gap.formula } },
    compared && { text: `挑出每個「${compared.item.name}」最低的「${compared.price.name}」`, why: '最便宜的那幾筆會先幫你選好，不用一筆一筆比。先篩選過的話，只從篩出來的裡面挑。', field: compared.price.name, action: { type: 'lowest', by: compared.item.name, price: compared.price.name } },
    graded && { text: `看每個「${graded.name}」有幾筆`, why: '各等級幾家、幾人，一眼就看得出來。分數改了會跟著變。', field: graded.name, action: { type: 'group', field: graded.name } },
    others && { text: '算出「總人數」（含本人）', why: `「${others.name}」加上本人 1 位，改了會自己跟著變；分組時就看得到每組一共幾個人。`, field: others.name, action: { type: 'people', field: others.name } },
    ...latest.map((action) => ({ text: `${action.to === table.name ? '' : `在「${action.to}」`}看每一筆的「${action.only.value}」到哪一天`, why: `從「${action.from}」帶出最晚的「${action.date}」，沒有的是空白；之後新增也會自動更新。`, action })),
    below && { text: `看每一筆的「${below.through.rollup.table}」合計${below.through.of}`, why: `先把每一筆「${below.from}」的「${below.through.rollup.table}」加起來，再加總到這裡，之後新增也會自動更新。「${below.from}」會一起多一欄「${below.through.name}」。`, action: { type: 'sum', to: table.name, from: below.from, link: below.link, through: below.through } },
    paid && { text: `看每一筆的合計${paid.money}`, why: `把「${paid.from}」裡屬於它的「${paid.money}」加起來，之後新增也會自動更新。`, action: { type: 'sum', to: table.name, from: paid.from, link: paid.link } },
    owes && { text: `在「${owes.to}」看每一筆的合計${owes.money}`, why: `按「${owes.link}」把「${owes.money}」加起來，之後新增也會自動更新。`, field: owes.link, action: { type: 'sum', to: owes.to, from: table.name, link: owes.link } },
    rest && { text: `算出還剩多少（${rest.by} − ${rest.price}）`, why: '每一筆自動算好，新增一筆支出就跟著變少；之後可以只看快用完的。', field: rest.by, action: { type: 'amount', amount: rest } },
    amount && { text: `算出金額（${amount.by} × ${amount.price}）`, why: amount.from ? `把「${amount.from.table}」的「${amount.from.field}」帶過來一起算；以後那裡改了價格，這裡的金額會跟著變。` : '每一筆自動算好，數量或單價改了就跟著變。', field: amount.by, action: { type: 'amount', amount } },
    canKeep(table) && !table.check && LOOKED_UP.test(table.name) && { text: '讓大家看得出內容是最新的', why: '約定多久確認一次，來查的人會看到哪一天確認過，不用再問「這是最新的嗎？」', action: { type: 'check' } },
    low && !views.some((v) => v.config.remind) && { text: `低於「${low.floor[0]!.name}」時提醒我`, why: '設定一次，之後打開 tabloom 就看到哪些該補了，不用自己一個一個比。', field: low.floor[0]!.name, action: { type: 'remind' } },
    spans && /歸還/.test(last!.name) && !views.some((v) => v.config.filters?.some((f) => f.field === last!.name)) && { text: '只看還沒還的', why: `「${last!.name}」空白的，借最久的排最前面。`, field: last!.name, action: { type: 'look', filters: [{ field: last!.name, op: 'empty' }], by: start!.name } },
    spans && /歸還/.test(last!.name) && can.alter && table.primaryKey && !table.rules.some((r) => r.kind === 'overlap') && { text: '還沒還的不能再借出去', why: '登記的時候當場擋下，不用事後協調。', action: { type: 'rules', kind: 'overlap' } },
    told && due && !owed1 && { text: '自動寫好給每個人的通知', why: '打一次文字，每一筆自動換成他的名字和日期，複製就能傳出去。', action: { type: 'room', name: '通知內容' } },
    due && !views.some((v) => v.config.remind) && { text: `「${due.name}」快到時提醒我`, why: '設定一次，之後打開 tabloom 就看到有幾筆快到了，不用自己記。', field: due.name, action: { type: 'remind', date: due.name } },
    due && /截止|到期|期限|下次/.test(due.name) && !table.marks.length && { text: '過期的標成紅色', why: `「${due.name}」過了的自動變紅，還能只標還沒處理的，大家一打開就看得到。`, field: due.name, action: { type: 'mark', field: due.name } },
    money && dates.length > 0 && !has('overview') && { text: '每個月的報告不用重做', why: `「${money.name}」的加總、每個月的圖和清單放在同一頁，設定一次，之後打開就是最新的，可以直接列印。`, field: money.name, action: { type: 'layout', kind: 'overview' } },
    spans && !has('timeline') && { text: who ? `看「${who.name}」的時間有沒有撞在一起` : '看每件事從哪天到哪天', why: '從開始到結束畫成橫條，重疊的會標出來，拖曳就能改日期。', field: start.name, action: { type: 'layout', kind: 'timeline', by: start.name } },
    picture && !has('gallery') && { text: '做成圖庫，看照片找', why: '每一筆變成一張有照片的卡片，叫不出名字也找得到。', field: picture.name, action: { type: 'layout', kind: 'gallery', by: picture.name } },
    spans && !/歸還/.test(last!.name) && can.alter && table.primaryKey && !table.rules.some((r) => r.kind === 'overlap') && { text: '同一段時間不能重複登記', why: '登記的時候當場擋下，不用事後協調。', action: { type: 'rules', kind: 'overlap' } },
    status && !has('kanban') && { text: `排成「${status.name}」看板`, why: '每一筆是一張卡片，拖過去就改好狀態，開會時直接看。', field: status.name, action: { type: 'layout', kind: 'kanban', by: status.name } },
    day && !has('calendar') && { text: last ? `用日曆看「${start.name}」到「${last.name}」` : `用日曆看「${day.name}」`, why: '哪一天有哪些事一眼看完，拖曳就能改日期。', field: (last ? start : day).name, action: { type: 'layout', kind: 'calendar', by: (last ? start : day).name } },
    // 客訴、維修這種有人負責的，最常問的是誰手上最多。
    lead && lead !== sort && canGroup(lead.kind) && { text: `看每個「${lead.name}」有幾筆`, why: '誰手上最多，一眼就看得出來。篩選過的話，只算篩出來的。', field: lead.name, action: { type: 'group', field: lead.name } },
    sort && sort !== graded && canGroup(sort.kind) && { text: owed ? `看每個「${sort.name}」的「${owed.name}」` : `看每個「${sort.name}」有幾筆`, why: '不必寫公式，也不必另外做統計表。', field: sort.name, action: { type: 'group', field: sort.name, sum: !!owed } },
    code && { text: `同一個「${code.name}」不會登記兩次`, why: '重複時當場擋下，不用事後對帳。', field: code.name, action: { type: 'rules', field: code } },
    canKeep(table) && !table.ask && fields.some(canBeAsked) && /名冊|名單|通訊錄|分機|同仁|員工|人員/.test(table.name) && { text: '請每個人確認自己的資料', why: '每個人先看到自己那一筆，按「都對」或說哪裡要改，你不用一個一個問。', action: { type: 'askPeople' } },
    canKeep(table) && !table.check && !LOOKED_UP.test(table.name) && { text: '讓大家看得出內容是最新的', why: '約定多久確認一次，來查的人會看到哪一天確認過，不用再問「這是最新的嗎？」', action: { type: 'check' } },
    can.insert && !has('form') && !ASKED.test(table.name) && { text: '請同事自己填', why: '變成一頁表單，傳連結給同事，你不用再代打。', action: { type: 'newForm' } },
    owner && { text: '讓同事自己查', why: '邀請同事後，大家看的都是最新的這一份，不必再寄檔案、回答同樣的問題。', action: { type: 'invite' } },
  ] satisfies (Gain | false | undefined | null | '')[]).filter((g): g is Exclude<typeof g, false | undefined | null | ''> => !!g)
}

const CLOSED = 'tabloom:gains-closed'
const closed = (): string[] => { try { return JSON.parse(localStorage.getItem(CLOSED) ?? '[]') as string[] } catch { return [] } }
export const gainsClosed = (key: string) => closed().includes(key)
export const closeGains = (key: string) => localStorage.setItem(CLOSED, JSON.stringify([...closed().filter((k) => k !== key), key].slice(-200)))
