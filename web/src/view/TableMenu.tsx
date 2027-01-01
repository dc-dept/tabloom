import { WatchTable } from '../notify/Watches.tsx'
import { Popover, MenuItem, MenuPart } from '../ui/ui.tsx'
import { ruleText, canSplitBy } from '../../../shared/types.ts'
import { hasLinks } from '../table/Relations.tsx'
import { peopleIn } from '../care/HandWho.tsx'
import type { TableParts } from './tableParts.ts'

/** 表名旁邊「更多」裡的動作。 */
export function TableMenu({ parts }: { parts: TableParts }) {
  const {
    onMap, table, view, tables, reload, onPasteData, api, phone, whoSees, setError, setModal, menu, setMenu, shared, keeper, own, editable,
    isForm, checkable, splittable, closeMenu, fail, makeable, say, series, relocatable, showFirst, replaceable, gateable,
  } = parts
  const ruled = table.rules.filter((r) => r.own)

  return (
    <div className="anchor">
      {(editable || own || table.primaryKey) && <button className="icon" aria-label="表格選項" aria-expanded={menu} onClick={() => setMenu(!menu)}>更多 ⋯</button>}
      {!phone && !(editable || own) && table.primaryKey && <WatchTable table={table.name} onOpen={() => setModal({ type: 'watch' })} />}
      {menu && (
        <Popover onClose={closeMenu} className="menu">
          <MenuPart text="資料">
            {table.can.alter && <MenuItem text="新增欄位" hint="每一筆多記一項內容，也可以自動計算" onClick={() => { setMenu(false); setModal({ type: 'field', field: null }) }} />}
            {table.can.insert && !table.can.update && <MenuItem text="匯入 Excel 或 CSV" hint="加進整個檔案，或用新版的檔案更新" onClick={() => { setMenu(false); setModal({ type: 'import' }) }} />}
            {(table.can.insert && table.can.update || !isForm && checkable) && <MenuItem text="匯入、核對名單" hint="貼上或選 Excel 檔，先看差異；盤點、點名也在這裡" onClick={() => { setMenu(false); onPasteData(undefined, 'here') }} />}
            {table.can.insert && (series || (/值日|值班|輪|班表|排班/.test(table.name) && table.fields.some((f) => f.kind === 'date' && !f.readonly))) && <MenuItem text="照順序接著往下排" hint="值日、輪班、固定的工作：照原本的間隔和輪流的順序，再排幾次" onClick={() => { setMenu(false); setModal({ type: 'series' }) }} />}
            {replaceable && <MenuItem text="尋找與取代" hint="例如把離職同事換成接手的人" onClick={() => { setMenu(false); setModal({ type: 'replace' }) }} />}
            {makeable && <MenuItem text="把內容整理成欄位" hint="從大家自己寫的話，分出類型、急迫程度這些" onClick={() => { setMenu(false); setModal({ type: 'make' }) }} />}
          </MenuPart>
          <MenuPart text="紀錄與通知">
            {table.can.delete && table.restorable && <MenuItem text="最近刪除的資料" hint="7 天內都能救回來" onClick={() => { setMenu(false); setModal({ type: 'trash' }) }} />}
            {table.primaryKey && <MenuItem text="最近改了什麼" hint="誰新增、改了什麼；改錯的可以一次改回去" onClick={() => { setMenu(false); setModal({ type: 'recent' }) }} />}
            {table.primaryKey && <MenuItem text="別人改了通知我" hint="訂閱整張表；只有自己看得到，不影響同事" onClick={() => { setMenu(false); setModal({ type: 'watch' }) }} />}
            {table.primaryKey && <MenuItem text="回看某一天的樣子" hint="整張表那天的內容，和現在並排比較" onClick={() => { setMenu(false); setModal({ type: 'past' }) }} />}
          </MenuPart>
          <MenuPart text="這個畫面">
            {phone && shared && hasLinks(table.name, tables) && <MenuItem text="和其他表合起來看" hint="把連在一起的好幾張表合成一個畫面" onClick={() => { setMenu(false); setModal({ type: 'layout', kind: 'across' }) }} />}
            {view?.mine && shared && <MenuItem text="讓大家也看得到這個畫面" hint="現在只有你看得到" onClick={() => { setMenu(false); api.updateView(view.id, { mine: false }).then(reload).then(() => say(`大家都看得到「${view.name}」了`, false), fail) }} />}
            {view && shared && !view.mine && !view.config.remind && view.kind !== 'form' && (view.config.first
              ? <MenuItem text="下次打開不用先看這個畫面" hint={`現在還沒看過的人，打開會先看到「${view.name}」`} onClick={() => { setMenu(false); showFirst(null).then(reload).then(() => say('打開這張表時，會停在各自上次看的地方', false), fail) }} />
              : <MenuItem text="讓大家下次打開先看到這個畫面" hint="不用自己找，看過一次以後就停在各自上次看的地方" onClick={() => { setMenu(false); showFirst(view).then(reload).then(() => say(`大家下次打開「${table.name}」，會先看到「${view.name}」`, false), fail) }} />)}
            {view && own && <MenuItem text="這個畫面改名" onClick={() => { setMenu(false); setModal({ type: 'renameView' }) }} />}
            {view && own && <MenuItem text="刪除這個畫面" hint="資料都還在，7 天內可以放回來" onClick={() => { setMenu(false); setModal({ type: 'deleteView' }) }} />}
            <MenuItem text="最近刪除的畫面" hint="7 天內都能放回來" onClick={() => { setMenu(false); setModal({ type: 'goneViews' }) }} />
          </MenuPart>
          <MenuPart text="誰能看、誰能改">
            {whoSees && <MenuItem text="誰看得到" hint="整張表，或其中一欄，不給某些人看" onClick={() => { setMenu(false); if (table.draft) setModal({ type: 'stage' }); else whoSees() }} />}
            {gateable && <MenuItem text="這張表有多重要" hint={table.gate ? '現在是重要：負責人同意後才會改' : '現在是一般：直接改，改完通知負責人'} onClick={() => { setMenu(false); setModal({ type: 'gate' }) }} />}
            {table.can.alter && !table.draft?.of && <MenuItem text={table.draft ? '變成正式，給大家用' : '草稿或正式'} hint={table.draft ? '現在是草稿，只有你、邀請的人和管理者看得到' : '現在是正式；要大改時可以先改回草稿'} onClick={() => { setMenu(false); setModal({ type: 'stage' }) }} />}
            {peopleIn(table).length > 0 && table.can.update && table.primaryKey && <MenuItem text="交接給別人" hint="把一個人負責的全部換給另一位" onClick={() => { setMenu(false); setModal({ type: 'handWho' }) }} />}
            {keeper && <MenuItem text="負責人與定期確認" hint="有問題要問誰、多久確認一次內容" onClick={() => { setMenu(false); setModal({ type: 'check' }) }} />}
            {keeper && <MenuItem text="大家在用你的資料" hint="每張表最近大概有多少人看、來自哪些部門" onClick={() => { setMenu(false); setModal({ type: 'readers' }) }} />}
          </MenuPart>
          <MenuPart text="幫忙看著">
            {table.can.alter && table.primaryKey && <MenuItem text={`避免重複或撞期${ruled.length ? `（正在擋 ${ruled.length} 種）` : ''}`} hint={ruled.length ? `正在擋：${ruled.map(ruleText).join('、')}` : '先列出現在重複的，之後也不能再登記兩次'} onClick={() => { setMenu(false); setModal({ type: 'rules' }) }} />}
            {keeper && table.primaryKey && <MenuItem text="自動通知、自動新增" hint="狀態一改，就通知同事或加好下一筆" onClick={() => { setMenu(false); setModal({ type: 'automate' }) }} />}
            {keeper && table.primaryKey && <MenuItem text="請每個人確認自己的資料" hint={table.ask ? '看誰回覆了、哪些要改' : '每個人先看到自己那一筆，按一下就回覆'} onClick={() => { setMenu(false); setModal({ type: 'askPeople' }) }} />}
            {keeper && <MenuItem text="在表上貼告示" hint={table.sign ? `現在貼著：${table.sign.text}` : '例如「盤點中，數量先別引用」，到期自動拿掉'} onClick={() => { setMenu(false); setModal({ type: 'sign' }) }} />}
          </MenuPart>
          <MenuPart text="說明">
            {keeper && <MenuItem text="看懂這張表" hint="剛接手先看這頁：誰在用、固定要做的事、還沒處理的" onClick={() => { setMenu(false); setModal({ type: 'guide' }) }} />}
            {table.can.alter && <MenuItem text="寫說明" hint="每一欄是什麼意思，讓同事與 AI 助理看得懂" onClick={() => { setMenu(false); setModal({ type: 'notes' }) }} />}
            {phone && (editable || own) && hasLinks(table.name, tables) && <MenuItem text="看關係圖" hint="這張表連到哪些表、哪些表連到這裡" onClick={() => { setMenu(false); onMap() }} />}
          </MenuPart>
          <MenuPart text="整理這張表">
            {phone && table.can.alter && <MenuItem text="修改或刪除欄位" hint="改名稱、類型；要拿掉的先通知同事" onClick={() => { setMenu(false); setModal({ type: 'fields' }) }} />}
            {table.can.alter && <MenuItem text="重新命名表格" onClick={() => { setMenu(false); setModal({ type: 'renameTable' }) }} />}
            {splittable && table.fields.some(canSplitBy) && <MenuItem text="拆成另一張表" hint="同樣的內容一直重複時，搬出去只記一次" onClick={() => { setMenu(false); setModal({ type: 'split' }) }} />}
            {relocatable && <MenuItem text="搬到另一個資料庫" hint="填錯地方時，連同連結與畫面一起搬，原本那份留著" onClick={() => { setMenu(false); setModal({ type: 'relocate' }) }} />}
            {table.can.alter && <MenuItem text="收進封存區" hint="先不用了：只能看，隨時可以拿回來" onClick={() => { setMenu(false); api.decideIdle(table.name, 'archive').then(reload).catch((e: Error) => setError(e.message)) }} />}
            {table.can.alter && <MenuItem danger text="刪除表格" hint="7 天內可以救回" onClick={() => { setMenu(false); setModal({ type: 'deleteTable' }) }} />}
          </MenuPart>
        </Popover>
      )}
    </div>
  )
}
