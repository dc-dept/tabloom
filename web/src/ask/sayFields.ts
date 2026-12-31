import type { SayField } from '../../../shared/ask/say.ts'
import type { CellValue, Field } from '../../../shared/types.ts'
import { personName } from '../ui/format.ts'

const KINDS = ['text', 'number', 'date', 'checkbox', 'select', 'person']
/** 說得出內容的欄位；圖片、附件、連結與算出來的不行。 */
export const canSayField = (f: Field) => !f.readonly && !f.primaryKey && !f.lookup && KINDS.includes(f.kind)
const optionsOf = (f: Field) => (f.options ?? []).map((value) => ({ value, name: f.kind === 'person' ? personName(f, value) : value }))
/** 人員說的是畫面上看得到的名字，不是 email。 */
export const sayFields = (fields: Field[]): SayField[] => fields.filter(canSayField).map((f) => ({ name: f.name, kind: f.kind === 'person' ? 'select' : f.kind as SayField['kind'], ...(f.options && { options: optionsOf(f).map((o) => o.name) }) }))
/** 聽到的內容換成要存的。 */
export const storedOf = (fields: Field[], values: Record<string, string | boolean | null> = {}): Record<string, CellValue> => Object.fromEntries(Object.entries(values).map(([name, value]) => {
  const f = fields.find((x) => x.name === name)!
  return [name, f.kind === 'person' ? optionsOf(f).find((o) => o.name === value)?.value ?? null : value]
}))
export const saidText = (value: string | boolean | null) => (value === null ? '空白' : value === true ? '是' : value === false ? '否' : value)
/** 填表單時的例子：用前兩格真的有的名稱。 */
export const fillExample = (fields: Field[]) => sayFields(fields).slice(0, 2).map((f) => `${f.name}${f.options?.[0] ?? ({ number: '三', date: '下週五', checkbox: '是' } as Record<string, string>)[f.kind] ?? '…'}`).join('，')
/** 說完改到的那幾格亮一下，眼睛才找得到；表格、清單與開著的那一筆都找。 */
export const flash = (changes: { id: string; values: Record<string, unknown> }[]) => setTimeout(() => {
  for (const { id, values } of changes) {
    const row = document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`), cells = Object.keys(values).flatMap((n) => {
      const at = `[data-field="${CSS.escape(n)}"]`, head = row?.closest('table')?.querySelector<HTMLTableCellElement>(`thead th${at}`)
      return [head && (row as HTMLTableRowElement).cells[head.cellIndex], document.querySelector('.panel .record-field' + at)].filter((x) => !!x)
    })
    row?.scrollIntoView({ block: 'nearest' })
    for (const el of cells.length ? cells : row ? [row] : []) {
      const mark = (to: string) => ({ boxShadow: `inset 0 0 0 2px ${to}` }), color = getComputedStyle(el).getPropertyValue('--accent') || '#1c5546'
      el.animate([mark(color), mark(color), mark('transparent')], { duration: 3200, easing: 'ease-in' })
    }
  }
}, 60)
