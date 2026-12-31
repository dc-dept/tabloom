import { useEffect, useState } from 'react'
import type { Row, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'

/** 表裡最前面的幾筆，用來看每一欄的內容長什麼樣子；還沒讀完時是 null。 */
export function useSamples(table: Table | null): Row[] | null {
  const api = useApi()
  const [found, setFound] = useState<{ name: string; rows: Row[] } | null>(null)
  const name = table?.name
  useEffect(() => {
    if (!name) return
    const abort = new AbortController()
    api.query(name, { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 200 }, abort.signal)
      .then((page) => setFound({ name, rows: page.rows }), () => { if (!abort.signal.aborted) setFound({ name, rows: [] }) })
    return () => abort.abort()
  }, [api, name])
  return found && found.name === name ? found.rows : null
}

export const columnOf = (rows: Row[] | null, field: string) => (rows ?? []).map((r) => String(r.labels[field] ?? r.values[field] ?? ''))
