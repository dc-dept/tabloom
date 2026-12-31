import { Hint } from '../ui/ui.tsx'
/** 手上的清單常見的內容，以及放進來之後能換到什麼。 */
const GIVES: [string, string][] = [
  ['到期日、歸還日', '按一下就會在快到時提醒，也能排成日曆'],
  ['狀態、類別', '排成看板，拖曳卡片就能改；每一類有幾筆不用自己數'],
  ['姓名、分機、廠商', '邀請同事後，他們自己就能查，不用再來問你'],
  ['工號、編號', '設定不能重複，同一個編號就不會登記兩次'],
  ['每一次修改', '看得到誰改了什麼，改錯能復原'],
]

/** 第一次進來時看到的畫面：先說能得到什麼，再給一個不會做錯的開始。 */
export function Welcome({ owner, onPaste, onExample, onTemplate, onImport, onNew, onPractice, onSkip }: {
  owner: boolean
  onPaste: () => void; onExample: () => void; onTemplate: () => void; onImport: () => void; onNew: () => void; /** 還沒讀到進度時沒有。 */ onPractice?: () => void
  /** 已經有表格時可以直接去看。 */
  onSkip: (() => void) | null
}) {
  const onlyInvited = `放進來的資料只有受邀使用這個資料庫的人看得到${owner ? '，建立時還能選不給誰看' : ''}。`
  return (
    <section className="welcome" aria-label="開始使用">
      <h1>把手上的清單貼進來，快到期會提醒，同事也查得到</h1>
      <p>從 Excel 複製貼上就好。寫入之前會先給你看結果。</p>
      <div className="welcome-start">
        <button className="primary" data-use="welcome-paste" onClick={onPaste}>貼上我的清單</button>
        <button data-use="welcome-template" onClick={onTemplate}>沒有清單？挑一個範本</button>
        {onPractice && <button data-use="practice" onClick={onPractice}>先動手練習</button>}
      </div>
      <p className="hint">{onlyInvited}</p>
      <h2>你的清單裡有這些，就能得到：</h2>
      <dl>{GIVES.map(([have, get]) => <div key={have}><dt>{have}</dt><dd>{get}</dd></div>)}</dl>
      <Hint>也可以<button className="link" onClick={onImport}>匯入 Excel 檔</button>、<button className="link" onClick={onNew}>從空白的表格開始</button>、<button className="link" data-use="welcome-example" onClick={onExample}>先試貼一份範例清單</button>
        {onSkip && <>，或<button className="link" data-use="welcome-skip" onClick={onSkip}>先看看現有的表格</button></>}。</Hint>
    </section>
  )
}

const SEEN = 'tabloom:welcomed'
export const welcomed = () => localStorage.getItem(SEEN) !== null
export const setWelcomed = () => localStorage.setItem(SEEN, '1')
