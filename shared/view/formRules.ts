import { splitMulti, type CellValue, type Field, type FormConfig, type FormRule } from '../types.ts'

// 會變化的表單：依其他題的答案，決定這一題要不要問、要不要必填。
// 畫面與伺服器用同一套判斷。被藏起來的題目當作沒有答案，接在它後面的題目也跟著藏起來。

export type Rules = Pick<FormConfig, 'when' | 'must'>
type Question = Pick<Field, 'name' | 'kind' | 'required' | 'options'>

/** 可以用這一題的答案怎麼決定；空的就是不能用。 */
export const ruleOps = (kind: Field['kind']): FormRule['op'][] =>
  kind === 'select' || kind === 'multi' ? ['is'] : kind === 'checkbox' ? ['isTrue', 'isFalse'] : kind === 'number' ? ['gte', 'lt', 'filled'] : kind === 'other' || kind === 'masked' ? [] : ['filled']

const blank = (v: CellValue | undefined) => v === undefined || v === null || (typeof v === 'string' && !v.trim())

export function holds({ op, values = [] }: FormRule, kind: Field['kind'], answer: CellValue | undefined): boolean {
  if (op === 'isTrue' || op === 'isFalse') return (answer === true) === (op === 'isTrue')
  if (blank(answer)) return false
  if (op === 'is') return (kind === 'multi' ? splitMulti(answer) : [String(answer)]).some((v) => values.includes(v))
  if (op === 'filled') return true
  const [number, limit] = [Number(answer), Number(values[0])]
  return op === 'gte' ? number >= limit : number < limit
}

/** 還沒填完的條件，例如還沒選是哪個答案。 */
export const unfinished = ({ op, values = [] }: FormRule) => (op === 'is' && !values.length) || ((op === 'gte' || op === 'lt') && (!values[0]?.trim() || !Number.isFinite(Number(values[0]))))

/** 還能用的條件。那一題沒有問，或換了類型時，就當作沒有這個條件。資料庫規定要填的一定要問，不能藏。 */
export function ruleOf(questions: Question[], rules: Rules, name: string, key: 'when' | 'must'): FormRule | undefined {
  const rule = rules[key] && Object.hasOwn(rules[key], name) ? rules[key][name] : undefined
  const by = rule && rule.field !== name && questions.find((q) => q.name === rule.field)
  return by && ruleOps(by.kind).includes(rule.op) && !questions.find((q) => q.name === name)?.required ? rule : undefined
}

/** 照原本的順序，但決定別題的那一題一定排在前面。 */
export function inOrder<T extends Question>(questions: T[], rules: Rules): T[] {
  const done = new Set<T>(), started = new Set<T>()
  const place = (q: T) => {
    if (started.has(q)) return
    started.add(q)
    for (const key of ['when', 'must'] as const) {
      const rule = ruleOf(questions, rules, q.name, key)
      if (rule) place(questions.find((x) => x.name === rule.field)!)
    }
    done.add(q)
  }
  questions.forEach(place)
  return [...done]
}

/** 照現在的答案，要問的題目（依填寫的順序）與是不是必填。 */
export function questionsNow<T extends Question>(questions: T[], form: Rules & Pick<FormConfig, 'required'>, values: Record<string, CellValue | undefined>): { field: T; must: boolean }[] {
  const seen = new Set<string>(), shown = new Map<string, T>()
  return inOrder(questions, form).flatMap((q) => {
    // 兩題互相決定時，排在前面的那一題不受影響，才不會兩題都出不來。
    const check = (key: 'when' | 'must') => {
      const rule = ruleOf(questions, form, q.name, key)
      if (!rule || !seen.has(rule.field)) return undefined
      const by = shown.get(rule.field)
      return !!by && holds(rule, by.kind, Object.hasOwn(values, by.name) ? values[by.name] : undefined)
    }
    const asked = check('when') ?? true
    seen.add(q.name)
    if (!asked) return []
    shown.set(q.name, q)
    // 勾選沒有「沒填」的狀態，所以不能必填。
    return [{ field: q, must: q.kind !== 'checkbox' && (q.required || form.required.includes(q.name) || !!check('must')) }]
  })
}

/** 用這一題決定 name 會不會繞一圈回到自己。 */
export function dependsOn(questions: Question[], rules: Rules, from: string, name: string, seen = new Set<string>()): boolean {
  if (from === name) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (['when', 'must'] as const).some((key) => { const rule = ruleOf(questions, rules, from, key); return !!rule && dependsOn(questions, rules, rule.field, name, seen) })
}

/** 條件用到的欄位換成新的名稱；null 是不要了，條件跟著拿掉。 */
export function renameRules({ when, must }: Rules, to: (name: string) => string | null): Rules {
  const change = (rules?: Record<string, FormRule>) => rules && Object.fromEntries(Object.entries(rules).flatMap(([name, rule]) => {
    const [at, field] = [to(name), to(rule.field)]
    return at === null || field === null ? [] : [[at, { ...rule, field }]]
  }))
  return tidy({ when: change(when), must: change(must) })
}

/** 答案的選項改了名稱。merged 是併進原本就有的另一種，兩個都留著。 */
export function renameAnswers({ when, must }: Rules, field: string, names: ReadonlyMap<string, string>, merged = false): Rules {
  const change = (rules?: Record<string, FormRule>) => rules && Object.fromEntries(Object.entries(rules).map(([name, rule]) => [name,
    rule.field !== field || rule.op !== 'is' ? rule
      : { ...rule, values: [...new Set((rule.values ?? []).flatMap((v) => (!names.has(v) ? [v] : merged ? [names.get(v)!, v] : [names.get(v)!])))] }]))
  return tidy({ when: change(when), must: change(must) })
}

/** 存的人看不到的那幾題，原本的條件照舊；他自己設的優先。 */
export function mergeRules(saved: Rules, next: Rules, unseen: (name: string) => boolean): Rules {
  const own = renameRules(next, (name) => (unseen(name) ? null : name))
  const change = (key: 'when' | 'must') => ({ ...Object.fromEntries(Object.entries(saved[key] ?? {}).filter(([name, rule]) => unseen(name) || unseen(rule.field))), ...own[key] })
  return tidy({ when: change('when'), must: change('must') })
}

/** 沒有條件的表單，存的內容和以前一樣。 */
const tidy = ({ when, must }: Rules): Rules => ({ ...(when && Object.keys(when).length && { when }), ...(must && Object.keys(must).length && { must }) })

export const rulesIn = ({ when, must }: Rules) => [...Object.values(when ?? {}), ...Object.values(must ?? {})]
/** 去掉條件的表單設定，再換上新的。 */
export const withRules = (form: FormConfig, rules: Rules): FormConfig => { const { when: _, must: __, ...rest } = form; return { ...rest, ...rules } }
