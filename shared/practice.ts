import type { SampleValue } from './templates.ts'
import type { FieldKind } from './types.ts'

/**
 * 動手練習：從頭到尾都是「辦一場活動」，由淺入深九關。
 * 導讀（tour.ts）只帶人看；這裡讓人真的動手，做對了沒有由伺服器看資料判斷（server/practice.ts），不管用什麼方法做到。
 * 這個 repo 是公開的，內容全部是編造的。
 */
export const PRACTICE_PREFIX = '練習-', PRACTICE_GROUP = '練習'
/** 這麼多天沒有接著練，練習的表格就自動清掉。 */
export const PRACTICE_DAYS = 30

export interface PracticeStep {
  id: string
  /** 在哪一張表上做；沒有寫就是還沒有表格。 */
  at?: string
  /** 要做到什麼。 */
  goal: string
  /** 怎麼做。 */
  how: string
  /** 在畫面上指給他看的地方。 */
  point?: string[]
  /** 做這一步要用的檔案。 */
  give?: 'sheet' | 'photo'
  /** 只有資料庫的管理者做得到，其他人沒有這一步。 */
  owner?: true
  /** 要在它做完之後才算。 */
  after?: string
}
export interface PracticeLevel { no: number; name: string; about: string; steps: PracticeStep[] }

const HEAD = (name: string) => [`.grid thead [data-field="${name}"]`, '.grid thead'], ADD_FIELD = ['[data-guide~=add-field]', '[aria-label=表格選項]'], VIEWS = ['[data-guide~=views]'], MORE = ['[aria-label=表格選項]']

export const STAGES = [{ name: '入門：把一張表顧好', from: 1 }, { name: '進階：連起來，換個樣子看', from: 4 }, { name: '高手：自動把關，交給大家', from: 7 }] as const

export const LEVELS: PracticeLevel[] = [
  { no: 1, name: '填一張表', about: '從 Excel 匯入待辦，改一格，再復原', steps: [
    { id: 'import', give: 'sheet', goal: '把練習用的 Excel 匯入成一張表', how: '先按下面的「下載練習檔」，再按「＋ 新增表格」，選「匯入 Excel 或 CSV」，挑剛才的檔案。', point: ['.side-menu[data-use=new-table]', '.bottombar button:last-child'] },
    { id: 'edit', at: '活動待辦', goal: '把「訂便當」的負責人改成「林小華」', how: '點那一格直接打字，按 Enter 就存好。' },
    { id: 'undo', at: '活動待辦', after: 'edit', goal: '改錯了不用怕：按「復原」，變回原本的人', how: '按上面的「復原」，或按 Ctrl+Z。', point: ['[data-guide~=undo]'] },
    { id: 'add', at: '活動待辦', goal: '新增一筆「準備麥克風」', how: '按「＋ 新增一筆」，或在最下面空白的那一列打字。', point: ['[data-guide~=add]'] },
  ] },
  { no: 2, name: '做成清單', about: '狀態用選的，漏填會提醒，再放上照片', steps: [
    { id: 'choice', at: '活動待辦', goal: '把「狀態」改成用選的', how: '按欄位名稱「狀態」，選「改名稱、類型或選項」，類型換成「單選」。', point: HEAD('狀態') },
    { id: 'options', at: '活動待辦', goal: '加一欄「優先」，可以選高、中、低', how: '按「＋ 新增欄位」，名稱打「優先」，類型選「單選」，選項填高、中、低。', point: ADD_FIELD },
    { id: 'date', at: '活動待辦', goal: '讓「到期日」只收得下日期', how: '按欄位名稱「到期日」，選「改名稱、類型或選項」，類型換成「日期」。之後打錯字就存不進去。', point: HEAD('到期日') },
    { id: 'form', at: '活動待辦', goal: '做一張表單，「負責人」一定要填', how: '按「＋ 圖表、日曆…」，選「表單」，把「負責人」設成必填。漏填的話，送出前會提醒。', point: VIEWS },
    { id: 'fill', at: '活動待辦', after: 'form', goal: '用表單填一筆，故意漏掉負責人試試看', how: '先不填負責人就按「送出」，看它怎麼提醒，補上以後再送出。' },
    { id: 'photo', at: '場地', give: 'photo', goal: '加一欄「照片」，替「大禮堂」放上照片', how: '按「＋ 新增欄位」，類型選「圖片」。再把下載的練習照片放進「大禮堂」那一格，表格裡就看得到小圖。', point: ADD_FIELD },
  ] },
  { no: 3, name: '找資料', about: '搜尋、篩選、排序，找出該追的那幾件', steps: [
    { id: 'search', at: '活動待辦', goal: '找出林小華還沒完成的每一件，「要追」都打勾', how: '在搜尋格打「林小華」，看「狀態」不是「完成」的，把那幾筆的「要追」打勾。', point: ['.search', '.toolbar'] },
    { id: 'filter', at: '活動待辦', goal: '只看 7 天內到期、還沒完成的，存成一個畫面', how: '按「篩選」，「到期日」選「幾天內到期」填 7，再加「狀態」不是「完成」。按「把這個畫面存起來」。', point: ['[data-guide~=filter]'] },
    { id: 'soon', at: '活動待辦', goal: '把那幾筆的「這週做」都打勾', how: '在剛才存好的畫面上，每一筆的「這週做」都打勾，其他的不要勾。' },
    { id: 'sort', at: '活動待辦', goal: '找出最晚到期的那一件，備註寫「可以延後」', how: '回到「全部資料」，按「排序」，選「到期日」由晚到早，第一筆就是。', point: ['[data-guide~=sort]', '.toolbar'] },
  ] },
  { no: 4, name: '兩張表相連', about: '負責人從同事名單挑，分機自動帶出', steps: [
    { id: 'connect', at: '活動待辦', goal: '讓「負責人」從「同事名單」裡挑', how: '按欄位名稱「負責人」，選「改成從另一張表挑選」，選同事名單。打好的名字都會自動對上。', point: HEAD('負責人') },
    { id: 'lookup', at: '活動待辦', after: 'connect', goal: '讓每一件旁邊都看得到負責人的「分機」', how: '按欄位名稱「負責人」，選「帶出『負責人』的其他內容」，勾選「分機」。', point: HEAD('負責人') },
    { id: 'follow', at: '同事名單', after: 'lookup', goal: '王小明換了分機，改成 2345', how: '在「同事名單」改一格就好。回到「活動待辦」看，他的每一件都跟著變。' },
    { id: 'count', at: '同事名單', after: 'connect', goal: '算出每位同事負責幾件', how: '在「同事名單」按「＋ 新增欄位」，名稱打「幾件」，類型選統計「活動待辦」。', point: ADD_FIELD },
  ] },
  { no: 5, name: '用寬表填', about: '每月一欄照樣填，底下存成一筆一筆', steps: [
    { id: 'spread', at: '活動預算', goal: '1 月到 6 月，改成一格存一筆', how: '按欄位名稱「1月」，選「和別的欄位一起，改成一格存一筆」，六個月都要選到。畫面看起來和原本一樣。', point: HEAD('1月') },
    { id: 'cells', at: '活動預算', after: 'spread', goal: '照平常填寬表：「餐費」3 月填 12000、4 月填 15000', how: '找到「餐費」那一列，直接在「3月」「4月」的格子打字。' },
    { id: 'total', at: '活動預算', goal: '讓「3月」下面自動算出合計', how: '按「3月」最下面的格子，選「加總」。', point: ['.grid tfoot', '.grid'] },
    { id: 'detail', at: '明細', after: 'spread', goal: '到一筆一筆的那張表，把「印刷」4 月多打的一個 0 拿掉', how: '左邊會多一張明細表，找到「印刷」4 月的 80000，改成 8000。回到寬表，那一格也跟著變。' },
  ] },
  { no: 6, name: '畫成圖，也在圖上改', about: '看板、甘特圖、長條、圓餅、對照表和圖庫', steps: [
    { id: 'kanban', at: '活動待辦', goal: '畫成看板，把「訂便當」拖到「完成」', how: '按「＋ 圖表、日曆…」，選「看板」，依「狀態」分欄，再拖卡片。', point: VIEWS },
    { id: 'gantt', at: '活動待辦', goal: '畫成甘特圖，把「佈置場地」往後拉長幾天', how: '按「＋ 圖表、日曆…」，選「時間軸（甘特圖）」，從「開始」到「到期日」。再拖那一條的右邊。', point: VIEWS },
    { id: 'bar', at: '活動預算', goal: '畫成長條圖，把「餐費」的上限拖到 50000 以上', how: '選「圖表」，依「項目」分類，算「上限」的加總。按「改資料」，再拖「餐費」那一條。', point: VIEWS },
    { id: 'pie', at: '明細', goal: '到「活動預算明細」畫成圓餅圖，點開「場地」，把 2 月改成 20000', how: '選「圖表」，圖形選「圓餅」，依「項目」分類、加總「金額」。點「場地」那一塊，直接改下面的資料。', point: VIEWS },
    { id: 'table', at: '明細', goal: '做一張對照表：每個項目、每個月各多少', how: '再加一張「圖表」，圖形選「對照表」，橫的放「月份」。數字越大，底色越深。', point: VIEWS },
    { id: 'gallery', at: '場地', goal: '把場地換成圖庫，每個場地一張照片', how: '按「＋ 圖表、日曆…」，選「圖庫」。', point: VIEWS },
  ] },
  { no: 7, name: '自動計算和把關', about: '投影機沒還，就不能再借出去', steps: [
    { id: 'formula', at: '活動採購', goal: '加一欄「金額」，自動算好數量 × 單價', how: '按「＋ 新增欄位」，名稱打「金額」，它會猜好怎麼算。', point: ADD_FIELD },
    { id: 'remind', at: '活動待辦', goal: '快到期時自動提醒', how: '按「提醒」，日期選「到期日」。', point: ['[data-guide~=remind]', '.toolbar'] },
    { id: 'loan', at: '設備借用', goal: '還沒還的設備，不能再借給別人', how: '按右上角的「更多 ⋯」，選「避免重複或撞期」。同一個「設備」，從「借出日」到「歸還日」不能重疊，還沒還的也要擋。', point: MORE },
    { id: 'lend', at: '設備借用', after: 'loan', goal: '再借一次「投影機」給李大同，先看它擋下來，還了再借', how: '新增一筆，會說投影機還沒還。把王小明那一筆的「歸還日」填今天，再借一次就成功了。' },
    { id: 'room', at: '會議室預約', goal: '同一間會議室，時段不能重複', how: '一樣選「避免重複或撞期」。同一個「會議室」，從「開始」到「結束」不能重疊。', point: MORE },
  ] },
  { no: 8, name: '和同事一起用', about: '留言、存成大家的畫面、先同意再改，再匯出', steps: [
    { id: 'talk', at: '活動待辦', goal: '在「佈置場地」留一則言', how: '打開那一筆，拉到最下面的「留言」。輸入 @ 可以提到同事，這次先不用。' },
    { id: 'share', at: '活動待辦', goal: '依負責人分組，存成大家都看得到的畫面', how: '按「分組」選「負責人」，再按「把這個畫面存起來」，選大家都看得到。', point: ['[data-guide~=group]', '.toolbar'] },
    { id: 'gate', at: '活動預算', owner: true, goal: '設成改「上限」要先經過你同意', how: '按右上角的「更多 ⋯」，選「修改要先經過同意」，勾「上限」。', point: MORE },
    { id: 'agree', at: '活動預算', owner: true, after: 'gate', goal: '有人想把「餐費」上限改成 40000，看過後同意', how: '設好以後，練習的同事會馬上送來一件。到「要處理的」按「同意」，數字才會換。', point: ['[data-guide~=todo]'] },
    { id: 'export', at: '活動待辦', goal: '下載成 Excel，交給沒有帳號的人', how: '在寫著「下載、列印」的那顆按鈕裡，按「下載 Excel 檔」。', point: ['[data-guide~=download]', '.toolbar'] },
  ] },
  { no: 9, name: '綜合挑戰', about: '只給目標、不給步驟，自己做出來', steps: [] },
]

/** 第九關的情境，抽一個或自己挑；每個都混合前面好幾關的做法，只看結果。from 是想不起來時回去看哪一關。 */
export interface Scene { id: string; name: string; story: string; steps: (PracticeStep & { from: number })[] }
export const SCENES: Scene[] = [
  { id: 'lending', name: '設備借用', story: '借用登記一直是用打字的，投影機還被借給了兩個人。請你把它管好。', steps: [
    { id: 'pick', at: '借用登記', from: 4, goal: '設備從「設備清單」裡挑，不再用打字的', how: '回想第 4 關：把打字的欄位改成從另一張表挑選。' },
    { id: 'back', at: '借用登記', from: 7, goal: '王小明的投影機今天還了，之後還沒還的都不能再借給別人', how: '回想第 7 關：先填好「歸還日」，再設定不能撞期。' },
    { id: 'due', at: '借用登記', from: 7, goal: '快到「預計歸還」的，會自動提醒', how: '回想第 7 關的提醒。' },
    { id: 'often', at: '設備清單', from: 4, goal: '看得出每台設備被借過幾次', how: '統計連過來的有幾筆，或畫成圖，都算做到。' },
    { id: 'when', at: '借用登記', from: 6, goal: '一張圖看出哪天有什麼被借走', how: '日曆或甘特圖都可以。' },
  ] },
  { id: 'project', name: '專案進度', story: '下一場講座交給你了，但狀態每個人寫的都不一樣，主管又想看整體進度。', steps: [
    { id: 'state', at: '專案工作', from: 2, goal: '「狀態」只能選，而且只剩未開始、進行中、完成三種', how: '回想第 2 關；寫法不同的要合在一起。' },
    { id: 'who', at: '專案工作', from: 4, goal: '負責人從「同事名單」挑，旁邊看得到分機', how: '回想第 4 關：先連起來，再帶出分機。' },
    { id: 'cost', at: '專案工作', from: 7, goal: '自動算出每一件的費用：時數 × 每小時費用', how: '回想第 7 關的自動計算。' },
    { id: 'plan', at: '專案工作', from: 6, goal: '畫成甘特圖，並把「印海報」的到期日延後', how: '回想第 6 關：在圖上拖就好。' },
    { id: 'mine', at: '專案工作', from: 3, goal: '存一個畫面，只看還沒完成的', how: '回想第 3 關：篩選，再存起來。' },
  ] },
  { id: 'budget', name: '每月預算', story: '這份預算是每月一欄的寬表。主管想知道錢花在哪裡，還說有一格怪怪的。', steps: [
    { id: 'long', at: '講座預算', from: 5, goal: '六個月都改成一格存一筆，畫面照樣是寬表', how: '回想第 5 關。' },
    { id: 'typo', at: '講座預算', from: 3, goal: '有一格多打了一個 0，找出來改好', how: '每個項目每個月都差不多，哪一格特別大？' },
    { id: 'most', from: 6, at: '講座預算', goal: '一張圖看出哪個項目花最多', how: '回想第 6 關：在一筆一筆的那張表上，依項目加總金額。' },
    { id: 'month', from: 6, at: '講座預算', goal: '一張圖或對照表，看出每個月花多少', how: '用一筆一筆的那張表，依月份加總金額。' },
    { id: 'left', at: '講座預算', from: 7, goal: '加一欄，自動算出「上限」扣掉「已簽約」還剩多少', how: '回想第 7 關的自動計算。' },
  ] },
]
export const sceneOf = (id: string | undefined) => SCENES.find((s) => s.id === id)
/** 這一關這個人要做的每一步。 */
export const stepsOf = (level: number, scene: string | undefined, owner: boolean): PracticeStep[] =>
  (level === LEVELS.length ? sceneOf(scene)?.steps ?? [] : LEVELS[level - 1]?.steps ?? []).filter((s) => owner || !s.owner)

/** 每一關在哪張表開始。 */
export const startAt = (level: number, scene?: string) => stepsOf(level, scene, true)[0]?.at

/** 正在練的那一關。steps 是做到的；tables 是每張練習的表現在的名稱。 */
export interface PracticeNow { level: number; scene?: string; steps: string[]; tables: Record<string, string> }
/** done 是過了哪幾關，scenes 是第九關做完哪幾個情境。owner 是不是這個資料庫的管理者。 */
export interface Practice { done: number[]; scenes: string[]; now: PracticeNow | null; owner: boolean; /** 第一關的練習檔叫什麼，匯入後就是表格的名稱。 */ sheet: string }

// ---- 第一關要匯入的檔案；之後每一關的「活動待辦」都是同一份 ----

const day = (n: number): SampleValue => ({ day: n })
/** 工作、負責人、狀態、開始、到期日、備註。 */
export const TASKS: [string, string, string, SampleValue, SampleValue, string][] = [
  ['借場地', '王小明', '完成', day(-12), day(-6), '大禮堂，可坐 120 人'],
  ['確認講者', '林小華', '完成', day(-10), day(-4), ''],
  ['設計海報', '張美玲', '進行中', day(-5), day(2), ''],
  ['寄邀請信', '林小華', '進行中', day(-2), day(1), '名單在共用資料夾'],
  ['訂便當', '王小明', '未開始', day(1), day(3), '素食要另外算'],
  ['印議程', '張美玲', '未開始', day(2), day(4), ''],
  ['借投影機', '李大同', '進行中', day(-1), day(2), ''],
  ['佈置場地', '林小華', '未開始', day(12), day(14), '前一天下午可以進場'],
  ['彩排', '王小明', '未開始', day(14), day(15), ''],
  ['簽到桌', '李大同', '未開始', day(13), day(16), ''],
  ['拍照', '張美玲', '未開始', day(16), day(17), ''],
  ['寫活動紀錄', '林小華', '未開始', day(17), day(24), ''],
]
export const TASK_FIELDS: [string, FieldKind][] = [['工作', 'text'], ['負責人', 'text'], ['狀態', 'text'], ['開始', 'date'], ['到期日', 'date'], ['備註', 'text']]
