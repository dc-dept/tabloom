import { useRef } from 'react'
import { flushSync } from 'react-dom'
import type { EditableKind } from '../../../shared/types.ts'
import { isComposing } from '../ui/ui.tsx'

/** 依欄位名稱猜類型，新手不必先弄懂每種類型的差別。 */
export function kindFromName(name: string): EditableKind {
  if (/時間$/.test(name)) return 'datetime'
  if (/(日期|日|生日|期限)$/.test(name) && !/每日|平日/.test(name)) return 'date'
  if (/^(是否|已|有無)|完成$|嗎$/.test(name)) return 'checkbox'
  if (/(數量|金額|價格|單價|費用|預算|成本|總計|小計|人數|次數|工時|分數|庫存|年齡)$/.test(name)) return 'number'
  if (/(備註|說明|描述|內容|地址)$/.test(name)) return 'longtext'
  if (/(標籤|專長|興趣)$/.test(name)) return 'multi'
  if (/(狀態|類別|分類|類型|等級|優先順序|部門)$/.test(name)) return 'select'
  if (/(附件|檔案|規格書|說明書|掃描檔)$/.test(name)) return 'file'
  if (/(圖片|照片|相片|圖檔)$/.test(name)) return 'image'
  return 'text'
}

export interface Option { name: string; was?: string }

/** 單選與複選的選項；按 Enter 接著輸入下一個。 */
export function OptionsEditor({ options, onChange }: { options: Option[]; onChange: (options: Option[]) => void }) {
  const box = useRef<HTMLFieldSetElement>(null)
  const add = (at: number) => {
    // 同步更新，按 Enter 後馬上打的字才不會落在上一格。
    flushSync(() => onChange(options.toSpliced(at, 0, { name: '' })))
    box.current?.querySelectorAll('input')[at]?.focus()
  }
  return (
    <fieldset ref={box}>
      <legend>可以挑選的選項</legend>
      {options.map((o, i) => (
        <div className="option" key={i}>
          <input aria-label={`選項 ${i + 1}`} placeholder={`選項 ${i + 1}`} value={o.name} onChange={(e) => onChange(options.with(i, { ...o, name: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || isComposing(e)) return
              e.preventDefault()
              if (o.name.trim()) add(i + 1)
            }} />
          <button type="button" className="icon" aria-label={`移除選項「${o.name}」`} onClick={() => onChange(options.toSpliced(i, 1))}>✕</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => add(options.length)}>＋ 新增選項</button>
    </fieldset>
  )
}
