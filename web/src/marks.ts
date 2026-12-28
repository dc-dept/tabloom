import { createContext, useContext, useMemo } from 'react'
import { paint } from '../../shared/look.ts'
import type { Field, Row, Table } from '../../shared/types.ts'
import { clock } from './api.ts'

/** 目前登入的人，「是我自己」的條件會用到。 */
export const MyEmail = createContext('')

type Painted = ReturnType<typeof paint>

/** 算出每一筆要上的顏色。 */
export function usePaint(table: Table) {
  const email = useContext(MyEmail)
  return useMemo(() => {
    const eyes = { today: clock().today, email }
    return (row: Row): Painted => (table.marks.length ? paint(table.fields, table.marks, row, eyes) : { cells: {} })
  }, [table, email])
}

/** 放在元素上的屬性，樣式見 style.css 的 [data-mark]。 */
export const tint = (color: number | undefined) => (color === undefined ? {} : { 'data-mark': '', 'data-hue': color })
/** 內容是標籤的欄位，只標一格時直接換標籤的顏色；整列的底色不變。 */
export const marksChip = (f: Field) => f.kind === 'select' || f.kind === 'person'
/** 某一格的底色與標籤的顏色。 */
export function cellPaint(f: Field, row: Row, { cells, row: whole }: Painted): { base?: number; chip?: number } {
  return marksChip(f) && row.values[f.name] ? { base: whole, chip: cells[f.name] } : { base: cells[f.name] ?? whole }
}
/** 卡片只有一塊，格子的顏色也算在整張卡片上。 */
export const cardColor = ({ row, cells }: Painted) => row ?? Object.values(cells)[0]
