import { Hint } from '../ui/ui.tsx'
import { adviceKey, type Advice, type FieldHint, type NewNames } from '../../../shared/types.ts'

export const UNIT_WORD: Record<string, string> = { month: '個月', quarter: '季', year: '年', week: '週', weekday: '天', day: '天' }
const quoted = (names: string[]) => names.slice(0, 2).map((n) => `「${n}」`).join('、') + (names.length > 2 ? '等' : '')

/** 以前按的「先不要」記在這台電腦，一樣不再問；現在按的都記在帳號。 */
const DECLINED = 'tabloom:advice-declined'
export const wasDeclined = (db: string, table: string, a: Advice) => {
  if (a.declined) return true
  try { return (JSON.parse(localStorage.getItem(DECLINED) ?? '[]') as string[]).includes(JSON.stringify([db, table, ...adviceKey(a)])) } catch { return false }
}

/** 剛改回自己打字的欄位，不要馬上又問要不要改成用挑的，或再拆成另一張表。 */
export const releasedKeys = (link: { name: string; linkTable?: string }, brought: string[]) => [['connect', link.name, link.linkTable!], ...[link.name, ...brought].map((by) => ['split', by])]

/** 用他自己的資料問一個答得出來的問題，不提表格之間的關係。 */
export function AdviceBar({ advice, why, sums, seats, onLook, onDecline }: { advice: Advice; /** 系統沒有自己整理的原因。 */ why?: string; /** 可以加總的金額欄位 */ sums?: string; /** 那張表寫的名額 */ seats?: string; onLook: () => void; onDecline: () => void }) {
  return (
    <section className="advice" aria-label="可以整理的地方">
      <p>{'connect' in advice
        ? <><strong>「{advice.connect.field}」要不要改成用挑的？</strong>這一欄打的 {advice.connect.values.toLocaleString()} 個名稱{advice.connect.many && '（有些一格寫了好幾個）'}，{advice.connect.found === advice.connect.values ? '都' : `有 ${advice.connect.found.toLocaleString()} 個`}已經在「{advice.connect.to}」裡，例如「{advice.connect.example}」。改了以後，就能看到每個「{advice.connect.field}」{seats ? `有幾筆、還剩幾個${seats}` : sums ? `合計多少${sums}` : '有哪幾筆'}。</>
        : 'spread' in advice
        ? <><strong>想看「{advice.spread.columns[0]!.field}、{advice.spread.columns[1]!.field}…」每一{UNIT_WORD[advice.spread.unit] ?? '個'}的合計或圖嗎？</strong>{why ? `${why}。還沒有改任何內容。` : '整理一下就能看。大家填的表不變，以後多加一欄也按一下就好。'}</>
        : <><strong>「{advice.split.example}」的{quoted(advice.split.fields)}重複打了 {advice.split.count.toLocaleString()} 次，要不要只記在一個地方？</strong>以後挑「{advice.split.example}」就會自己帶出來，要改也只改一次。</>}</p>
      {/* 上面那句多半不會讀，所以按鈕自己說得出要做什麼；按了還會先看改完的樣子。 */}
      <button className="primary" onClick={onLook}>{'connect' in advice ? `「${advice.connect.field}」改成用挑的…` : 'spread' in advice ? `看每一${UNIT_WORD[advice.spread.unit] ?? '個'}的合計和圖…` : '重複的只記一次…'}</button>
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
      <figure><figcaption>以後：記在「{to}」一次</figcaption>
        <div className="picture-after"><ul>{[0, 1, 2].map((i) => <li key={i}><span className="linked">{by}</span></li>)}</ul><Rows rows={[[by!, ...rest]]} /></div></figure>
    </div>
  )
}

/** 欄位名稱正好是某張表裡的東西時，問要怎麼填；table 是正在建立或修改的表。 */
export function FillChoice({ table, field, to, kind, hint, onPick }: { table: string; field: string; to: string; /** 別張表同樣的欄位怎麼填，說明為什麼先選好。 */ hint?: FieldHint | null; kind: 'text' | 'link' | 'links'; onPick: (kind: 'text' | 'link' | 'links') => void }) {
  return (
    <>
      <fieldset className="fill-choice">
        <legend>「{field}」要怎麼填？</legend>
        {hint?.to === to && <Hint>{hint.linked ? `「${hint.table}」的「${hint.field}」也是從「${to}」挑選的。` : `「${hint.table}」的「${hint.field}」打過 ${hint.values.toLocaleString()} 個名稱，${hint.found === hint.values ? '都' : `有 ${hint.found.toLocaleString()} 個`}在「${to}」裡。`}</Hint>}
        <label className="toggle"><input type="radio" checked={kind !== 'text'} onChange={() => onPick('link')} /><span>從「{to}」挑選<span className="hint">不會打錯；那邊改了，這裡也會跟著變</span></span></label>
        <label className="toggle"><input type="radio" checked={kind === 'text'} onChange={() => onPick('text')} />自己打字</label>
      </fieldset>
      {kind !== 'text' && <HowMany table={table} to={field} many={kind === 'links'} onPick={(many) => onPick(many ? 'links' : 'link')} />}
    </>
  )
}

/** 用一筆資料會遇到的情形問，不提一對多。 */
export function HowMany({ table, to, many, onPick }: { table: string; to: string; many: boolean; onPick: (many: boolean) => void }) {
  return (
    <fieldset className="fill-choice">
      <legend>一筆「{table || '資料'}」會有幾個「{to}」？</legend>
      <label className="toggle"><input type="radio" checked={!many} onChange={() => onPick(false)} /><span>只有一個<span className="hint">之後可以再改成好幾個</span></span></label>
      <label className="toggle"><input type="radio" checked={many} onChange={() => onPick(true)} />可能好幾個</label>
    </fieldset>
  )
}

/** 貼上或匯入的內容提到名單裡還沒有的名稱時，問要不要一起加進去。 */
export function NewNamesNote({ list, add, onAdd }: { list: NewNames[]; add: boolean; onAdd: (add: boolean) => void }) {
  const text = ({ field, table, names, count }: NewNames) => <>「{table}」名單裡還沒有這 {count.toLocaleString()} 個{field !== table && `（「${field}」欄）`}：{names.map((n) => `「${n}」`).join('、')}{count > names.length && '…'}</>
  const can = list.filter((n) => n.canAdd), cannot = list.filter((n) => !n.canAdd)
  const tables = [...new Set(can.map((n) => `「${n.table}」`))].join('、')
  return (
    <>
      {can.length > 0 && (
        <div className="notice" role="status">
          {can.map((n) => <p key={n.field}>{text(n)}</p>)}
          <label className="toggle"><input type="checkbox" checked={add} onChange={(e) => onAdd(e.target.checked)} /><span><strong>一起加進{tables}</strong>（只有名稱，其他內容之後再填）。不勾選就留空白。</span></label>
        </div>
      )}
      {cannot.map((n) => <p className="notice warn" role="status" key={n.field}>{text(n)}。你不能只用名稱加進「{n.table}」，請先到那張表新增，否則會留空白。</p>)}
    </>
  )
}
