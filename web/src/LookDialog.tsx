import { useState } from 'react'
import { COLORS, type Field, type Look, type NumberStyle, type Row, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Cell } from './Grid.tsx'
import { Chip, Dialog } from './ui.tsx'

type Choice = NumberStyle | 'money'
const NUMBERS: [Choice, string][] = [
  ['plain', '一般數字（1,234）'], ['money', '金額（NT$1,234）'], ['percent', '百分比（填 25，顯示 25%）'], ['ratio', '百分比（填 0.25，顯示 25%）'],
  ['bar', '進度條（填 0 到 100）'], ['stars', '星等（填 0 到 5）'],
]
const DATES: [NonNullable<Look['style']>, string][] = [['plain', '一般（2026/12/28）'], ['weekday', '加上星期（2026/12/28（一））'], ['roc', '民國年（115/12/28）']]

/** 一欄的內容要怎麼顯示。只改變畫面，不改變資料。 */
export function LookDialog({ table, field, samples, onClose, onDone }: { table: Table; field: Field; samples: Row[]; onClose: () => void; onDone: () => Promise<void> }) {
  const api = useApi()
  const [look, setLook] = useState<Look>(field.look ?? {})
  const { error, busy, run } = useAction(async () => {
    const { style, decimals, prefix, unit, colors } = look
    await api.saveLook(table.name, field.name, {
      ...(style && style !== 'plain' && { style }), ...(decimals !== undefined && { decimals }), ...(prefix && { prefix }), ...(unit && { unit }),
      ...(colors && Object.keys(colors).length && { colors }),
    })
    await onDone()
  }, onClose)
  const filled = samples.filter((r) => ![null, undefined, ''].includes(r.values[field.name] as null)).slice(0, 3)
  const choice: Choice = look.prefix && (look.style ?? 'plain') === 'plain' ? 'money' : (look.style as NumberStyle) ?? 'plain'
  const shown = { ...field, look }

  return (
    <Dialog title={field.options ? `「${field.name}」標籤的顏色` : `「${field.name}」要怎麼顯示`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        {field.kind === 'number' && (
          <>
            <label>顯示成
              <select autoFocus value={choice} onChange={(e) => {
                const next = e.target.value as Choice
                setLook({ ...look, style: next === 'money' ? 'plain' : next, prefix: next === 'money' ? look.prefix || 'NT$' : undefined })
              }}>{NUMBERS.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>
            </label>
            {choice !== 'stars' && (
              <div className="look-parts">
                <label>小數
                  <select value={look.decimals ?? ''} onChange={(e) => setLook({ ...look, decimals: e.target.value === '' ? undefined : Number(e.target.value) })}>
                    <option value="">照原本的</option><option value="0">不顯示小數</option><option value="1">1 位</option><option value="2">2 位</option><option value="3">3 位</option>
                  </select>
                </label>
                {choice === 'money' && <label>前面加上<input maxLength={10} value={look.prefix ?? ''} placeholder="例如 NT$、US$" onChange={(e) => setLook({ ...look, prefix: e.target.value })} /></label>}
                {(choice === 'plain' || choice === 'money') && <label>後面加上單位<input maxLength={10} value={look.unit ?? ''} placeholder="例如 件、小時" onChange={(e) => setLook({ ...look, unit: e.target.value })} /></label>}
              </div>
            )}
          </>
        )}
        {(field.kind === 'date' || field.kind === 'datetime') && (
          <label>寫法
            <select autoFocus value={look.style ?? 'plain'} onChange={(e) => setLook({ ...look, style: e.target.value as Look['style'] })}>
              {DATES.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
            </select>
          </label>
        )}
        {(field.kind === 'select' || field.kind === 'multi') && (
          <ul className="option-colors">
            {field.options!.map((o) => (
              <li key={o}>
                <Chip field={shown} value={o} />
                <Swatches label={`「${o}」的顏色`} value={look.colors?.[o]} onChange={(color) => {
                  const { [o]: was, ...rest } = look.colors ?? {}
                  setLook({ ...look, colors: was === color ? rest : { ...rest, [o]: color } })
                }} />
              </li>
            ))}
          </ul>
        )}
        {!field.options && filled.length > 0 && (
          <p className="notice look-sample" role="status">看起來會是：{filled.map((r) => <span key={r.id}><Cell field={shown} row={r} terms={[]} due={false} /></span>)}</p>
        )}
        {field.options && <p className="hint">選過顏色的標籤會比較醒目；再按一次同一個顏色，就恢復成原本的淡色。</p>}
        <p className="hint">只改變畫面，資料本身不變。大家看到的都一樣。</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy}>儲存</button>
        </div>
      </form>
    </Dialog>
  )
}

export function Swatches({ label, value, onChange }: { label: string; value?: number; onChange: (color: number) => void }) {
  return (
    <span className="swatches" role="group" aria-label={label}>
      {COLORS.map((name, i) => <button type="button" key={name} data-hue={i} aria-label={name} title={name} aria-pressed={value === i} onClick={() => onChange(i)} />)}
    </span>
  )
}
