import type { Advice } from '../../shared/types.ts'

const quoted = (names: string[]) => names.slice(0, 2).map((n) => `「${n}」`).join('、') + (names.length > 2 ? '等' : '')

/** 同一件事只問一次；內容不同就算另一件。 */
const keyOf = (db: string, table: string, a: Advice) => JSON.stringify([db, table, ...('connect' in a ? ['connect', a.connect.field, a.connect.to] : ['split', a.split.by])])
const DECLINED = 'tabloom:advice-declined'
const declined = (): string[] => { try { return JSON.parse(localStorage.getItem(DECLINED) ?? '[]') as string[] } catch { return [] } }
export const wasDeclined = (db: string, table: string, a: Advice) => declined().includes(keyOf(db, table, a))
export const decline = (db: string, table: string, a: Advice) => localStorage.setItem(DECLINED, JSON.stringify([...declined(), keyOf(db, table, a)].slice(-200)))

/** 用他自己的資料問一個答得出來的問題，不提表格之間的關係。 */
export function AdviceBar({ advice, onLook, onDecline }: { advice: Advice; onLook: () => void; onDecline: () => void }) {
  return (
    <section className="advice" aria-label="可以整理的地方">
      <p>{'connect' in advice
        ? <><strong>「{advice.connect.field}」要不要改成用挑的？</strong>這一欄打的 {advice.connect.values.toLocaleString()} 種內容，有 {advice.connect.found.toLocaleString()} 種已經在「{advice.connect.to}」裡，例如「{advice.connect.example}」。</>
        : <><strong>{quoted(advice.split.fields)}要不要只記一次？</strong>「{advice.split.example}」出現了 {advice.split.count.toLocaleString()} 次，每次都重抄一遍{quoted(advice.split.fields)}。</>}</p>
      <button className="primary" onClick={onLook}>看看會變怎樣</button>
      <button className="link" onClick={onDecline}>先不要</button>
    </section>
  )
}

const Rows = ({ rows }: { rows: (string | null)[][] }) => <table><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table>

/** 拆開前後的樣子，用他自己的一筆資料畫。 */
export function SplitPicture({ table, to, sample }: { table: string; to: string; sample: (string | null)[] }) {
  const [by, ...rest] = [sample[0]!, ...sample.slice(1, 3)]
  return (
    <div className="picture" aria-hidden>
      <figure><figcaption>現在：每一筆「{table}」都抄一次</figcaption><Rows rows={[0, 1, 2].map(() => [by!, ...rest])} /></figure>
      <span>→</span>
      <figure><figcaption>以後：只挑「{by}」，內容記在「{to}」一次</figcaption>
        <div className="picture-after"><ul>{[0, 1, 2].map((i) => <li key={i}><span className="linked">{by}</span></li>)}</ul><Rows rows={[[by!, ...rest]]} /></div></figure>
    </div>
  )
}

/** 欄位名稱正好是某張表裡的東西時，問要怎麼填。 */
export function FillChoice({ field, to, pick, onPick }: { field: string; to: string; pick: boolean; onPick: (pick: boolean) => void }) {
  return (
    <fieldset className="fill-choice">
      <legend>「{field}」要怎麼填？</legend>
      <label className="toggle"><input type="radio" checked={pick} onChange={() => onPick(true)} /><span>從「{to}」挑選<span className="hint">不會打錯，也能帶出那邊已經有的內容</span></span></label>
      <label className="toggle"><input type="radio" checked={!pick} onChange={() => onPick(false)} />自己打字</label>
    </fieldset>
  )
}
