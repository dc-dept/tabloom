import { isBorrowed, rollupOps, type Arrangement, type Field, type Formula, type Rollup, type Row, type Table, type TextPart } from '../../../shared/types.ts'
import { isMoney } from '../../../shared/view/report.ts'

// 從欄位名稱猜用途，只用來先選好預設值與給建議，猜錯了使用者可以改。
export const STARTS = /開始|起|借出|到職|進場|start|from/i
/** 填了才算結束，不會事先知道的日期。 */
export const RETURN = /歸還|還回|退房|退還|離場|實際/
export const ENDS = /結束|完成|完工|歸還|截止|到期|預計|迄|離場|end|due|until/i
export const PICTURES = /圖片|圖檔|^圖$|照片|相片|封面|image|photo|picture/i
/** 同一個人、同一間會議室的事，時間才會撞在一起。 */
export const WHO = /負責|承辦|擔當|執行|人員|窗口|同事|師傅|廠商|借用人|會議室|場地|設備|車/
/** 每一筆自己的總額；單價、數量加起來多半不是要問的。 */
export const isTotal = (f: Field) => /金額|費|人數|總(?!分|成績|評)|小計|合計|支出|收入|營收|花(?!了)|時數|工時/.test(f.name) && !/單價|數量|容納|上限|目標|費率/.test(f.name)
/** 事情做完那天才會填的日期；預計、截止這種一開始就知道的不算。 */
const CLOSED = /結案|完成|完工|修好|歸還|還回|結束|處理好|回覆|離職|退場/
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
/** 名稱是在問到今天幾天，還沒做完的也要算。 */
const SO_FAR = /已經|到今天|至今|拖|放了|等了|[過了]幾天|多久/
/** 從開始到做完花了幾天，還沒做完的算到今天。 */
export function ageOf(fields: Field[]): Formula | undefined {
  const dates = fields.filter((f) => f.kind === 'date' && !isBorrowed(f) && !f.formula), end = dates.find((f) => CLOSED.test(f.name) && !/預計|預定|應|截止|期限|上次/.test(f.name))
  const start = dates.find((f) => f !== end && !CLOSED.test(f.name) && !/預計|預定|應|截止|到期|期限|上次|下次|生日/.test(f.name))
  return start && ({ first: start.name, steps: [{ op: 'to', ...(end && { field: end.name }), untilToday: zone() }] })
}
/** 上次加上週期就是下次，例如校驗、保養；週期寫的是月、年還是天，看名稱，看不出來的多半是月。 */
export function nextOf(fields: Field[]): { name: string; formula: Formula } | undefined {
  const own = fields.filter((f) => !isBorrowed(f) && !f.formula), every = own.find((f) => f.kind === 'number' && /週期|間隔|頻率|效期|每幾|多久一次/.test(f.name))
  const dates = own.filter((f) => f.kind === 'date'), last = dates.find((f) => /上次|前次|最近|最後/.test(f.name)) ?? (dates.length === 1 && !/下次|到期|截止|期限/.test(dates[0]!.name) ? dates[0] : undefined)
  if (!every || !last) return undefined
  const unit = /年/.test(every.name) ? 'year' : /[天日]/.test(every.name) ? undefined : 'month'
  return { name: /上次|前次|最近|最後/.test(last.name) ? last.name.replace(/上次|前次|最近一?次?|最後一?次?/, '下次') : '到期日', formula: { first: last.name, steps: [{ op: '+', field: every.name, ...(unit && { unit }) }] } }
}
/** 到職日、生日到今天滿幾年。 */
export function yearsOf(fields: Field[]): { name: string; formula: Formula } | undefined {
  const from = fields.find((f) => f.kind === 'date' && !isBorrowed(f) && !f.formula && /到職|入職|報到|生日|出生/.test(f.name))
  return from && { name: /生日|出生/.test(from.name) ? '年齡' : '年資', formula: { first: from.name, steps: [{ op: 'to', untilToday: zone(), unit: 'year' }] } }
}
/** 新欄位的名稱在問下一次是哪天、滿幾年，或到今天幾天。 */
export const dating = (name: string, fields: Field[]): Formula | undefined =>
  (/下次|下一次|下回|到期/.test(name) ? nextOf(fields)?.formula : undefined) ?? (/年資|年齡|幾歲|幾年/.test(name) ? yearsOf(fields)?.formula : undefined) ?? (SO_FAR.test(name) ? ageOf(fields) : undefined)
/** 已經處理過的寫法：舊的到期日不必再標成紅字。 */
export const SETTLED = /^(已?完成|已?結案|已?結束|已處理|已歸還|已關閉|已續約|已展延|已更新|已換發|不續約?|已?停用|已?取消|已?作廢|已?報廢)$/
/** 狀態裡代表「不用再管」的那一種。 */
export const DONE = /^(已?完成|已?結案|已?結束|已處理|已歸還|已修好|已付款|已關閉)$/
export { isMoney }
/** 另外帶幾個人，不含本人；問的多半是一共幾個人。 */
export const companions = (fields: Field[]) => (fields.some((f) => f.kind === 'number' && /總人數|總共|合計/.test(f.name)) ? undefined : fields.find((f) => f.kind === 'number' && !f.formula && !f.rollup && /攜眷|攜伴|眷屬|家人|家屬|同行|隨行/.test(f.name)))
/** 還沒發生、拿來和實際比的數字，例如「預算」。 */
export const PLANNED = /預算|預估|預計|目標|計[畫劃]|原[定訂本]|去年|上期/
const AHEAD = /截止|到期|期限|預計|歸還|下次|下一次|下回|有效|續約/, BEHIND = /購|買|建立|到職|生日|上次|開始|借出|進場|收文|登記|完成|結束|實際|已|製造|出廠|啟用/
/** 要提醒的是還沒到的日期；購入、到職這類過去的排在後面，不然每一筆都會說要處理。 */
export const usualDue = (dates: Field[]) => dates.find((f) => AHEAD.test(f.name) && !/實際|已/.test(f.name)) ?? dates.find((f) => !BEHIND.test(f.name)) ?? dates[0]
/** 事情發生的那一天；預定、到期與生日說不出資料是哪一段期間。 */
export const happened = (fields: Field[]) => fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && !ENDS.test(f.name) && !/下次|下一次|下回|有效|續約|上次|生日|到職|建立|確認|購入/.test(f.name))

/** 不夠就要補的那條線，和現在有多少。 */
export const FLOOR = /安全|最低|最少|下限|補貨|警戒/
const LEVEL = /剩|庫存|存量|現有|數量|目前/
/** 有寫安全存量的表，低於它就該補了。 */
export function lowOf(fields: Field[]): { level: Field[]; floor: Field[] } | null {
  const numbers = fields.filter((f) => f.kind === 'number' && !f.primaryKey)
  const floor = numbers.filter((f) => FLOOR.test(f.name)), rest = numbers.filter((f) => !floor.includes(f))
  const rank = (f: Field) => (f.rollup ? 0 : 2) + (LEVEL.test(f.name) ? 0 : 1)
  return floor.length && rest.length ? { floor, level: rest.toSorted((a, b) => rank(a) - rank(b)) } : null
}

/** 從 from 連過來的資料，最可能想知道的是什麼：有寫安全存量的，是還剩多少；其他的是有幾筆。 */
export function usualRollup(target: Pick<Table, 'fields'>, from: Table, link: string, money = false): { name: string; rollup: Rollup } {
  const amount = target.fields.some((f) => FLOOR.test(f.name)) ? from.fields.find((f) => f.kind === 'number' && !f.rollup && /數量|個數|進出|異動/.test(f.name)) : money ? moneyIn(from) : undefined
  const rollup = { table: from.name, link, ...(amount && { total: { op: 'sum' as const, field: amount.name } }) }
  return { name: rollupName(target, from, rollup), rollup }
}
/** 每一筆自己的金額，加起來才有意思。 */
/** 已經有「總人數」「總金額」就用它，不用攜眷人數那種其中一部分。 */
const wholeFirst = (all: Field[]) => all.find((f) => /^總|合計|總計|總額/.test(f.name)) ?? all[0]
/** 有收入也有支出時，想知道的多半是花了多少。 */
export const spentFirst = (fields: Field[]) => (fields.some((f) => f.kind === 'number' && OUT.test(f.name)) ? fields.filter((f) => f.kind !== 'number' || !INTO.test(f.name) || OUT.test(f.name)) : fields)
export const totalIn = (fields: Field[]) => fields.find((f) => f.kind === 'number' && !!f.formula && OWE_NAME.test(f.name)) ?? wholeFirst(spentFirst(fields.filter(isTotal)))
/** 自己記的金額優先；沒有的話，用已經從更下面一層統計上來的。 */
export const moneyIn = (from: Table) => totalIn(from.fields.filter((f) => f.kind === 'number' && !f.rollup)) ?? totalIn(from.fields.filter((f) => f.kind === 'number' && f.rollup?.total?.op === 'sum'))

/** 統計欄位的名稱，看名稱就知道算的是什麼。 */
export function rollupName(target: Pick<Table, 'fields'>, from: Table, { table, total, during, only }: Rollup): string {
  const date = from.fields.find((f) => f.name === total?.field)?.kind !== 'number'
  if (total?.op === 'sum' && !during && !only && target.fields.some((f) => FLOOR.test(f.name)) && /數量|個數|進出|異動/.test(total.field)) return '剩下的數量'
  // 本來就是從更下面一層加上來的，名稱已經說清楚了，不用再加上中間那張表。
  const at = from.fields.find((f) => f.name === total?.field)
  if (total?.op === 'sum' && !during && !only && (!at || at.rollup?.total?.op === 'sum') && /(合計|總計|總額|小計|金額)$/.test(total.field) && !target.fields.some((f) => f.name === total.field)) return total.field
  const when = `${during?.value ?? ''}${!only ? '' : only.value === 'true' ? only.field : only.value === 'false' ? `沒有${only.field}` : only.value}`
  // 一筆就是一個人的，寫人數比筆數好懂。
  const heads = /報名表?$/.test(table) && from.fields.some((f) => /^(姓名|名字|員工|同事|人員)$/.test(f.name))
  return !total ? `${when}${heads ? table.replace(/表$/, '') : table}${heads ? '人數' : '筆數'}` : `${when}${{ sum: '', avg: '平均', min: date ? '最早的' : '最小', max: date ? '最晚的' : '最大' }[total.op]}${total.op === 'sum' ? table.replace(/紀錄$/, '') : ''}${total.field}${total.op === 'sum' && !/(合計|總計|總額|小計)$/.test(total.field) ? '合計' : ''}`
}

/** 再下一層的合計：客戶要看訂單的金額，中間的專案得先加總一次。列出中間還沒有的，選了就一起加上。 */
export const deeperIn = (from: Table, tables: Table[]) => (!from.can.alter || !from.primaryKey ? [] : tables.flatMap((t) => (t === from ? [] : t.fields.filter((f) => (f.kind === 'link' || f.kind === 'links') && !f.lookup && f.linkTable === from.name).flatMap((link) =>
  t.fields.filter((f) => !f.primaryKey && rollupOps(f).includes('sum') && !(f.rollup && !f.rollup.total) && !from.fields.some((x) => x.rollup?.table === t.name && x.rollup.link === link.name && x.rollup.total?.op === 'sum' && x.rollup.total.field === f.name)).flatMap((f) => {
    const rollup: Rollup = { table: t.name, link: link.name, total: { op: 'sum', field: f.name } }, name = rollupName(from, t, rollup)
    return from.fields.some((x) => x.name === name) ? [] : [{ name, rollup, of: f.name }]
  })))))

/**
 * 進出的數量加到哪一張表的哪一欄，登記時才能說現在剩多少。
 * way 是這一欄怎麼算進去：進貨、領用各一欄再相減的，各自是加或減；只有一欄、有正有負的沒有 way。
 */
export const stockOf = (table: Pick<Table, 'name'>, f: Field, tables: Table[]) => {
  for (const t of tables) {
    const sums = t.fields.filter((x) => x.rollup?.table === table.name && !x.rollup.during && !x.rollup.only && x.rollup.total?.op === 'sum'), sum = sums.find((x) => x.rollup!.total!.field === f.name)
    if (!sum || !t.fields.some((x) => FLOOR.test(x.name))) continue
    const at = { table: t, link: sum.rollup!.link, unit: t.fields.find((x) => /單位$/.test(x.name)) }
    // 剩多少是兩個合計加減出來的。
    for (const left of t.fields) {
      const steps = left.formula && [{ op: '+', field: left.formula.first }, ...left.formula.steps], mine = steps?.find((s) => s.field === sum.name)
      if (steps && mine && steps.every((s) => s.op === '+' || s.op === '-') && steps.some((s) => s !== mine && sums.some((x) => x.name === s.field))) return { ...at, left, way: mine.op === '-' ? -1 : 1 }
    }
    return { ...at, left: sum, way: undefined }
  }
  return null
}
/** 別張表用這一欄加出「還剩多少」時，領用的要填負的；填成正的，剩下的反而變多。進貨、領用各有一欄的不必。 */
export const isInOut = (table: Pick<Table, 'name'>, f: Field, tables: Table[]) => {
  const stock = f.kind === 'number' && !f.readonly ? stockOf(table, f, tables) : null
  return !!stock && stock.way === undefined
}

/** 「上次點檢」這類欄位記的是哪件事；看不出來就是空的。 */
export const routineOf = (name: string) => /^(?:上次|上一次|前次)(?!的?日期|的?時間)(.+?)(?:的?日期|的?時間|日)?$/.exec(name)?.[1] ?? ''
/** 只看每組的數字時，只留有合計的欄位；有一組展開了就全部列出來，合計的排前面。第一欄放組名，不動。 */
export function byTotal([first, ...rest]: Field[], totals: Arrangement['totals'] = {}, open: boolean) {
  const summed = rest.filter((f) => totals[f.name])
  return first ? [first, ...summed, ...(open || !summed.length ? rest.filter((f) => !totals[f.name]) : [])] : []
}

/** 還沒量、還沒數的是空白，不是 0；拿去相減會變成少很多。 */
export const MEASURED = /實[盤際到收領]|盤點|清點|抄表|讀數|驗收/
/** 實際數的和帳上的：最想知道差多少。 */
export function gapOf(fields: Field[]) {
  const real = fields.find((f) => f.kind === 'number' && !f.formula && MEASURED.test(f.name))
  const booked = real && fields.find((f) => f !== real && f.kind === 'number' && !f.formula && /帳[上面]?|系統|應[有到收]|庫存|預[計定]|原本/.test(f.name))
  return real && booked ? { real: real.name, booked: booked.name, formula: { first: real.name, steps: [{ op: '-' as const, field: booked.name }], needAll: true } } : undefined
}

const INTO = /收入|存入|撥[入補款]|入庫|進貨|補進|轉入|加值/, OUT = /支出|付款|花費|花掉|領用|出庫|出貨|提出|轉出|扣款/
/** 有進有出又有日期的，例如零用金：每一筆記完最想知道還剩多少。 */
export function runningOf(fields: Field[]): Formula | undefined {
  const numbers = fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.formula && !isBorrowed(f)), date = fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f) && !f.formula)
  const into = numbers.find((f) => INTO.test(f.name) && !OUT.test(f.name)), out = numbers.find((f) => OUT.test(f.name) && !INTO.test(f.name))
  return date && into && out ? { first: into.name, steps: [{ op: '-', field: out.name }], running: { by: date.name } } : undefined
}
export const RUNNING_NAME = /餘額|結餘|還剩|剩下|剩多少|累計|累積|帳面|目前剩/

/** 每年都會再來一次的日子。 */
export const YEARLY = /生日|出生|到職|入職|報到|週年|紀念/
/** 名稱說的是要傳出去的一段話，不是有沒有通知過。 */
export const MESSAGE_NAME = /(通知|提醒|邀請|催\S*|祝賀|問候|回覆|訊息)的?(文字|內容|稿|信|訊息|的話)$|催[繳還辦]?(通知|提醒)?$|簡訊|賀詞$/
/** 還沒繳清的錢。 */
export const OWE_NAME = /還要[補繳付]|還欠|補繳|尚欠|[未待][繳付補]|欠[款繳費]|尾款|餘款/
/** 繳了多少已經記著，差多少就算得出來；每人多少錢不知道時先空著。 */
export const owing = (name: string, fields: Field[]): Formula | undefined => {
  const numbers = fields.filter((f) => f.kind === 'number' && !f.primaryKey), paid = numbers.find((f) => /已[繳付收]|[實]收/.test(f.name))
  const due = numbers.find((f) => f !== paid && /應[繳付收]|費用|總[價額]|金額/.test(f.name) && !/已|實/.test(f.name)), heads = numbers.find((f) => f !== paid && /人數|數量|份數|位數/.test(f.name))
  if (/應[繳付收]/.test(name)) return !due && heads && paid ? { first: heads.name, steps: [{ op: '*', number: '' }] } : undefined
  if (!(OWE_NAME.test(name) || /還差/.test(name)) || !paid) return undefined
  const from = due ?? heads
  return from && { first: from.name, steps: [...(due ? [] : [{ op: '*' as const, number: '' }]), { op: '-', field: paid.name }] }
}
/** 登記繳清要改哪一欄、補多少。 */
export const settledBy = (fields: Field[]) => { const owe = fields.find((f) => f.formula && !f.formula.text && OWE_NAME.test(f.name)), last = owe?.formula!.steps.at(-1), paid = last?.op === '-' && last.percent === undefined ? fields.find((f) => f.name === last.field && f.kind === 'number' && !f.formula) : undefined; return owe && paid ? { owe, paid } : undefined }
/** 補到剛好繳清，一共繳了多少。 */
export const paidOff = (row: Row, { owe, paid }: { owe: Field; paid: Field }) => String(Math.round((Number(row.values[paid.name] ?? 0) + Number(row.values[owe.name])) * 1e6) / 1e6)
/** 先放稱呼，其他的自己打。 */
export const textOf = (table: Pick<Table, 'fields' | 'labelField'>, name = ''): Formula | undefined => {
  const plain = table.fields.filter((f) => !f.primaryKey && f.kind !== 'other' && f.kind !== 'checkbox'), who = plain.find((f) => /^(姓名|名字|員工|同事|借用人|申請人|聯絡人|收件人)$/.test(f.name)) ?? plain.find((f) => /姓名|人$/.test(f.name)) ?? plain.find((f) => f.name === table.labelField) ?? plain[0]
  // 有要還、要到期的日子時，先寫好一整句，改字就能用。
  const rest = plain.filter((f) => f !== who && !f.formula), day = rest.find((f) => (f.kind === 'date' || f.kind === 'datetime') && /應|截止|到期|期限|下次|預計/.test(f.name)), what = day && (rest.find((f) => ['text', 'select', 'link'].includes(f.kind) && /設備|物品|品名|品項|項目|書名|證照|課程|名稱|合約/.test(f.name)))
  const back = day && /還/.test(day.name), owe = /祝|賀/.test(name) ? undefined : table.fields.find((f) => f.kind === 'number' && OWE_NAME.test(f.name))
  if (who && owe) return { first: who.name, steps: [], needAll: true, text: { parts: [{ field: who.name }, { text: ' 您好，您還有 ' }, { field: owe.name }, { text: ' 元還沒繳，再麻煩您，謝謝。' }], timeZone: zone(), over: owe.name } }
  const whole: TextPart[] = back && what ? [{ text: ' 您好，您借的「' }, { field: what.name }, { text: `」應該在 ` }, { field: day.name }, { text: ' 歸還，請盡快送回，謝謝。' }] : [{ text: ' 您好，' }, ...(day ? [{ text: what ? '提醒您「' : '提醒您，' }, ...(what ? [{ field: what.name }, { text: '」' }] : []), { text: `的${day.name}是 `.replace(/^的/, what ? '的' : '您的') }, { field: day.name }, { text: '，請記得處理。' }] : [])]
  return who && { first: who.name, steps: [], needAll: true, text: { parts: [{ field: who.name }, ...(/祝|賀/.test(name) ? (plain.some((f) => /生日|出生/.test(f.name)) ? [{ text: ' 生日快樂！' }] : []) : whole)], timeZone: zone() } }
}
const SPLIT_NAME = /分攤|攤提|均攤|應分/
/** 照哪一欄的比例分攤；總數先空著。 */
export const splitOf = (fields: Field[]): Formula | undefined => {
  const numbers = fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.formula), by = numbers.find((f) => /人數|坪數|面積|用量|度數|比例|占比|比重|權重|張數|台數/.test(f.name)) ?? numbers[0]
  return by && { first: by.name, steps: [], share: '' }
}

export const SCORE_NAME = /總分|總成績|總評分|加權/, GRADE_NAME = /等級|級別|分級|評等|獎/
const plainNumbers = (fields: Field[]) => fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.formula && !f.rollup && !/總分|滿分|編號|[工代]號|年度|[去前上]年/.test(f.name))
/** 每一項占百分之幾；比重先空著，讓人自己填。 */
export const shares = (fields: Field[]): Formula | undefined => {
  const [a, ...rest] = plainNumbers(fields)
  return a && rest.length ? { first: a.name, percent: '', steps: rest.map((f) => ({ op: '+', field: f.name, percent: '' })), needAll: true } : undefined
}
/** 照哪一欄分等級；去年已經有等級的，等級的叫法照舊。 */
export const grades = (fields: Field[], from?: string): Formula | undefined => {
  const numbers = fields.filter((f) => f.kind === 'number' && !f.primaryKey)
  const score = numbers.find((f) => f.name === from) ?? numbers.findLast((f) => SCORE_NAME.test(f.name) && !/[去前上]年/.test(f.name)) ?? numbers.findLast((f) => /[分率]$|分數|成績/.test(f.name)) ?? numbers.at(-1)
  // 年資、金額這種分的不是 A、B、C，叫什麼自己填。
  const marks = !!score && (SCORE_NAME.test(score.name) || /[分率]$|分數|成績/.test(score.name))
  const said = fields.find((f) => f.kind === 'select' && GRADE_NAME.test(f.name) && f.options && f.options.length > 1 && f.options.length <= 8)?.options?.toSorted((a, b) => a.localeCompare(b, 'zh-Hant')) ?? (marks ? ['A', 'B', 'C'] : ['', '', '', ''])
  return score && { first: score.name, steps: [], bands: said.slice(0, -1).map((label) => ({ from: '', label })), below: said.at(-1)! }
}
/** 名稱叫總分、等級或餘額時，多半是想這樣算。 */
export const scoring = (name: string, fields: Field[]): Formula | undefined => {
  const run = RUNNING_NAME.test(name) ? runningOf(fields) : undefined
  if (run) return run
  if (SPLIT_NAME.test(name)) return splitOf(fields)
  if (GRADE_NAME.test(name)) return fields.some((f) => f.kind === 'number' && (SCORE_NAME.test(f.name) || /分$|分數|成績|年資/.test(f.name))) ? grades(fields) : undefined
  // 每一項占多少要自己填；只要相加的，那裡按一下就好。
  return SCORE_NAME.test(name) ? shares(fields) : undefined
}
