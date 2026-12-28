import { useEffect, useState } from 'react'

export interface Place { db: string; table: string; view: string }

/** 網址記住目前的資料庫、表格與檢視，重新整理或分享連結時會回到同一處。 */
function read(): Place {
  try {
    const [db = '', table = '', view = ''] = location.hash.slice(1).split('/').map(decodeURIComponent)
    return { db, table, view }
  } catch {
    return { db: '', table: '', view: '' }
  }
}

export const go = (...parts: (string | undefined)[]) => {
  location.hash = parts.filter((p) => p !== undefined && p !== '').map((p) => encodeURIComponent(p!)).join('/')
}

export function usePlace() {
  const [place, setPlace] = useState(read)
  useEffect(() => {
    const onHash = () => setPlace(read())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  return place
}
