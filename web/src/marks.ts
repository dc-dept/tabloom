import { createContext, useContext, useMemo } from 'react'
import { paint } from '../../shared/look.ts'
import type { Row, Table } from '../../shared/types.ts'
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
/** 卡片只有一塊，格子的顏色也算在整張卡片上。 */
export const cardColor = ({ row, cells }: Painted) => row ?? Object.values(cells)[0]
