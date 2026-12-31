import { useEffect, useRef, useState } from 'react'
import { tableNamed, type FieldHint, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { kindFromName } from './FieldEditor.tsx'

/** 名稱沒有正好對到哪張表時，問別張表同樣的欄位是怎麼填的；停下來才問，問過的不再問。 */
export function useHints(names: string[], tables: Table[]) {
  const api = useApi()
  const [hints, setHints] = useState<Record<string, FieldHint | null>>({})
  const asked = useRef(new Set<string>())
  const wanted = JSON.stringify([...new Set(names.map((n) => n.trim()).filter((n) => n && kindFromName(n) === 'text' && !tableNamed(n, tables)))])
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const n of JSON.parse(wanted) as string[]) {
        if (asked.current.has(n)) continue
        asked.current.add(n)
        // 問不到就照名稱判斷，不必告訴使用者。
        api.hint(n).then((h) => setHints((all) => ({ ...all, [n]: h })), () => {})
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [api, wanted])
  return (name: string) => hints[name.trim()] ?? undefined
}
