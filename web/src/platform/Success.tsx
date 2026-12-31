import { FEW, FIX_DAYS, type Success as Data } from '../../../shared/database/registry.ts'
import { Hint } from '../ui/ui.tsx'

/** 一半的件在幾天內改好：半天以內的說成一天內，其他的進位，不說得比實際快。 */
const daysText = (n: number) => `${Math.max(1, Math.ceil(n))} 天內`
const md = (week: string) => { const [, m, d] = week.split('-').map(Number); return `${m}/${d}` }

/** 三張圖：有人管、有人用、問題有解決。還沒有訂目標，所以只說現在怎樣，不說好不好。 */
export function Success({ data: { care, weeks, fixes } }: { data: Data }) {
  // 這週還沒過完，和整週的比會偏低，所以大字說的是上一個完整的一週。
  const last = weeks.at(-2), now = weeks.at(-1), told = last ?? now
  const top = Math.max(1, ...weeks.map((w) => w.people ?? 0))
  const parts = care && [
    { key: 'sure', label: '最近確認過', n: care.sure },
    { key: 'owned', label: '有負責人，最近沒確認', n: care.all - care.sure - care.alone },
    { key: 'alone', label: '沒有負責人', n: care.alone },
  ]
  const fixed = fixes.took.reduce((a, b) => a + b, 0), most = Math.max(1, ...fixes.took)
  return (
    <section aria-label="有沒有發揮作用">
      <h2>有沒有發揮作用</h2>
      <Hint>只看整體，不列出是誰。還沒有訂目標，先看實際的數字。</Hint>
      <div className="success">
        <article aria-label="有人管">
          <h3>有人管</h3>
          {care && care.all > 0 && parts ? <>
            <p><b>{Math.floor(care.sure / care.all * 100)}%</b>的表有負責人、最近確認過</p>
            <div className="success-share" aria-hidden="true">{parts.filter((x) => x.n > 0).map((x) => <i key={x.key} data-part={x.key} style={{ flexGrow: x.n }} title={`${x.label}：${x.n} 張`} />)}</div>
            <ul className="success-key">{parts.map((x) => <li key={x.key}><i data-part={x.key} />{x.label}<b>{x.n} 張</b></li>)}</ul>
          </> : <p className="hint">{care ? '還沒有表格。' : '還沒有檢查，按上面的「重新檢查」。'}</p>}
        </article>
        <article aria-label="有人用">
          <h3>有人用</h3>
          {told ? <>
            <p><b>{told.people ?? `不到 ${FEW}`}</b>人{last ? '上週' : '這週到今天'}回來用，包含用 AI 查</p>
            {weeks.every((w) => w.people === null) ? <p className="hint">這週才加入的不算回來。滿 {FEW} 人才說人數，免得猜得出是誰。</p> : <ol className="success-weeks">{weeks.map((w) => (
              <li key={w.week} data-now={w === now || undefined} title={`${md(w.week)} 那一週：${w.people === null ? `不到 ${FEW} 人` : `${w.people} 人`}`}>
                <span>{w.people ?? `<${FEW}`}</span><i data-few={w.people === null || undefined} style={{ height: `${w.people === null ? 3 : Math.max(3, w.people / top * 100)}%` }} /><small>{w === now ? '這週' : md(w.week)}</small>
              </li>
            ))}</ol>}
          </> : <p className="hint">還沒有紀錄。</p>}
        </article>
        <article aria-label="問題有解決">
          <h3>問題有解決</h3>
          {fixes.half !== null ? <>
            <p><b>{daysText(fixes.half)}</b>改好一半以上的回報</p>
            <p className="hint">最近 {FIX_DAYS} 天改好 {fixed} 件</p>
            <ul className="success-took">{['1 天內', '2～3 天', '4～7 天', '更久'].map((label, i) => <li key={label}><span>{label}</span><i style={{ width: `${fixes.took[i]! / most * 100}%` }} /><b>{fixes.took[i]} 件</b></li>)}</ul>
          </> : <p className="hint">最近 {FIX_DAYS} 天沒有改好的「這筆有錯」。</p>}
          {(fixes.waiting > 0 || fixes.half !== null) && <p className="hint">{fixes.waiting ? `還有 ${fixes.waiting} 件沒處理，最久的${fixes.oldest ? `等了 ${fixes.oldest} 天。` : '是今天說的。'}` : '沒有等著處理的。'}</p>}
        </article>
      </div>
    </section>
  )
}
