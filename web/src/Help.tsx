import type { ReactNode } from 'react'
import { doneText } from './next.ts'
import { useCards } from './phone.ts'
import { canArrange, type Database, type Table } from '../../shared/types.ts'

export type HelpAction = 'find' | 'todo' | 'ask' | 'paste' | 'example' | 'newTable' | 'templates' | 'members' | 'accounts' | 'myKeys' | 'users' | 'relations' | 'about' | 'platform'

interface Guide {
  title: string
  steps: ReactNode[]
  /** 按鈕在畫面上的位置，用 CSS 選擇器表示。 */
  point?: string
  /** 直接打開那個功能。 */
  open?: { action: HelpAction; label: string }
}

const guide = (at: string) => `[data-guide=${at}]`

/** 只列出這個人在這張表真的做得到的事；做不到的說明要找誰。 */
function guides({ database, table, canCreate, admin, cards }: { database: Database; table?: Table; canCreate: boolean; admin: boolean; /** 手機上一筆一張卡片。 */ cards: boolean }) {
  const shared = !!table && canArrange(table)
  // 手機上左邊的清單平常收著。
  const side = cards ? '按左上角的「☰ 所有表格」，再按' : '按左邊的'
  const list = cards ? '「☰ 所有表格」裡' : '左邊'
  // 手機上不常用的按鈕也收著。
  const tucked = cards ? '（收在「排序、分組、隱藏…」裡）' : ''
  const editable = !!table && (table.can.insert || table.can.update)
  const find: (Guide | false)[] = !table ? [] : [
    { title: '不知道在哪張表', open: { action: 'find', label: '找所有表格' }, steps: [`${side}「找所有表格」，打人名、編號或電話的一部分，會一次找遍你看得到的每張表。`, '字聽錯或打錯也沒關係，沒有一模一樣的時候會列出很像的。', '按結果就打開那一筆；按瀏覽器的「上一頁」回到剛才的結果。', `常常要看的，打開後按「☆ 釘選」，就會一直留在${list}；最近看過的在這一頁，還沒打字時會列出來。`] },
    {
      title: '找一筆資料', point: '.search',
      steps: ['在「搜尋這張表」打幾個字，不必打完整。', '找到太多時，用空格隔開幾個詞，例如「採購 陳」；或按上面列出來的條件，一下就少很多。', cards ? '點一下那張卡片，看完整的內容。' : editable ? '按那一列最左邊的「打開」，看完整的內容。' : '點一下那一列，看完整的內容。'],
    },
    { title: '用一句話問', open: { action: 'ask', label: '打開「問問看」' }, steps: [`${side}「問問看」，像問同事一樣打出需求，例如「進行中的專案有哪些？」。`, '上面會列出它用了哪些條件，不對的按一下就拿掉；沒有用到的內容也會說出來。', '每個人的說法不一樣時，可以在表格的說明裡寫「也叫：」，例如「已下單也叫：成交、接單」，之後用哪一種說法問都聽得懂。', '也可以問數字，例如「每個客戶的預算加起來各是多少？」「上個月總共幾筆？」「哪一個最多？」。'] },
    {
      title: '只看其中一部分', point: guide('filter'),
      steps: [`按「篩選」${cards ? '' : '（或按欄位的名稱）'}，挑一個欄位和條件，例如狀態是「進行中」。`, shared ? '這時只有你的畫面會變。常常要看的話，按「把這個畫面存起來」取個名字，之後大家都能一點就看到。' : '只有你的畫面會變，不會影響別人。'],
    },
    { title: '看每一類有幾筆', point: guide('group'), steps: [`按「分組」${tucked}，挑一個欄位，例如部門。`, '只想看數字的話，再勾選「只看每組的筆數與合計」。'] },
    shared && { title: '畫成圖給主管看', point: guide('views'), steps: ['按「＋ 圖表、報告、日曆、更多」，選「圖表」，挑依哪個欄位分類、要算什麼，例如每個月的費用加總。', '按一下圖上的某一塊，旁邊會列出是哪些資料。', '要放進簡報的話，按圖下面的「下載圖片」。'] },
    shared && { title: '每個月要交報告', point: guide('views'), steps: ['按「＋ 圖表、報告、日曆、更多」，選「報告」。', '按「＋ 放進數字、圖或清單」，挑要放哪些：費用加總、畫好的圖，或存好的清單。數字可以只算「這個月」，會一起列出上個月的。', '只要設定一次，之後每次打開都是最新的，「這個月」也會自己換到下個月。要交出去時按「列印或存成 PDF」。'] },
    shared && { title: '看工作排在哪幾天、有沒有撞到', point: guide('views'), steps: ['按「＋ 圖表、報告、日曆、更多」，選「時間軸」，挑開始與結束的日期。', '「每一列」選負責人，同一個人的事就排在一起，時間重疊的會用紅色標出來。', editable && !cards && '拖曳橫條可以改日期，拉兩端可以改長短；點一下改名稱與負責人，在空白處拖出一條就是新增。', editable && !cards && '按「標出先後、里程碑、大項」，可以標出哪件要等哪件、把小項收在大項底下，或看比原定計畫晚了幾天。'].filter(Boolean) },
    shared && { title: '在日曆上看哪天有什麼事', point: guide('views'), steps: ['按「＋ 圖表、報告、日曆、更多」，選「日曆」，挑日期的欄位。有開始和結束的，會畫成跨好幾天的長條。', editable && !cards && '點一件事可以修改，拖到別天就改日期。', table.can.insert && !cards && '滑鼠移到某一天會出現「＋」，按了就新增在那一天。', table.can.insert && cards && '點空白的日子，就新增在那一天。'].filter(Boolean) },
    editable && { title: '放照片', steps: [table.can.alter && '還沒有放照片的欄位時，按「＋ 新增欄位」，類型選「圖片」。', cards ? '點一下那張卡片，按「拍照或選圖片」，再按「儲存」。' : '點那一格的 ▾ 選檔案；也可以把圖片直接拖到格子上，或複製圖片後選格子按 Ctrl+V。', '點一下小圖就會放大。匯入有照片的 Excel 檔（.xlsx），照片會跟著放進同一筆。'].filter((s) => s !== false) },
    shared && { title: '用照片找東西', point: guide('views'), steps: ['先新增一個「圖片」欄位，把照片放進去；放網址也可以。', '按「＋ 圖表、報告、日曆、更多」，選「圖庫」，每一筆就會變成一張有照片的卡片。'] },
    shared && !cards && { title: '讓過期或重要的一眼看到', point: guide('mark'), steps: ['按「上色」，挑一個欄位和條件，例如截止日「已經過了」。', '挑顏色，再選只標那一格或標一整列。內容改了，顏色會自己跟著變。'] },
    shared && !cards && { title: '數字顯示成金額或百分比', steps: ['按欄位的名稱，選「顯示成金額、百分比…」。單選欄位在同一個地方可以換標籤的顏色，日期可以加上星期或改成民國年。', '只有顯示的樣子改變，資料本身不變，仍然可以加總。'] },
    { title: '帶回 Excel', point: guide('download'), steps: ['先用搜尋或篩選，留下需要的資料。', `按「下載 Excel 檔」${tucked}，下載的就是畫面上看到的內容。`] },
    { title: '印在紙上', point: guide('print'), steps: [`用篩選留下要印的人，再用「隱藏欄位」${tucked}拿掉不該印出來的內容，例如手機。`, `按${cards ? '同一個地方的' : ''}「列印」，只會印出表格，不會印出按鈕。`] },
    { title: '傳一筆給同事', steps: [cards ? '點一下那張卡片打開它。' : editable ? '按那一列最左邊的「打開」。' : '點一下那一列打開它。', '按上面的「複製這一筆的連結」，貼給同事。對方也要能使用這個資料庫，才打得開。'] },
    !editable && !!table?.primaryKey && { title: '看到有錯的資料', steps: [cards ? '點一下那張卡片打開它。' : '點一下那一列打開它。', '拉到最下面按「這筆有錯」，寫下哪裡不對。維護的人會看到；他處理好了，你再打開這一筆就知道。'] },
    !editable && {
      title: '想修改內容',
      steps: [database.access === 'view' ? '你的權限是「可以看」，所以不能修改。' : '你現在用的資料庫帳號不能修改這張表。', <>要更正內容，或需要修改的權限，請找管理者：<b>{database.manager}</b></>],
    },
  ]
  const edit: (Guide | false)[] = !table || !editable ? [] : [
    { title: '看今天要處理什麼', open: { action: 'todo', label: '打開「要處理的」' }, steps: [`${side}「要處理的」，所有表格快到期、漏填、同事回報的都在同一頁。`, '下面會列出和其他筆不一樣、可能打錯的，並說明原因。直接在那裡改，或按「這是對的」，以後就不再提。', '最下面是上次來之後別人改了什麼。'] },
    {
      title: '新增或修改一筆', point: table.can.insert ? guide('add') : '.grid, .cards',
      steps: cards ? [table.can.update && '點一下那張卡片，改好後按「儲存」。', table.can.insert && '要多一筆，按下面的「＋ 新增一筆」。'].filter(Boolean) : [table.can.update && '點一下格子直接打字，按 Enter 就存好了，不必另外存檔。', table.can.insert && '要多一筆，按上面的「＋ 新增一筆」，或在最下面空白的那一列打字。'].filter(Boolean),
    },
    table.can.update && table.can.delete && !cards && { title: '一次改好幾筆', steps: ['在最左邊勾選要改的那幾筆，可以先用搜尋或篩選找出來。', '按下面的「一起修改」，挑一個欄位，填上新的內容。數字可以一起調高幾成，日期可以一起往後移。'] },
    {
      title: '改錯了、刪錯了', point: guide('undo'),
      steps: [`按「復原」${cards ? tucked : '，或按 Ctrl+Z'}，可以一步一步退回。`,
        table.can.delete && table.restorable && '你刪除的資料 7 天內都救得回來：按表格名稱旁的「更多 ⋯」，選「最近刪除的資料」。別人刪除的，由對方自己或管理者救回。',
        `想知道是誰改的，${cards ? '點一下那張卡片' : '按那一列最左邊的「打開」'}，按上面的「誰改過、改回」。`].filter(Boolean),
    },
    !!table?.primaryKey && { title: '那天這張表寫的是什麼', point: '[aria-label=表格選項]', steps: ['按表格名稱旁的「更多 ⋯」，選「回看某一天的樣子」，再選日期。', '先列出和現在不一樣的，那天和現在的內容會排在一起；也能看後來刪除的，或那天的整張表。', '只能看，不會改到現在的資料。'] },
    shared && table.can.insert && { title: '請同事自己填', point: guide('views'), steps: ['按「＋ 圖表、報告、日曆、更多」，選「表單」，挑好要問哪些問題。有些題目只有部分的人要填，按那一題的「依答案決定」。', `按「請同事填寫」，把連結傳給同事。${database.owner ? '在同一個地方選誰可以填：只有受邀的同事，或登入就能填。' : '對方要先受邀，而且可以新增資料。'}`] },
    shared && !!table?.primaryKey && { title: '請每個人確認自己的資料', point: '[aria-label=表格選項]', steps: ['表格裡要有「人員」欄位，或名稱是 email 的欄位，才知道每一筆是誰的。', '按表格名稱旁的「更多 ⋯」，選「請每個人確認自己的資料」，再把連結貼到群組。', '每個人打開連結先看到自己那幾筆，按「都對」或寫下哪裡要改；你在同一個地方看得到誰還沒回覆。'] },
    shared && { title: '讓大家知道內容是最新的', point: '[aria-label=表格選項]', steps: ['按表格名稱旁的「更多 ⋯」，選「定期確認內容」，挑選多久一次、由誰負責。', `到期時${list}的「提醒」會請他再看一遍，沒問題就按「內容都對」。`, '來查的人在表格名稱旁看得到哪一天確認過。'] },
    !!table && !!doneText(table) && { title: '做完一次，排下一次', steps: [cards ? '點一下那張卡片打開它。' : '在最左邊勾選做完的那幾筆。', `按下面的「${doneText(table)}」，選隔多久，日期就會往後排。排錯了可以復原。`] },
    shared && !!table?.primaryKey && { title: '狀態改了，自動通知或接著下一步', point: '[aria-label=表格選項]', steps: ['按表格名稱旁的「更多 ⋯」，選「自動通知、自動新增」。', '選什麼情況，例如「狀態」是「完成」。', `勾選要通知誰，或要在哪張表新增一筆，每一欄填什麼會先幫你猜好。${database.owner ? '也可以通知其他系統。' : ''}`, `被通知的人在${list}的「提醒」看得到，按了就打開那一筆。`] },
    shared && { title: '快到期時提醒我', point: guide('remind'), steps: [`按「提醒」${tucked}，挑選日期欄位和幾天前要提醒。`, `之後打開 tabloom，${cards ? list : '左上角'}就會寫著有幾筆快到期。`, database.owner && '不想每天打開：在那個提醒的畫面按「自動送到 Teams」，工作天就會自動送到你選的頻道。'].filter(Boolean) },
    shared && database.owner && { title: '固定把報告送給同事', point: guide('views'), steps: ['打開一份報告，按上面的「定時送到 Teams 或 email」。還沒有報告的話，按「＋ 圖表、報告、日曆、更多」，選「報告」。', '選每週或每月、哪一天、幾點，再選 Teams 頻道或要寄給誰。下面看得到會送出什麼，只有摘要和連結。', '「要處理的」裡的每週整理也能這樣送：按「定時送出」。'] },
  ]
  const manage: (Guide | false)[] = [
    (canCreate || (editable && table.can.insert && table.can.update)) && {
      title: '把手上的清單放進來', open: canCreate ? { action: 'example', label: '用範例試一次' } : { action: 'paste', label: '打開「貼上資料」' },
      steps: ['在 Excel 或網頁選取整份清單，連同第一列的欄位名稱一起複製。', `${side}「＋ 貼上資料」貼上。`,
        `tabloom 會建議放進哪張表，並標出哪些是新的、哪些會修改。${canCreate ? '沒有合適的表就建立新表。' : ''}按下寫入之前都不會改到資料。`,
        canCreate && database.owner && '建立新表時會列出誰看得到，不想給誰看就先取消勾選。'].filter(Boolean),
    },
    canCreate && {
      title: '還沒有清單：從範本開始', open: { action: 'templates', label: '挑一個範本' },
      steps: [`${side}「＋ 從範本開始」，挑一個和你要管的事最像的，例如設備借用、客戶、預算。`, '裡面已經放好編造的範例，看板、日曆、提醒和報告都打得開，可以隨便改。', '看完按表格上方的「看完了，換成自己的」，範例會一次清掉，欄位和畫面都留著。'],
    },
    editable && table.can.insert && table.fields.some((f) => f.kind === 'date') && {
      title: '值日、輪班：接著往下排',
      steps: ['打開那張表，按表格名稱旁的「更多 ⋯」，選「照順序接著往下排」。', 'tabloom 會看出多久一次、誰接著誰，填再排幾次就好；要換人或對調，在預覽上直接改。', `已經排好的，${cards ? '勾選兩張卡片' : '在最左邊勾選兩筆'}，按下面的「對調」。`],
    },
    editable && table.can.update && {
      title: '盤點、點名：核對一份名單', steps: ['把掃到的編號或簽到的名字複製起來，一行一個。', '打開那張表，按表格名稱旁的「更多 ⋯」，選「拿一份名單來核對」，貼上。', 'tabloom 會列出誰在名單上、誰不在，按「標記」就一次寫好，並先只列出不在名單上的。'],
    },
    canCreate && {
      title: '從頭建立一張表', open: { action: 'newTable', label: '新增表格' },
      steps: [`${side}「＋ 新增表格」，寫下每一筆要記錄哪些內容，例如品名、借用人、借出日期。`, '已經有 Excel 檔的話，改按「＋ 匯入 Excel 或 CSV」比較快。'],
    },
    !!table?.can.alter && {
      title: '多記一項內容', point: guide('add-field'),
      steps: [`按${cards ? '資料最下面' : '表格右邊'}的「＋ 新增欄位」，取個名稱、選好類型。`, '類型選「單選」，之後就用挑的，不會打錯；也可以從另一張表挑選，或自動計算：表裡有數量、單價（在另一張表也可以），名稱打「金額」就會算好。原本打字的欄位也能改成從另一張表挑選。', `之後要改，${cards ? '先按下面的「改看表格」，再' : ''}按欄位的名稱，選「改名稱、類型或選項」。`],
    },
    !!table?.can.alter && database.owner && !!table.primaryKey && {
      title: '重要的內容要先問過才能改', point: '[aria-label=表格選項]',
      steps: ['按表格名稱旁的「更多 ⋯」，選「修改要先經過同意」，挑哪幾欄、誰可以同意。', `同事改了會先送出，表上維持原本的內容。${side}「要處理的」，按「同意」才會換，或寫下原因退回。`],
    },
    !!table && {
      title: '看表格怎麼連在一起', open: { action: 'relations', label: '打開關係圖' },
      steps: [`${cards ? '按左上角的「☰ 所有表格」，再按' : '按左上角'}資料庫名稱旁的「⋯」，選「表格之間的關係」，看每張表記了什麼、和誰連在一起。`,
        table.can.alter && '按「＋ 連起兩張表」，之後就能從另一張表挑選，不必重打。',
        canCreate && table.can.alter && '同樣的內容一直重複時，按表格名稱旁的「更多 ⋯」，選「拆成另一張表」，以後只要改一次。'].filter(Boolean),
    },
    database.owner && {
      title: '讓同事一起用', open: { action: 'members', label: '邀請同事' },
      steps: [<>輸入同事的 email，選對方可以做什麼：<ul>
        <li><b>可以看</b>：只查資料。大部分的人選這個就夠。</li>
        <li><b>可以改</b>：一起新增、修改和刪除資料。</li>
        <li><b>可以改，也能建立新表</b>：還能放進自己的清單，並管理自己建立的表。</li>
      </ul></>, '把產生的連結傳給對方。之後隨時能換權限，也能藏起某些表，或只給用到某一天。', '要給整個部門時選「整個部門或群組」，之後有人加入或離開，看不看得到會自己跟著變。', '還不能看的同事打開你給的連結就能申請，這裡會出現數字，按同意就好。'],
    },
    {
      title: '讓我的 AI 助理查資料、幫忙改', open: { action: 'myKeys', label: '打開「讓我的 AI 幫忙」' },
      steps: ['勾選它可以做什麼、可以用哪些表格，建立金鑰，再貼到 AI 助理的設定。它看得到、改得到的不會超過你自己。', `一次改很多筆時，${list}的「提醒」會請你先看過，勾起來的才會寫入，內容不對可以當場改。`, '把信件或會議紀錄交給它時，每一筆下面會附上原文，它用到的數字會標出來；不確定的排在最上面，信裡沒有處理到的句子也會列出來。', '請它「查一下要處理的」：它會到其他表格與備註找依據，建議寫在「要處理的」每一項下面，由你決定。', '整批都不算時，到「我的 AI 做了什麼」一起復原。'],
    },
    database.owner && {
      title: '讓公用的系統或 AI 讀資料', open: { action: 'accounts', label: '建立金鑰' },
      steps: ['選「AI 助理或其他系統」，勾選它看得到哪些表格。', '把金鑰交給管理那個 AI 助理或系統的人。它只能查，讀到的就是這裡最新的資料，不必另外匯出。',
        `名稱看不出意思的欄位，按${cards ? '表格名稱旁的「更多 ⋯」' : '那一欄的名稱'}，選「寫說明」，AI 才不會猜錯。`],
    },
    database.owner && { title: '不再需要這整份資料', open: { action: 'about', label: '關於這個資料庫' }, steps: ['先按「停用」：大家還看得到，但不能改，還要用的人可以告訴你。', '過了期限沒有人要用，再「封存」，就打不開了。資料一直都在，隨時可以恢復。', '真的不要了，封存一段時間後才能刪除。系統只會提醒你，不會自動停用或刪除。'] },
    admin && { title: '看每個資料庫由誰負責、有沒有問題', open: { action: 'platform', label: '打開「平台總覽」' }, steps: ['每個資料庫的負責人、大小、多久沒人用，以及要處理的事都在同一頁，要先處理的排在最前面。', '按「複製訊息」，貼給負責人就好。', '這裡看不到表格的內容；停用與刪除由負責人決定。'] },
    admin && { title: '同事忘記密碼', open: { action: 'users', label: '打開「使用者」' }, steps: [`${cards ? '按左上角的「☰ 所有表格」，在最下面的' : '在左下角的'}「使用者」輸入對方的 email，按「產生連結」。`, '把連結傳給對方，重新設定密碼。'] },
  ]
  const kept = (list: (Guide | false)[]) => list.filter((g) => g !== false)
  const groups = [{ title: '查資料', list: kept(find) }, { title: '修改資料', list: kept(edit) }]
  const managing = { title: canCreate || database.owner ? '建立與分享' : '放進資料', list: kept(manage) }
  // 能建立表格的人先看怎麼開始，其他人先看怎麼查。
  return (canCreate ? [managing, ...groups] : [...groups, managing]).filter((g) => g.list.length)
}

/** 放在畫面旁邊，才能一邊看說明一邊做。 */
export function Help({ small, onExpand, onPoint, onOpen, onClose, ...who }: Omit<Parameters<typeof guides>[0], 'cards'> & {
  /** 手機上縮在畫面下面，只留正在看的步驟。 */
  small: boolean; onExpand: () => void
  onPoint: (selector: string) => void; onOpen: (action: HelpAction) => void; onClose: () => void
}) {
  const cards = useCards()
  return (
    <aside className="help" data-small={small} aria-label="怎麼用">
      <header><h2>想做什麼？</h2><button className="link help-more" onClick={onExpand}>看其他說明</button><button className="icon" aria-label="關閉說明" onClick={onClose}>✕</button></header>
      {guides({ ...who, cards }).map((group, g) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.list.map(({ title, steps, point, open }, i) => (
            <details key={title} name="guide" open={g + i === 0 || undefined}>
              <summary>{title}</summary>
              <ol>{steps.map((s, j) => <li key={j}>{s}</li>)}</ol>
              {point && <button onClick={() => onPoint(point)}>在畫面上指給我看</button>}
              {open && <button onClick={() => onOpen(open.action)}>{open.label}</button>}
            </details>
          ))}
        </section>
      ))}
    </aside>
  )
}

/** 標出畫面上的按鈕；剛換畫面時還沒出現，所以等一下再找。 */
export function pointAt(selector: string) {
  document.querySelector('[data-pointed]')?.removeAttribute('data-pointed')
  const until = Date.now() + 3000
  const find = () => {
    const target = document.querySelector(selector)
    if (!target) return void (Date.now() < until && setTimeout(find, 50))
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    target.setAttribute('data-pointed', '')
    const stop = () => { target.removeAttribute('data-pointed'); removeEventListener('pointerdown', stop); clearTimeout(timer) }
    const timer = setTimeout(stop, 6000)
    addEventListener('pointerdown', stop)
  }
  setTimeout(find)
}
