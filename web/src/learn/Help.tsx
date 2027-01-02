import { EXPERT, SAME_ACCESS, hosted } from '../platform/hosted.ts'
import { PRACTISED, type Chapter, type TourProgress } from '../../../shared/learn/tour.ts'
import { Brief, Hint, isComposing } from '../ui/ui.tsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { enter } from '../ui/focus.ts'
import { doneText } from '../row/next.ts'
import { useCards, usePhone } from '../ui/phone.ts'
import { canArrange, canGate, canKeep, type Database, type Table, type ViewKind } from '../../../shared/types.ts'

export type HelpAction = 'find' | 'todo' | 'ask' | 'paste' | 'example' | 'newTable' | 'import' | 'templates' | 'members' | 'accounts' | 'display' | 'myKeys' | 'programs' | 'users' | 'groups' | 'relations' | 'about' | 'platform' | 'org' | 'access' | 'links' | 'skills'

interface Guide {
  title: string
  /** 找說明時也算符合的說法。 */
  also?: string
  steps: ReactNode[]
  /** 按鈕在畫面上的位置，用 CSS 選擇器表示；有好幾個時指第一個找得到的。 */
  point?: string | string[]
  /** 直接打開那個功能。 */
  open?: { action: HelpAction; label: string }
}

/** 大多和 Excel 一樣。改了 Grid.tsx 的按鍵，這裡也要改。 */
const KEYS: [string[], string][] = [
  [['← ↑ ↓ →'], '直接打字後按，存好並移到那一格'],
  [['F2'], '改原本的內容，方向鍵在字裡面移'],
  [['Tab', 'Enter'], '往右填、往下填；Enter 會回到開始的那一欄'],
  [['Alt+↓', 'Alt+↑'], '打開選項的清單、欄名的選單'],
  [['空白鍵'], '打開整筆資料；勾選的格子是打勾'],
  [['Shift+空白鍵'], '勾選這一列；先按 Shift+↓ 選好幾列，就一起勾'],
  [['Ctrl+;'], '在日期的格子填今天'],
  [['Ctrl+D'], '選好幾格，用最上面那一列往下填滿'],
  [['Ctrl+Enter'], '選好幾格再打字，全部填一樣的'],
  [['Home', 'End'], '到最左、最右；加 Ctrl 到最上面、最下面'],
  [['PageUp', 'PageDown'], '一次翻一個畫面'],
  [['Ctrl+Z', 'Ctrl+Y'], '復原、重做'],
  [['Ctrl+H'], '尋找與取代'],
]

const guide = (at: string) => `[data-guide~=${at}]`

/** 只列出這個人在這張表真的做得到的事；做不到的說明要找誰。 */
function guides({ database, table, view, canCreate, admin, cards, phone }: { database: Database; table?: Table; /** 正在看哪一種畫面。 */ view?: ViewKind; canCreate: boolean; admin: boolean; /** 手機上一筆一張卡片。 */ cards: boolean; /** 手機大小的畫面，左邊沒有清單；改看表格時也一樣。 */ phone: boolean }) {
  const shared = !!table && canArrange(table)
  // 手機上左邊的清單平常收著。
  const side = phone ? '按下面的「所有表格」，再按' : '按左邊的'
  const below = phone ? '按下面的「所有表格」，再按最下面的' : '按左下角的'
  const list = phone ? '「所有表格」裡' : '左邊'
  // 手機上不常用的按鈕也收著。
  const boxed = phone ? '（收在「排序、分組…」裡）' : '（在最右邊寫著「下載」的那顆按鈕裡）'
  const tucked = phone ? '（收在「排序、分組…」裡）' : ''
  const editable = !!table && (table.can.insert || table.can.update)
  // 圖庫和看板是一張一張的卡片；報告、日曆這些沒有「打開」，要回到表格。
  const row = cards || view === 'gallery' || view === 'kanban' ? '點一下那張卡片打開它。' : `${view && view !== 'grid' ? '先按上面的「全部資料」，再' : ''}${editable ? '按那一列最左邊的「打開」' : '點一下那一列打開它'}。`
  const pictured = table?.fields.find((f) => f.kind === 'image')?.name ?? null
  const filed = table?.fields.find((f) => f.kind === 'file')?.name ?? null
  // 這個人改的要先經過同意。
  const held = !!table?.gate?.holds
  const asks = held ? table.fields.filter((f) => !f.readonly && canGate(f) && table.gate!.fields.includes(f.name)) : []
  // 例子用這張表真的有的內容，照著打就有結果。
  const choice = table?.fields.find((f) => f.kind === 'select' && f.options?.length)
  const state = table?.fields.find((f) => f.kind === 'select' && f.options?.length && /狀態|進度|階段/.test(f.name)) ?? choice
  const amount = table?.fields.find((f) => f.kind === 'number' && !f.primaryKey)
  const examples = !table ? [] : [choice ? `${choice.name}是${choice.options![0]}的${table.name}有哪些？` : `${table.name}總共幾筆？`, choice && amount && `每個${choice.name}的${amount.name}加起來各是多少？`].filter((e) => typeof e === 'string')
  const find: (Guide | false)[] = !table ? [] : [
    { title: '想看一張還看不到的表', also: '申請 權限 沒有權限', open: { action: 'find', label: '找所有表格' }, steps: [`${side}「找所有表格」，打那張表的名稱。`, '下面寫著「你還看不到內容」時，按「申請看這張表」。負責的人同意後，它就會出現在你的清單裡。'] },
    { title: '不知道在哪張表', open: { action: 'find', label: '找所有表格' }, steps: [`${side}「找所有表格」，打人名、編號、電話或表格名稱，會一次找遍你看得到的每張表；還沒開放給你的，會說有這張、找誰開放。`, '字聽錯或打錯也沒關係，沒有一模一樣的時候會列出很像的。', '按結果就打開那一筆；按瀏覽器的「上一頁」回到剛才的結果。', `常常要看的，打開後按「☆ 釘選」，就會一直留在${list}；最近看過的在這一頁，還沒打字時會列出來。`] },
    {
      title: '找一筆資料', also: '分機 電話 查詢 搜尋', point: '.search',
      steps: ['在「搜尋這張表」打幾個字，不必打完整。', '找到太多時，用空格隔開幾個詞，例如「採購 陳」；超過 20 筆時，上面還會列出可以按的條件。', cards ? '點一下那張卡片，看完整的內容。' : editable ? '按那一列最左邊的「打開」，看完整的內容。' : '點一下那一列，看完整的內容。'],
    },
    EXPERT ? { title: '用一句話問', also: 'AI 助手 專家', open: { action: 'myKeys', label: SAME_ACCESS ? '看它查過哪些表，或關掉' : '選哪些表給它查' }, steps: [SAME_ACCESS ? '它看得到的和你一樣，不用另外設定。' : '第一次先選它可以查哪些表格。沒有選的表，它會說查不到。', `按畫面右下角的圓鈕，問「${EXPERT}」，例如「${examples[0]}」。`, '它看不到你的畫面，說出是哪張表會更準。', '回答裡的連結，按了就打開那幾筆，要改就在表格上改；它自己不會改資料。'] }
      : { title: '用一句話問', also: '常問 首頁', open: { action: 'ask', label: '打開「問問看」' }, steps: [`${side}「問問看」，像問同事一樣打出需求，例如「${examples[0]}」。`, '上面會列出它用了哪些條件，不對的按一下就拿掉；沒有用到的內容也會說出來。', `也可以問數字，說出是哪張表就更準${examples[1] ? `，例如「${examples[1]}」` : ''}。`, '常常要問的，按答案上面的「☆ 常問這題，存起來」，就會放在首頁，下次按一下就用最新的資料再答一次。'] },
    table.can.alter && { title: '同一件事大家的說法不一樣', also: '也叫 別名 同義', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「寫說明」。', '在那一欄的格子寫下「也叫：」，例如「已下單也叫：成交、接單」。', `之後問「${EXPERT ?? '問問看'}」時，用哪一種說法都聽得懂。`] },
    {
      title: '只看其中一部分', point: guide('filter'),
      steps: [`按「篩選」${cards ? '' : '（或按欄位的名稱）'}，挑一個欄位和條件${choice ? `，例如${choice.name}是「${choice.options![0]}」` : ''}。`, shared ? '這時只有你的畫面會變。常常要看的話，按「把這個畫面存起來」取個名字，之後大家都能一點就看到。' : '只有你的畫面會變，不會影響別人。'],
    },
    { title: '看每一類有幾筆', point: guide('group'), steps: [`按「分組」${tucked}，挑一個欄位${choice ? `，例如${choice.name}` : ''}。`, '只想看數字的話，再勾選「只看每組的筆數與合計」。'] },
    shared && { title: '畫成圖給主管看', point: guide('views'), steps: ['按「＋ 圖表、日曆…」，選「圖表」，挑依哪個欄位分類、要算什麼，例如每個月的費用加總。', `按一下圖上的某一塊，${phone ? '圖的下面' : '旁邊'}會列出是哪些資料。`, '要放進簡報的話，按圖下面的「下載」，選「下載圖片」。', '只是自己想看的，建立時勾選「先只給我自己看」。'] },
    editable && shared && { title: '知道圖上哪些內容可以改', also: '看板 日曆 甘特圖 欄位 只能看', point: guide('views'), steps: ['打開看板、日曆、時間軸或圖表，按圖下面的「哪些能改」；手機的時間軸要先按「其他工具」。', `有握把的，在圖上${phone ? '按住再拖（時間軸是先點一下橫條）' : '拖'}就能改；沒有的，點開再改。`, '有鎖頭的是自動算出來的，要改它用到的欄位。', table.can.alter && '「建議加上」是這種畫面常用的欄位，按一下就加到這張表，大家都看得到。'] },
    shared && { title: '每個月要交報告', point: [guide('paper'), guide('views')], steps: ['按「＋ 圖表、日曆…」，選「報告」。', `按「＋ ${phone ? '放進圖或清單' : '放進數字、圖或清單'}」，挑要放哪些：費用加總、畫好的圖，或存好的清單。數字可以只算「這個月」，會一起列出上個月的。`, '只要設定一次，之後每次打開都是最新的，「這個月」也會自己換到下個月。要交出去時按「列印或存成 PDF」。'] },
    shared && editable && database.owner && { title: '固定把報告送給同事', also: '寄信 定時 每週', point: [guide('deliver'), guide('views')], steps: [`打開一份報告，按報告上面的${phone ? '「其他工具」，再按' : ''}「定時送到 Teams 或 email」。還沒有報告的話，先照「每個月要交報告」做一份。`, '選每週或每月、哪一天、幾點，再選 Teams 頻道或要寄給誰。下面看得到會送出什麼，只有摘要和連結。', '之後要停，在同一個地方按「修改或停止」。', '「要處理的」裡的每週整理也能這樣送：按「定時送出」。'] },
    shared && { title: '把好幾張表的內容放在一起看', also: '跨表 合併', point: guide('views'), steps: ['先打開要當主角的那張表：之後一列就是它的一筆。', '按「＋ 圖表、日曆…」，選「跨表畫面」。按「▸」打開連過去的表，勾選要一起看的欄位。', '內容永遠是最新的，不會另外存一份；可以篩選、分組，也能下載 Excel 檔。', table.can.alter ? '找不到要的那張表，是兩張表還沒連起來，照「看表格怎麼連在一起」那一則連。' : '找不到要的那張表，是兩張表還沒連起來，請告訴管理者。'] },
    shared && { title: '看工作排在哪幾天、有沒有撞到', point: guide('views'), steps: ['按「＋ 圖表、日曆…」，選「時間軸（甘特圖）」，挑開始與結束的日期。', `${phone ? '「每一列」' : '按「設定」，「每一列」'}選負責人那一欄，同一個人的事就排在一起，時間重疊的會用紅色標出來。`, editable && !cards && '拖曳橫條可以改日期，拉兩端可以改長短；點一下改名稱與負責人，在空白處拖出一條就是新增。滑到橫條上，從兩端的圓點拉到另一條就接起來；滑到線上按「刪線」。', editable && !cards && '按「能做什麼」，一件一件試。', editable && phone && '點一條橫條，拖中間改日期，拖兩端的圓圈改長短；沒點的時候滑過去只是捲動。', table.can.alter && !cards && `按${phone ? '「其他工具」，再按' : '「設定」裡的'}「標出負責人、先後、里程碑」，可以標出哪件要等哪件、把小項收在大項底下，或看比原定計畫晚了幾天。`].filter(Boolean) },
    shared && { title: '像 Excel 寬表那樣填', also: '寬表 橫著排 月份 排班 班表', point: guide('views'), steps: ['按「＋ 圖表、日曆…」，選「寬表」，挑哪一欄直著排、哪一欄橫著排、格子裡放什麼。', editable && '直接在格子裡打字，也能從 Excel 貼上一整塊；每一格存成一筆，清空就拿掉。', '同一張表可以排出好幾種寬表，之後按「怎麼排」再改。', '排班、借用這種「誰在哪一天」的，改成「一筆一塊，拖著換」。'].filter(Boolean) as string[] },
    shared && { title: '在日曆上看哪天有什麼事', point: guide('views'), steps: ['按「＋ 圖表、日曆…」，選「日曆」，挑日期的欄位。有開始和結束的，會畫成跨好幾天的長條。', editable && !cards && '點一件事可以修改，拖到別天就改日期。', table.can.insert && !cards && '滑鼠移到某一天會出現「＋」，按了就新增在那一天。', table.can.insert && cards && '點空白的日子，就新增在那一天。'].filter(Boolean) },
    editable && (pictured !== null || table.can.alter) && { title: '放照片', also: '圖片 拍照 上傳', ...(!pictured && { point: guide('add-field') }), steps: [!pictured && `這張表還沒有放照片的欄位：按${cards ? '資料最下面' : '表格右邊'}的「＋ 新增欄位」，類型選「圖片」。`, cards ? '點一下那張卡片，按「拍照或選圖片」，再按「儲存」。' : phone ? `點那一筆${pictured ? `「${pictured}」` : ''}那一格的 ▾，拍照或選圖片。` : `點那一筆${pictured ? `「${pictured}」` : ''}那一格的 ▾，再按「選圖片」；也可以把圖片直接拖到格子上，或複製圖片後選格子按 Ctrl+V。`, `${cards ? '打開那一筆，' : ''}點一下小圖就會放大。匯入有照片的 Excel 檔（.xlsx），照片會跟著放進同一筆。`].filter((s) => s !== false) },
    editable && (filed !== null || table.can.alter) && { title: '附上規格書、合約這些檔案', also: '檔案 附件 PDF', ...(filed === null && { point: guide('add-field') }), steps: [filed === null && `這張表還沒有放檔案的欄位：按${cards ? '資料最下面' : '表格右邊'}的「＋ 新增欄位」，類型選「附件」。`, cards ? '點一下那張卡片，按「選檔案」，再按「儲存」。' : `點那一筆${filed ? `「${filed}」` : ''}那一格的 ▾ 選檔案，或把檔案直接拖到格子上；一格可以放好幾個，一個最多 20 MB。`, '點檔名就會下載。在搜尋的地方打檔名，也找得到是哪一筆。'].filter((s) => s !== false) },
    shared && { title: '用照片找東西', also: '圖庫', point: guide('views'), steps: [!pictured && (table.can.alter ? '先新增一個「圖片」欄位，把照片放進去；放網址也可以。' : '這張表要有放照片或圖片網址的欄位；沒有的話，請管理者新增。'), '按「＋ 圖表、日曆…」，選「圖庫」，每一筆就會變成一張有照片的卡片。', '看不到照片時，可能是選到還沒放照片的欄位：在圖庫上面換一欄就好。'].filter((s) => s !== false) },
    shared && !cards && { title: '讓過期或重要的一眼看到', point: guide('mark'), steps: [`按「上色」${boxed}，挑一個欄位和條件，例如截止日「已經過了」。`, '挑顏色，再選只標那一格或標一整列。內容改了，顏色會自己跟著變。'] },
    shared && !cards && { title: '數字顯示成金額或百分比', steps: ['在表格上按欄位的名稱：數字選「顯示成金額、百分比…」，單選選「標籤的顏色」，日期選「日期的寫法」，可以加上星期或改成民國年。', '只有顯示的樣子改變，資料本身不變，仍然可以加總。'] },
    { title: '帶回 Excel', point: guide('download'), steps: ['先用搜尋或篩選，留下需要的資料。', `按「下載 Excel 檔」${boxed}，篩選過的會寫成「下載這幾筆」。下載的就是畫面上看到的內容。`, '檔案最後多一頁「來源」，寫著哪天下載、照什麼條件、由誰負責，轉給別人也知道要問誰。改完再匯入時不會算進去。'] },
    { title: '印在紙上', point: guide('print'), steps: [`用篩選留下要印的人，再用「隱藏欄位」${boxed}拿掉不該印出來的內容，例如手機。`, `按${cards ? '同一個地方的' : ''}「列印」${cards ? '' : boxed}，只會印出表格，不會印出按鈕。`] },
    !!table && { title: '表格太多，清單很長', also: '釘選 分組 收合 排序', steps: [phone ? '按「更多」裡的「看關係圖」，看它和哪幾張表有關。' : '畫面最下面的「關聯」寫著它和哪幾張表有關，按了就過去。', `${phone ? '按下面的「所有表格」，再按' : '在左邊移到'}表格名稱右邊的「⋯」，再按「釘選到最上面」，只有你的畫面會變。`, ...(canArrange(table) ? ['同一個地方也能收進一組，例如「業務」，大家看到的都一樣。'] : [])] },
    { title: '字太小、畫面太亮', also: '深色 顏色 主題 節慶 過年 聖誕', open: { action: 'display', label: '打開「顯示方式」' }, steps: [`${below}你的 email，再按「顯示方式」，挑字的大小、深色、寬鬆或緊湊，以及主題色，一按就看到結果。`, '過年過節會自動換上應景的圖；不想看到的話，同一個地方的「節慶佈置」選「不要」。', '只改你自己看到的畫面，換一台電腦或手機登入也一樣。'] },
    phone && !!table && { title: '像電腦一樣，一列一列看', also: '卡片 表格', steps: ['手機上一筆是一張卡片。按「其他工具」裡的「改看表格」，就會變成一列一列的，往右滑看其他欄。', '再按「改看卡片」就換回來。'] },
    { title: '傳一筆給同事', steps: [row, '按上面的「複製這一筆的連結」，貼給同事。對方也要能使用這個資料庫，才打得開。'] },
    !!table?.primaryKey && { title: '在一筆資料上和同事討論', also: '回覆 刪除留言', steps: [row, '拉到下面的「留言」，寫下要說的。輸入 @ 再挑一位同事，他打開 tabloom 就會看到提醒。', '別人說的，按那則下面的「回覆」；自己寫錯的，按「刪除」再重寫，刪了就沒有了。', '挑得到的，都是看得到這一筆的同事。他看不到某些欄位時，送出前會提醒你別把那些內容寫進去。'] },
    !!table && !canKeep(table) && { title: '找不到要的資料', also: '少了 沒有 漏了 補上', steps: ['先用搜尋找，找不到時會出現「找不到要的？告訴負責的人」。', '寫上少了什麼再送出，不會寫是誰說的。維護的人會在「要處理的」看到。'] },
    !editable && !!table?.primaryKey && { title: '看到有錯的資料', steps: [row, '按最下面的「這筆有錯」，按不對的那一欄，直接填對的；填不了的用文字說。再按「告訴維護的人」。', '維護的人同意後，表上才會改。改好了，或他決定不改，提醒裡都會告訴你。'] },
    !editable && {
      title: '想修改內容',
      steps: [database.access === 'view' ? '你的權限是「可以看」，所以不能修改。' : '你現在用的資料庫帳號不能修改這張表。', table?.primaryKey ? '只是有一筆寫錯了：打開那一筆，按最下面的「這筆有錯」，請維護的人改。' : '', <>需要修改的權限，請找管理者：<b>{database.manager}</b></>].filter(Boolean),
    },
  ]
  // 平常不用，只是收到連結要填、要確認的人，打開說明先看到這兩則。
  const asked: (Guide | false)[] = database.owner ? [] : [
    { title: '收到連結，請我填資料', steps: ['打開連結就是表單，填好按「送出」。', editable ? '填錯了，馬上按「填錯了，收回重填」。離開以後才發現，就到那張表，按上面的「全部資料」，找到那一筆直接改。' : '送出後自己改不了，填錯了請告訴給你連結的人。日期寫上年份，送出前再看一次。'] },
    { title: '收到連結，請我確認自己的資料', steps: ['打開連結，會列出你的那幾筆；沒有自動跳出來的話，按上面的「看我的資料」。', '都沒錯就按「都對」；有錯就按「有要改的」，寫下正確的內容再送出，維護的人確認後才會改進表裡。', `連結找不到了：首頁的「要你做的」和${list}的「要處理的」，也會寫著請確認你的資料。`] },
  ]
  const edit: (Guide | false)[] = !table || !editable ? [] : [
    { title: '看今天要處理什麼', also: '過期 到期 待辦', open: { action: 'todo', label: '打開「要處理的」' }, steps: [`${side}「要處理的」，所有表格漏填、同事回報、等同意的都在同一頁。`, '寫著「有同事找不到」或「有同事用 AI 查不到」的，是大家在找、但表裡沒有的資料，不會寫是誰問的。補好或不用補，都按「不用再列」。', '同事說哪一筆有錯、也填了對的內容時，按「照這樣改」就改好；不用改的按「不改」，寫下原因，他會看到。', '快到期、過期的，要先照「快到期時提醒我」設定過才會列出來。', '有和其他筆不一樣、可能打錯的，會列在下面並說明原因。直接在那裡改，或按「這是對的」，以後就不再提。', '最下面是上次來之後別人改了什麼。'] },
    held && {
      title: '改了卻寫著「等同意」', also: '審核 核准 收回 退回 沒有變', open: { action: 'todo', label: '看我送出的' },
      steps: [`這張表的${[asks.length > 0 && (asks.length > 3 ? '好幾欄' : asks.map((f) => `「${f.name}」`).join('')), table.gate!.add && '新增', table.gate!.del && '刪除'].filter(Boolean).join('、')}要負責人同意才會生效。送出後，大家看到的還是原本的內容。`, `${side}「要處理的」，在「你送出的」看得到同意了沒；被退回的會寫原因。`, '送錯了，在那裡按「收回」。「復原」只能退回已經存好的，收不回等同意的。'],
    },
    {
      title: '新增或修改一筆', point: table.can.insert ? guide('add') : '.grid, .cards',
      steps: cards ? [table.can.update && '點一下那張卡片，改好後按「儲存」。', table.can.insert && '要多一筆，按右下角的「＋」。'].filter(Boolean) : [table.can.update && `點一下格子直接打字，按 Enter 就存好了，不必另外存檔。${held ? '寫著「等同意」的還沒有生效。' : ''}`, table.can.insert && '要多一筆，按上面的「＋ 新增一筆」，或在最下面空白的那一列打字。'].filter(Boolean),
    },
    !phone && !cards && { title: '用鍵盤填得更快', also: 'Excel 快速鍵 熱鍵 方向鍵 Ctrl', steps: KEYS.map(([keys, what]) => <>{keys.map((k) => <kbd key={k}>{k}</kbd>)} {what}</>) },
    table.can.update && table.can.delete && { title: '一次改好幾筆', also: '勾選 全選 框選 多選', steps: [cards ? '先用搜尋或篩選找出來，長按一筆再往下滑，一路勾過去。也可以按「選取」，一筆一筆勾。' : '先用搜尋或篩選找出來，再按住最左邊往下拖，一路勾過去。也可以點第一筆，按著 Shift 點最後一筆。', '大部分都要改的話，先全選，再取消不要的幾筆。', '按下面的「一起修改」，挑一個欄位，填上新的內容。數字可以一起調高幾成，日期可以一起往後移。'] },
    {
      title: '改錯了、刪錯了', point: guide('undo'),
      steps: [`按「復原」${phone ? tucked : '，或按 Ctrl+Z'}，可以一步一步退回。`,
        table.can.delete && table.restorable && '你刪除的資料 7 天內都救得回來：按右上角的「更多 ⋯」，選「最近刪除的資料」。別人刪除的，由對方自己、這張表的負責人或管理者救回。',
        `想知道是誰改的，${cards ? '點一下那張卡片' : '按那一列最左邊的「打開」'}，按上面的「誰改過、改回」。`].filter(Boolean),
    },
    !!table?.primaryKey && { title: '那天這張表寫的是什麼', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「回看某一天的樣子」，再選日期。', '先列出和現在不一樣的，那天和現在的內容會排在一起；也能看後來刪除的，或那天的整張表。', '只能看，不會改到現在的資料。'] },
    shared && table.can.insert && { title: '請同事自己填', also: '問卷 登記', point: [guide('share-form'), guide('views')], steps: ['按「＋ 圖表、日曆…」，選「表單」，挑好要問哪些問題。有些題目只有部分的人要填，按那一題的「依答案決定」。', `按「請同事填寫」，把連結傳給同事。${database.owner ? '在同一個地方選誰可以填：只有受邀的同事（也看得到、改得到整張表），或有帳號的人登入就能填（看不到別人填的）。' : '對方要先受邀，而且可以新增資料。'}`] },
    shared && !!table?.primaryKey && { title: '請每個人確認自己的資料', point: '[aria-label=表格選項]', steps: [`表格裡要有「人員」欄位，或名稱是 email 的欄位，才知道每一筆是誰的。${table.can.alter ? '' : '沒有的話，請管理者新增。'}還沒受邀的人打不開，要先邀請。`, '按右上角的「更多 ⋯」，選「請每個人確認自己的資料」，再把連結貼到群組。', '每個人打開連結，按「看我的資料」就看到自己那幾筆，按「都對」或寫下哪裡要改。', '在同一個地方看得到誰還沒回覆、哪些要改。都處理好再按「結束這次確認」，這次的回覆會清掉。'] },
    !!table && canKeep(table) && { title: '看有多少人在用我的資料', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「大家在用你的資料」，每張表最近大概有多少人看都在這裡。', '只有大概的人數和部門，不會列出是誰。看的人不多時不寫人數。'] },
    editable && canKeep(table) && { title: '接手別人的表', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「看懂這張表」：誰在用、多久更新一次、固定要做的事、還沒處理的，都在同一頁。', `負責的人離開後，管理者會在${list}的「要處理的」看到哪些表要換人；建議的是最近最常改的人，按下才會換。`] },
    shared && { title: '讓大家知道內容是最新的', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「負責人與定期確認」，挑選由誰負責、多久一次；很少改的表選「不用」。', `到期時${list}的「要處理的」會請他再看一遍，沒問題就按「內容都對」。`, '表格名稱旁邊寫著誰負責、多久前更新、哪一天確認過。', '以前常常更新、突然停下來的表，會問負責的人一次；按「很少改，不用再問」就不會再問。'] },
    shared && { title: '告訴大家這張表先別用', also: '告示 盤點 整理中 定案 公告', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「在表上貼告示」。', '挑一種說法或自己寫，選貼到哪一天。過了那天會自動拿掉。', `打開這張表、用它做的報告，或用「${EXPERT ?? '問問看'}」查到它的人都看得到；用金鑰查資料的 AI 也會收到。`] },
    !!table && !!doneText(table) && { title: '做完一次，排下一次', steps: [row, `按下面的「${doneText(table)}」，選隔多久，日期就會往後排。排錯了可以復原。`, `好幾筆一起排：先照「快到期時提醒我」設定好，再到${list}的「要處理的」打開它，勾選後按「…排下一次」。`] },
    shared && !!table?.primaryKey && { title: '狀態改了，自動通知或接著下一步', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「自動通知、自動新增」。', `選什麼情況${state ? `，例如「${state.name}」是「${state.options!.at(-1)}」` : ''}。`, `勾選要通知誰，或要在哪張表新增一筆，每一欄填什麼會先幫你猜好。${database.owner ? '也可以通知其他系統。' : ''}`, `被通知的人在${list}的「要處理的」看得到，按了就打開那一筆。`, '要改、暫停或刪除，從同一個地方打開。'] },
    !!table?.primaryKey && { title: '別人改了資料就通知我', also: '訂閱 變更 寄信', ...((shared || editable) && { point: '[aria-label=表格選項]' }), steps: [`打開那張表，按${shared || editable ? '右上角的「更多 ⋯」，選「別人改了通知我」' : '上面的「改了通知我」'}，再按「別人改了就通知我」。`, '只關心某一筆時，打開那一筆，按上面的「這筆改了通知我」。', `有人改了，${list}的「要處理的」和首頁會寫著改了幾筆、哪些欄位改了，按了就看到改了什麼。自己改的不算。`, `要改成也寄信，或不想再收到：${below}你的 email，再按「我的訂閱」。`] },
    shared && { title: '快到期時提醒我', point: guide('remind'), steps: [`按「提醒」${boxed}，挑選日期欄位和幾天前要提醒。`, `之後打開 tabloom，${list}和首頁就會寫著有幾筆快到期。`, database.owner && '不想每天打開：在那個提醒的畫面按「自動送到 Teams」，工作天就會自動送到你選的頻道。'].filter(Boolean) },
  ]
  const manage: (Guide | false)[] = [
    (canCreate || (editable && table.can.insert && table.can.update)) && {
      title: '把手上的清單放進來', open: canCreate ? { action: 'example', label: '用範例試一次' } : { action: 'paste', label: '打開「貼上資料」' },
      steps: [`${side}「${canCreate ? '＋ 新增表格' : '＋ 加資料'}」，選「貼上資料」。`, '貼上或選檔案都可以：從 Excel、網頁複製整份清單貼上，或把 Excel、CSV 檔拖進去。',
        `tabloom 會建議放進哪張表，並標出哪些是新的、哪些會修改。${canCreate ? '沒有合適的表就建立新表。' : ''}按下寫入之前都不會改到資料。`,
        canCreate && '新表先當「草稿」，只有你看得到；內容對了再變成「正式」給大家用。'].filter(Boolean),
    },
    canCreate && {
      title: '還沒有清單：從範本開始', open: { action: 'templates', label: '挑一個範本' },
      steps: [`${side}「＋ 新增表格」，選「從範本開始」，挑一個和你要管的事最像的，例如設備借用、客戶、預算。`, '裡面已經放好編造的範例，看板、日曆、提醒和報告都打得開，可以隨便改。', '看完按表格上方的「換成自己的」，範例會一次清掉，欄位和畫面都留著，名稱前面的「範本-」也可以一起拿掉。', '想試某一種功能，例如甘特圖或附件：在同一個視窗選「依功能找」，看小圖挑。'],
    },
    editable && table.can.insert && table.fields.some((f) => f.kind === 'date') && {
      title: '值日、輪班：接著往下排', also: '調班 換班 排班',
      steps: ['打開值日表這種日期固定、照順序輪的表，按右上角的「更多 ⋯」，選「照順序接著往下排」。看不出順序的表沒有這一項。', 'tabloom 會看出多久一次、誰接著誰，填再排幾次就好；要換人或對調，在預覽上直接改。', `已經排好的，${cards ? '按清單上面的「選取」，勾選兩筆' : '在最左邊勾選兩筆'}，按下面的「對調」。`],
    },
    editable && table.can.update && {
      title: '盤點、點名：核對一份名單', steps: ['打開那張表，按右上角的「更多 ⋯」，選「匯入、核對名單」。掃到的編號或簽到的名字一行一個貼上，或選整個 Excel 檔。', '先看到哪些一樣、哪些不同、誰只在其中一邊，選「只核對」就不會改到內容。', `要記下誰在、誰不在，先看「寫在」是哪一欄：那一欄原本的內容會換掉${table.can.alter ? '，想留著就選「新增一欄」' : '，不要選工號這種欄位；沒有合適的，請管理者先新增一欄'}。`, '按「標記」就一次寫好，也可以整批復原。'],
    },
    canCreate && {
      title: '從頭建立一張表', open: { action: 'newTable', label: '新增表格' },
      steps: [`${side}「＋ 新增表格」，選「從空白開始」，寫下每一筆要記錄哪些內容，例如品名、借用人、借出日期。`, '已經有 Excel 檔的話，改選「匯入 Excel 或 CSV」比較快。'],
    },
    (canCreate || !!table?.can.alter) && {
      title: '草稿、正式和測試區差在哪', also: '發布 上線 還沒好 先不要給大家看', ...(!!table?.can.alter && { point: guide('stage') }),
      steps: ['「草稿」是還在準備的表，只有你、你邀請的人和管理者看得到，其他人連搜尋、AI 與別的程式也讀不到。新建的表先是草稿。', '「正式」是大家照各自權限在用的表。內容對了，按表格名稱旁的「草稿」，再按「變成正式」。資料原封不動，不用重打。', '要大改時，按表格名稱旁的「正式」可以改回草稿，會先列出誰會看不到、哪些東西會停下來。', '草稿放了一週會問負責的人準備好了沒，再兩週還沒決定，也會問管理者。不會自動公開，也不會自動刪除。', '「測試區」是另一個網站，給大家試 tabloom 的功能，內容每天重來。真的要用的資料不要放在那裡。'],
    },
    canCreate && {
      title: '好幾份 Excel 一起搬', also: '公式 VLOOKUP SUMIF 彙總 關聯 一批 整批', open: { action: 'import', label: '選檔案' },
      steps: ['把有關係的檔案一次全選，一個檔案裡有好幾張工作表也可以。', '看圖：實線框是自己打的來源，會搬進來；虛線框是公式算出來的，會改成畫面。點一張看它會怎麼搬。', '兩份名單不一樣時，選以哪一份為準，再按「搬」。', '搬錯了按「整批改回」；關掉之後，再打開「匯入 Excel 或 CSV」也找得到。'],
    },
    !!table?.can.alter && {
      title: '多記一項內容', point: guide('add-field'),
      steps: [`按${cards ? '資料最下面' : '表格右邊'}的「＋ 新增欄位」，取個名稱、選好類型。`, '類型選「單選」，之後就用挑的，不會打錯。也可以從另一張表挑選。', '要自動計算：表裡有數量、單價（在另一張表也可以），名稱打「金額」就會算好。', `之後要改，${cards ? '先按上面的「改看表格」，再' : ''}按欄位的名稱，選「改名稱、類型或選項」。原本打字的，在同一個選單按「改成從另一張表挑選」。`],
    },
    !!table?.can.alter && {
      title: '改或刪欄位前，先看會影響誰', also: '刪除欄位 通知 誰在用',
      steps: [`${cards ? '先按「改看表格」，再' : ''}按欄位的名稱，選「刪除這一欄」。還不會刪，會先列出哪些畫面、報告和其他系統在用。`, '按「先通知他們」，寫哪一天改、以後看哪裡。用到的同事會在「要處理的」看到。', '時間到了再回來刪。不改了，同一個地方可以收回通知。'],
    },
    !!table?.can.alter && table.can.update && !!table.primaryKey && { title: '把自由填寫的內容整理成欄位', also: 'AI 類型 標籤 統計', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「把內容整理成欄位」，寫下要多出哪幾欄、各有哪些選項。', '按「複製給 AI 的話」，貼給你平常用的 AI。它看完會把結果送回來。', '回到這張表按「看結果」，對的填上，不對的不要勾。寫著「AI」的是它填的，你改過的它不會再動。'] },
    !!table?.can.alter && database.owner && !!table.primaryKey && {
      title: '重要的內容要先問過才能改', point: '[aria-label=表格選項]',
      steps: ['按右上角的「更多 ⋯」，選「這張表有多重要」，再選「重要」。只想管其中幾欄，或讓別人也能同意，按下面那一行。', `同事改了會先送出，表上維持原本的內容。${side}「要處理的」，按「同意」才會換，或寫下原因退回。`],
    },
    (canCreate || editable) && !!table && !!table.primaryKey && {
      title: '填錯資料庫時，搬到對的那一個', also: '示範 正式 搬家 移到', point: '[aria-label=表格選項]',
      steps: ['按右上角的「更多 ⋯」，選「搬到另一個資料庫」。只有一個資料庫時不會出現。', '選要搬去哪裡，按「先核對」。會先列出搬幾筆、哪些那邊已經有；連著的表會一起帶。', '按「開始搬」。原本那份留著，那邊已經有的內容不會被蓋掉。不對時按「全部退回」。', '只有幾筆填錯時，先勾那幾筆，再按下面的「搬到另一個資料庫」。'],
    },
    !!table && {
      title: '看表格怎麼連在一起', open: { action: 'relations', label: '打開關係圖' },
      steps: [`${phone ? '按下面的「所有表格」，清單上' : '左側清單上'}有線括起來的，就是連在一起的表。按「表格」旁邊的「看關係圖」，看整張圖。點一張表，只亮出和它有關的。`,
        table.can.alter && '按「＋ 連起兩張表」會多一欄可以挑的，之後不必重打。已經打好字的欄位，改用那一欄選單的「改成從另一張表挑選」，內容才會留著。',
        canCreate && table.can.alter && '同樣的內容一直重複時，按右上角的「更多 ⋯」，選「拆成另一張表」，以後只要改一次。'].filter(Boolean),
    },
    database.owner && {
      title: '讓同事一起用', open: { action: 'members', label: '邀請同事' },
      steps: [<>{below}「邀請同事、設定權限」，打同事的姓名選出來（或貼一串名單），選對方可以做什麼：<ul>
        <li><b>可以看</b>：只查資料。大部分的人選這個就夠。</li>
        <li><b>可以改</b>：一起新增、修改和刪除資料，也能放進自己的清單，並管理自己建立的表。</li>
      </ul></>, '按「複製」把產生的連結傳給對方，tabloom 不會自己寄信。連結 3 天內有效，只能用一次。', '之後隨時能換權限，也能藏起某些表，或只給用到某一天。'],
    },
    !!table?.shares && {
      title: '決定誰看得到這張表', also: '分享 權限 藏起來 遮住 不給看', point: '[aria-label=表格選項]',
      steps: ['按右上角的「更多 ⋯」，選「誰看得到」，再選整張表或其中一欄。', '每個人旁邊按「看得到」或「看不到」，也能只給看其中幾筆，按「儲存」馬上生效。', `看不到的人可以申請。${side}「要處理的」會列出來，按「同意」他就看得到。`],
    },
    database.owner && {
      title: '讓整個部門一起用', also: '群組 分享', open: { action: 'members', label: '打開「邀請同事」' },
      steps: [`${admin ? `先建立群組：${below}你的 email，再按「群組」，輸入名稱按「建立」，把同事加進去。已經有的就不用。` : '要先有那個部門的群組；還沒有的話，請系統管理員建立。'}`, `${below}「邀請同事、設定權限」，選「整個部門或群組」，挑群組和可以做什麼。`, '之後有人加入或離開群組，看不看得到會自己跟著變。'],
    },
    database.owner && {
      title: '同事說打不開、想要能看', also: '申請 同意 權限', open: { action: 'members', label: '看有沒有人申請' },
      steps: ['請他打開你給的任何一個連結，就能按申請。', `有人申請時，${list}下面的「邀請同事、設定權限」旁會出現數字。打開後選他可以做什麼，按「同意」。`],
    },
    database.owner && {
      title: '檢查誰還能用這些資料', also: '權限 調部門 離職 紀錄', open: { action: 'access', label: '打開權限檢查' },
      steps: ['有人調部門後，他另外拿到的權限要確認，14 天內沒有確認就先停用。有負責人的表會直接問負責人，你只要看剩下的。', '選「留著」或「不再給」，按下面的確認。很久沒用的也會列在這裡。', '按「變動紀錄」，看得到每次權限是誰改的、什麼時候、為什麼。'],
    },
    {
      title: '讓別的系統接進來', also: '對接 串接 介接 API 金鑰 申請 核可 報表工具', open: { action: 'links', label: '打開「系統對接」' },
      steps: ['按「申請對接」，寫哪個系統、要做什麼，選它能用哪些表、哪幾欄。', '一般的表馬上能用；重要的表要等負責的人核可。金鑰由你自己拿，別人看不到。', '同一頁看得到誰在用、哪天到期。換金鑰時舊的還能用 7 天，對方不會中斷。'],
    },
    editable && !hosted && {
      title: '讓我寫的程式把資料寫進來', also: 'API 金鑰 自動 上傳 RD Python 建表', open: { action: 'programs', label: '打開「讓程式寫入」' },
      steps: ['替這支程式開一把金鑰，選它能寫哪些表、哪幾欄，複製下面的 Python 就能執行。', '程式也能自己建表。先是草稿，試好了再由程式變成正式，不必等人。',
        '同一筆重送只會更新，不會變兩筆。寫錯時整批不寫入，會列出哪一筆、哪一欄。', '欄位改名後程式不用改。金鑰快到期、停用了，會出現在「要處理的」。'],
    },
    !SAME_ACCESS && {
      title: editable ? '讓我的 AI 助理查資料、幫忙改' : '讓我的 AI 助理查資料', open: { action: 'myKeys', label: '打開「讓我的 AI 幫忙」' },
      steps: [`勾選它可以${editable ? '做什麼、可以' : ''}用哪些表格，建立金鑰，再貼到 AI 助理的設定。它看得到${editable ? '、改得到' : ''}的不會超過你自己。`,
        '發現有錯，或查不到要的資料時，請它「告訴維護的人」。它會先給你連結，你看過內容、按「送出」才送；維護的人看過才會改。',
        editable && `它要改之前，${list}的「要處理的」會列出改哪一筆、前後差多少與依據，你按「對」才會寫入。內容不對可以當場改。`,
        editable && '請它「查一下要處理的」，它會到其他表格與備註找依據，建議寫在「要處理的」每一項下面，由你決定。',
        editable && `整批都不算時：它改過以後，你的 email 選單裡的「讓我的 AI 幫忙」會變成「我的 AI 做了什麼」，在那裡一起復原。`].filter(Boolean),
    },
    {
      title: '教 AI 照我的做法做', also: 'skill 技能 步驟 記住 提示詞 範本', open: { action: 'skills', label: '打開「教 AI 怎麼做」' },
      steps: ['把你的做法一行一步寫下來，或跟你的 AI 說「以後都這樣做」，它寫好給你看。', '先試用：這時每次修改都先給你看過。試過沒問題，再按「開始用」。', '可以分享給同事。他看過整份、按「加入」才會用，而且只用他自己的權限。'],
    },
    database.owner && {
      title: '讓公用的系統或 AI 讀資料', open: { action: 'accounts', label: '建立金鑰' },
      steps: ['選「AI 助理或其他系統」，勾選它看得到哪些表格。', '把金鑰交給管理那個 AI 助理或系統的人。它只能查，讀到的就是這裡最新的資料，不必另外匯出。',
        `名稱看不出意思的欄位，按${cards ? '右上角的「更多 ⋯」' : '那一欄的名稱'}，選「寫說明」，AI 才不會猜錯。`],
    },
    !!table?.can.alter && { title: '這張表很少用、不再用了', also: '封存 保留 拿回來 沒人用', point: '[aria-label=表格選項]', steps: ['按右上角的「更多 ⋯」，選「收進封存區」。之後只能看，連到它的表照常。', `要拿回來：${list}最下面的「封存區」打開它，按「拿回來用」。`, '很久沒有人看也沒有人改的表，會先問負責的人，過一段時間沒有回答就自動收進封存區，不會自動刪除。', `一年只用一次的表：${list}那張表旁邊的「⋯」選「一直留著」，就不會再問。`] },
    database.owner && { title: '整個資料庫都不再需要了', also: '停用 封存 刪除', open: { action: 'about', label: '關於、停用這個資料庫' }, steps: [`停的是這裡所有的表，不是一張表。${phone ? '按下面的「所有表格」，再按' : '按左上角'}資料庫名稱旁的「⋯」裡的「關於、停用這個資料庫」，拉到最下面按「停用…」。`, '停用後大家還看得到，但不能改，還要用的人可以告訴你。', '過了那裡寫的天數沒有人要用，再「封存」，就打不開了。資料一直都在，隨時可以恢復。', '真的不要了，封存一段時間後才能刪除。系統只會提醒你，不會自動停用或刪除。'] },
    admin && { title: '看每個資料庫誰負責、有沒有問題', open: { action: 'platform', label: '打開「平台總覽」' }, steps: [`${below}你的 email，再按「平台總覽」。`, '每個資料庫的負責人、大小、多久沒人用，以及要處理的事都在同一頁，要先處理的排在最前面。', '「有沒有發揮作用」用三張圖說：表有沒有人管、每週多少人回來用、說錯的多久改好。只有整體的數字，不列出是誰。', '按「複製訊息」，貼給負責人就好。負責人的帳號停用後，由他指定的代理人接手。', '這裡看不到表格的內容；停用與刪除由負責人決定。'] },
    admin && { title: '群組改名、加人或刪除', also: '部門 管理群組', open: { action: 'groups', label: '打開「群組」' }, steps: [`${below}你的 email，再按「群組」。`, '按「改名」換名稱或代號，成員和已經分享的資料庫都不變。', '有公司的部門代號時，按「從 Excel 一次貼上代號與名稱」；分享時打代號就選得到整組。', '按名稱下面的人數，就能加人或移除，看得到的資料馬上跟著變。', '按「刪除」，資料庫會停止分享給這個群組，裡面的人的帳號都還在。'] },
    admin && { title: '部門調整、合併或拆分', also: '人員異動 調部門 名單 離職 改名', open: { action: 'org', label: '打開「部門調整」' }, steps: [`${below}你的 email，再按「部門調整」。`, '很多人一起換部門時，按「貼上名單」，從 Excel 貼上 email 和部門兩欄。', '合併或拆分時，按「合併、拆分」，選每個人到哪裡、原本的資料給誰。', '都會先列出誰會多看到、少看到什麼，按了確認才更新。', '「變動紀錄」查得到每次是誰改的、什麼時候、為什麼。'] },
    admin && { title: '讓同事也當系統管理員', also: '管理員 權限', open: { action: 'users', label: '打開「使用者」' }, steps: [`${below}你的 email，再按「使用者」，在他的 email 旁邊按「設為系統管理員」。`, '系統管理員能管理所有帳號與群組，只給信得過的人。隨時能取消，但至少要留一位。'] },
    admin && { title: '同事忘記密碼', open: { action: 'users', label: '打開「使用者」' }, steps: [`${below}你的 email，再按「使用者」，輸入對方的 email，按「產生連結」。`, '把連結傳給對方，重新設定密碼。'] },
  ]
  const kept = (list: (Guide | false)[]) => list.filter((g) => g !== false)
  const groups = [{ title: '收到連結', list: kept(asked) }, { title: '查資料', list: kept(find) }, { title: '修改資料', list: kept(edit) }]
  const managing = { title: canCreate || database.owner ? '建立與分享' : editable ? '放進資料' : '其他', list: kept(manage) }
  // 能建立表格的人先看怎麼開始，其他人先看怎麼查。
  return (canCreate ? [managing, ...groups] : [...groups, managing]).filter((g) => g.list.length)
}

/** 放在畫面旁邊，才能一邊看說明一邊做。 */
export function Help({ small, chapters, toured, tour, practised, onPractice, showing, onTour, practice, onExpand, onPoint, onOpen, onFeedback, onClose, ...who }: Omit<Parameters<typeof guides>[0], 'cards' | 'phone'> & {
  /** 手機上縮在畫面下面，只留正在看的步驟。 */
  small: boolean; /** 導讀的章節；還沒有表格時沒有。 */ chapters: { id: Chapter; name: string; steps: unknown[] }[]; /** 走完的。 */ toured: Chapter[]; /** 每章看過幾次、上次停在哪裡。 */ tour: TourProgress; /** 動手練習過了哪幾關；不能練習的人沒有。 */ practised?: number[]; onPractice: () => void; /** 帶著看一件事；這個人現在看不到的沒有。 */ showing: (title: string) => (() => void) | undefined; onTour: (chapter: Chapter, n?: number) => void; /** 動手練習的入口。 */ practice?: ReactNode; onExpand: () => void
  onPoint: (selectors: string[]) => void; onOpen: (action: HelpAction) => void; onFeedback: () => void; onClose: () => void
}) {
  const cards = useCards(), phone = usePhone(), box = useRef<HTMLElement>(null)
  useEffect(() => { enter(box.current, '.help-find') }, [])
  const [wanted, setWanted] = useState('')
  const words = wanted.toLowerCase().split(/\s+/).filter(Boolean)
  const has = (g: Guide) => { const text = [g.title, g.also ?? '', ...g.steps.filter((s) => typeof s === 'string')].join(' ').toLowerCase(); return words.every((w) => text.includes(w)) }
  const done = chapters.filter((c) => toured.includes(c.id)).length, upcoming = chapters.find((c) => !toured.includes(c.id)) ?? chapters[0]
  const stopped = tour.at && chapters.find((c) => c.id === tour.at!.chapter), from = stopped ? Math.min(tour.at!.n, stopped.steps.length - 1) : 0
  /** 看過不等於會做：對應的練習都過了才算會做。 */
  const levels = (c: Chapter) => (practised ? PRACTISED[c] : undefined), able = (c: Chapter) => !!levels(c)?.every((no) => practised!.includes(no))
  const groups = guides({ ...who, cards, phone }).map((g) => ({ ...g, list: g.list.filter(has) })).filter((g) => g.list.length)
  // 找的字就在標題上時，先打開那一則。
  const best = words.length ? groups.flatMap((g) => g.list).find((g) => words.every((w) => `${g.title} ${g.also ?? ''}`.toLowerCase().includes(w)))?.title : undefined
  return (
    <aside className="help" ref={box} data-small={small} aria-label="怎麼用" onKeyDown={(e) => { if (e.key === 'Escape' && !isComposing(e)) onClose() }}>
      <header><h2>想做什麼？</h2><button className="link help-more" onClick={onExpand}>看其他說明</button><button className="icon" aria-label="關閉說明" onClick={onClose}>✕</button></header>
      {stopped ? <button className="help-tour" data-use="tour" onClick={() => onTour(stopped.id, from)}>接著看：{stopped.name}<small>從第 {from + 1} 步開始，不會改到資料</small></button>
        : !!upcoming && <button className="help-tour" data-use="tour" onClick={() => onTour(upcoming.id)}>{!done ? '帶我認識畫面' : done < chapters.length ? `接著看：${upcoming.name}` : '從頭再帶我走一遍'}<small>不會改到資料</small></button>}
      {chapters.length > 1 && (
        <details className="help-chapters">
          <summary>分章節看每個功能（看完 {done} / {chapters.length}）</summary>
          <ol>{chapters.map((c, i) => {
            const times = tour.times[c.id] ?? (toured.includes(c.id) ? 1 : 0)
            return (
              <li key={c.id}>
                <button data-use="tour" onClick={() => onTour(c.id)}><span>{i + 1}. {c.name}</span><small className="hint">{times ? `看過 ${times} 次` : `${c.steps.length} 步`}</small></button>
                {able(c.id) ? <small className="able" title="對應的練習都過了">✓ 會做了</small> : !!times && !!levels(c.id) && <button className="link" onClick={onPractice}>練習看看</button>}
              </li>
            )
          })}</ol>
          <Hint>次數只有你自己看得到。</Hint>
        </details>
      )}
      <button className="link help-say" onClick={onFeedback}>哪裡不好用？給意見</button>
      {practice}
      <input type="search" className="help-find" aria-label="找說明" placeholder="找說明，例如：提醒、列印" value={wanted} onChange={(e) => setWanted(e.target.value)} />
      {!groups.length && <Hint>沒有提到「{wanted.trim()}」的說明，{who.table ? '換個說法試試。' : '先打開一張表再找，才會列出那張表能做的事。'}</Hint>}
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          {group.list.map(({ title, steps, point, open }) => {
            const show = showing(title)
            return <div key={title} className="guide">
            <details name="guide" open={title === best || undefined}>
              <summary>{title}</summary>
              <ol>{steps.map((s, j) => <li key={j}><Brief>{s}</Brief></li>)}</ol>
              {point && <button onClick={() => onPoint([point].flat())}>在畫面上指給我看</button>}
              {open && <button onClick={() => onOpen(open.action)}>{open.label}</button>}
            </details>
            {show && <button className="link" data-use="show" aria-label={`帶我看「${title}」`} onClick={show}>帶我看</button>}
            </div>
          })}
        </section>
      ))}
    </aside>
  )
}

/** 現在畫面上就看得到。 */
export const onScreen = (selector: string) => [...document.querySelectorAll(selector)].some((e) => e.checkVisibility())

let pointing = 0
/** 標出畫面上的按鈕；剛換畫面時還沒出現，所以等一下再找。 */
export function pointAt(selectors: string[]) {
  const app = document.querySelector<HTMLElement>('.app')
  delete app?.dataset.tools
  document.querySelector('[data-pointed]')?.removeAttribute('data-pointed')
  // 連按兩則時，前一則還沒找到的就不找了，不然會同時圈出兩個。
  const mine = ++pointing
  const until = Date.now() + 3000
  const find = () => {
    if (mine !== pointing) return
    // 手機上往下捲時工具列收起來了，先放回來才指得到。
    document.querySelector('[data-tuck]')?.removeAttribute('data-tuck')
    const target = selectors.map((s) => document.querySelector(s)).find((e) => e)
    if (!target) return void (Date.now() < until && setTimeout(find, 50))
    // 手機上不常用的按鈕收著，指到它時才打開；標記消失後還留著，才來得及按。
    if (!onScreen(selectors.find((s) => target.matches(s))!) && target.closest('.toolbar')) app!.dataset.tools = ''
    target.setAttribute('data-pointed', '')
    target.scrollIntoView({ block: 'nearest', inline: 'center' })
    const stop = () => { target.removeAttribute('data-pointed'); removeEventListener('click', stop); clearTimeout(timer) }
    const timer = setTimeout(stop, 6000)
    addEventListener('click', stop)
  }
  setTimeout(find)
}
