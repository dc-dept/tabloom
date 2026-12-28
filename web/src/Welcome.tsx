/** 手上的清單常見的內容，以及放進來之後能換到什麼。 */
const GIVES: [string, string][] = [
  ['到期日、歸還日', '快到時自動提醒，也能排成日曆'],
  ['狀態、類別', '拖曳的看板，每一類有幾筆不用自己數'],
  ['姓名、分機、廠商', '同事自己查得到，不用再來問你'],
  ['工號、編號', '同一個編號不會登記兩次'],
  ['每一次修改', '看得到誰改了什麼，改錯能復原'],
]

/** 第一次進來時看到的畫面：先說能得到什麼，再給一個不會做錯的開始。 */
export function Welcome({ onPaste, onExample, onImport, onNew, onSkip }: {
  onPaste: () => void; onExample: () => void; onImport: () => void; onNew: () => void
  /** 已經有表格時可以直接去看。 */
  onSkip: (() => void) | null
}) {
  return (
    <section className="welcome" aria-label="開始使用">
      <h1>把手上那份清單貼進來，就不用再自己記、自己找</h1>
      <p>從 Excel 複製貼上就好。寫入之前會先給你看結果。</p>
      <div className="welcome-start">
        <button className="primary" data-use="welcome-paste" onClick={onPaste}>貼上我的清單</button>
        <button data-use="welcome-example" onClick={onExample}>先用範例試一次</button>
      </div>
      <h2>你的清單裡有這些，就能得到：</h2>
      <dl>{GIVES.map(([have, get]) => <div key={have}><dt>{have}</dt><dd>{get}</dd></div>)}</dl>
      <p className="hint">也可以<button className="link" onClick={onImport}>匯入 Excel 檔</button>、<button className="link" onClick={onNew}>從空白的表格開始</button>
        {onSkip && <>，或<button className="link" data-use="welcome-skip" onClick={onSkip}>先看看現有的表格</button></>}。</p>
    </section>
  )
}

const SEEN = 'tabloom:welcomed'
export const welcomed = () => localStorage.getItem(SEEN) !== null
export const setWelcomed = () => localStorage.setItem(SEEN, '1')
