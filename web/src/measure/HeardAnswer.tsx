import type { Heard } from '../../../shared/measure/api.ts'
import { leftText, numberOf, spanOf, valueOf } from '../../../shared/measure/say.ts'
import { measureHref } from '../ui/place.ts'
import { Hint } from '../ui/ui.tsx'

/** 問問看聽到大家共用的數字時，照共用的算法回答，和 AI 說的是同一個數字。 */
export function HeardAnswer({ db, onOpen, heard: { id, name, said, own, scope, result, text, unit, percent }, onData }: { db: string; /** 離開問問看，去看那個算法。 */ onOpen: () => void; heard: Heard; onData: () => void }) {
  const where = [spanOf(scope), ...(scope.filters ?? []).map((f) => `${f.field}「${f.value ?? ''}」`)].filter(Boolean).join('，')
  return (
    <div className="ask-figure" role="status">
      <p>{name}{where && `，${where}`}</p>
      <h2 className="ask-number">{valueOf(result, unit, percent)}</h2>
      <p className="hint">{own && `你說的「${said}」就是「${name}」。`}{text}</p>
      {result.groups && <table><thead><tr><th scope="col">{scope.by && 'field' in scope.by ? scope.by.field : '時間'}</th><th scope="col">{name}</th></tr></thead><tbody>{result.groups.map((g) => <tr key={g.label ?? ''}><th scope="row">{g.label ?? '（沒有填）'}</th><td>{g.value === null ? '－' : percent ? `${g.value}%` : numberOf(g.value)}</td></tr>)}</tbody></table>}
      {result.partial && <Hint>你只看得到部分資料，這裡只算你看得到的。</Hint>}
      {result.left.length > 0 && <p className="hint">{leftText(result).join('；')}。</p>}
      <p className="measure-acts"><a href={measureHref(db, id)} onClick={onOpen}>看怎麼算的</a><button className="link" onClick={onData}>改看表格裡的資料</button></p>
    </div>
  )
}
