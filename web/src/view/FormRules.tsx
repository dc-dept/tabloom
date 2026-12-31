import { Hint } from '../ui/ui.tsx'
import { dependsOn, inOrder, ruleOf, ruleOps, unfinished, type Rules } from '../../../shared/view/formRules.ts'
import type { Field, FormConfig, FormRule } from '../../../shared/types.ts'

// 表單設定裡「依其他題的答案」的部分：什麼時候問、什麼時候必填。

/** 剛選好要看哪一題時，先給最常用的。 */
const newRule = (f: Field): FormRule => { const op = ruleOps(f.kind)[0]!; return { field: f.name, op, ...(['is', 'gte', 'lt'].includes(op) && { values: [] }) } }

const say = ({ field, op, values = [] }: FormRule) => `「${field}」${op === 'is' ? `是${values.map((v) => `「${v}」`).join('或') || '…'}`
  : op === 'isTrue' ? '有勾' : op === 'isFalse' ? '沒有勾' : op === 'filled' ? '有填' : op === 'gte' ? `到 ${values[0] || '…'} 以上` : `不到 ${values[0] || '…'}`}`

/** 這一題現在的條件，用一句話說。 */
export function ruleText(asked: Field[], form: FormConfig, name: string) {
  const [when, must] = [ruleOf(asked, form, name, 'when'), ruleOf(asked, form, name, 'must')]
  return [when && `${say(when)}才問`, must && `${say(must)}就必填`].filter(Boolean).join('；')
}

/** 存之前說出還沒填完的是哪一題。 */
export function unfinishedRule(asked: Field[], form: Rules) {
  for (const f of asked) for (const key of ['when', 'must'] as const) {
    const rule = ruleOf(asked, form, f.name, key)
    if (rule && unfinished(rule)) return `「${f.name}」還沒${rule.op === 'is' ? `選「${rule.field}」是哪個答案` : `填「${rule.field}」是多少`}${key === 'when' ? '時才問' : '時必填'}。`
  }
  return null
}

/** 可以決定這一題的其他題；會繞一圈的不列。 */
export const deciders = (asked: Field[], form: Rules, name: string) => asked.filter((f) => f.name !== name && ruleOps(f.kind).length > 0 && !dependsOn(asked, form, f.name, name))

export function RuleEditor({ field, asked, form, onChange }: { field: Field; asked: Field[]; form: FormConfig; onChange: (form: FormConfig) => void }) {
  const choices = deciders(asked, { when: form.when, must: form.must }, field.name)
  const always = form.required.includes(field.name)
  const set = (key: 'when' | 'must', rule: FormRule | null, required = form.required.filter((n) => n !== field.name)) => {
    const { [field.name]: _, ...rest } = form[key] ?? {}
    onChange({ ...form, ...(key === 'must' && { required }), [key]: rule ? { ...rest, [field.name]: rule } : rest })
  }
  const [when, must] = [ruleOf(asked, form, field.name, 'when'), ruleOf(asked, form, field.name, 'must')]
  // 排在後面的題目決定前面的，填寫時會換順序，先說清楚。
  const moved = [when, must].find((r) => r && asked.findIndex((f) => f.name === r.field) > asked.indexOf(field) && inOrder(asked, form).findIndex((f) => f.name === r.field) < inOrder(asked, form).indexOf(field))
  const pick = (rule: FormRule | undefined) => (
    <>{choices.map((f) => <option key={f.name} value={`看${f.name}`}>看「{f.name}」的答案</option>)}
      {rule && !choices.some((f) => f.name === rule.field) && <option value={`看${rule.field}`}>看「{rule.field}」的答案</option>}</>)
  const chosen = (value: string) => newRule(choices.find((f) => f.name === value.slice(1))!)
  return (
    <div className="form-rule">
      <label>什麼時候問「{field.name}」？
        <select value={when ? `看${when.field}` : ''} onChange={(e) => set('when', e.target.value ? chosen(e.target.value) : null)}>
          <option value="">一直都問</option>{pick(when)}
        </select>
      </label>
      {when && <Answer verb="才問" rule={when} by={asked.find((f) => f.name === when.field)!} onChange={(r) => set('when', r)} />}
      {field.kind !== 'checkbox' && <>
        <label>{when ? '問的時候，' : ''}一定要填嗎？
          <select value={must ? `看${must.field}` : always ? '要' : ''} onChange={(e) => { const v = e.target.value; const others = form.required.filter((n) => n !== field.name); set('must', v.startsWith('看') ? chosen(v) : null, v === '要' ? [...others, field.name] : others) }}>
            <option value="">不一定要填</option><option value="要">一定要填</option>{pick(must)}
          </select>
        </label>
        {must && <Answer verb="必填" rule={must} by={asked.find((f) => f.name === must.field)!} onChange={(r) => set('must', r)} />}
      </>}
      {moved && <Hint>填的時候，「{moved.field}」會排到「{field.name}」前面。</Hint>}
    </div>
  )
}

/** 是哪個答案。 */
function Answer({ rule, by, verb, onChange }: { rule: FormRule; by: Field; verb: string; onChange: (rule: FormRule) => void }) {
  const values = rule.values ?? []
  // 選項後來拿掉的也列出來，才看得到、也取消得了。
  if (rule.op === 'is') return (
    <div className="ideas" role="group" aria-label={`「${by.name}」是哪個答案${verb}`}>
      <span className="hint">是這個答案{verb}（可以選好幾個）：</span>
      {[...new Set([...by.options ?? [], ...values])].map((o) => <button type="button" key={o} aria-pressed={values.includes(o)} onClick={() => onChange({ ...rule, values: values.includes(o) ? values.filter((v) => v !== o) : [...values, o] })}>{o}{!by.options?.includes(o) && '（已經沒有這個選項）'}</button>)}
    </div>
  )
  if (by.kind === 'checkbox') return (
    <select aria-label={`「${by.name}」怎麼樣${verb}`} value={rule.op} onChange={(e) => onChange({ field: rule.field, op: e.target.value as FormRule['op'] })}>
      <option value="isTrue">有勾{verb}</option><option value="isFalse">沒有勾{verb}</option>
    </select>
  )
  if (by.kind === 'number') return (
    <div className="rule-number">
      <select aria-label={`「${by.name}」怎麼樣${verb}`} value={rule.op} onChange={(e) => { const op = e.target.value as FormRule['op']; onChange({ field: rule.field, op, ...(op !== 'filled' && { values }) }) }}>
        <option value="gte">這個數字以上{verb}</option><option value="lt">不到這個數字{verb}</option><option value="filled">有填{verb}</option>
      </select>
      {rule.op !== 'filled' && <input aria-label={`「${by.name}」多少${verb}`} inputMode="decimal" placeholder="例如 5000" value={values[0] ?? ''} onChange={(e) => onChange({ ...rule, values: [e.target.value.replaceAll(',', '').trim()] })} />}
    </div>
  )
  return <Hint>「{by.name}」有填{verb}。</Hint>
}
