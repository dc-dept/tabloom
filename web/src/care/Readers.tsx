import { useEffect, useState } from 'react'
import { READER_DAYS, type Readers, type ReadersPage } from '../../../shared/care/readers.ts'
import { useApi } from '../api.ts'
import { tableHref } from '../ui/place.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 首頁只列最多人看的幾張。 */
const FEW = 3

function useReaders() {
  const api = useApi()
  const [page, setPage] = useState<ReadersPage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api.readers().then((p) => { if (live) setPage(p) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [api])
  return { page, error }
}

function List({ db, tables, onOpen }: { db: string; tables: Readers[]; onOpen?: () => void }) {
  return (
    <ul className="shelf readers">{tables.map((t) => (
      <li key={t.table}><a href={tableHref(db, t.table)} onClick={onOpen}>
        <strong className="ellipsis">{t.table}</strong>
        <span className="hint">{t.people === null ? '看的人還不多' : <><b>{t.people.toLocaleString()} 位以上</b>{t.from.length > 0 && `，來自${t.from.slice(0, 3).join('、')}${t.from.length > 3 ? '等部門' : ''}`}</>}</span>
      </a></li>
    ))}</ul>
  )
}

/** 首頁：自己維護的表有人在看。都還很少人看時不顯示，免得每次打開都看到一排「看的人還不多」。 */
export function HomeReaders({ db }: { db: string }) {
  const { page } = useReaders()
  const [all, setAll] = useState(false)
  const busy = page?.tables.filter((t) => t.people !== null) ?? []
  if (!busy.length) return null
  return (
    <section aria-label="大家在用你的資料"><h2>大家在用你的資料</h2>
      <Hint>最近 {READER_DAYS} 天打開過，或讓 AI 查過的同事</Hint>
      <List db={db} tables={busy.slice(0, FEW)} />
      {page!.tables.length > Math.min(busy.length, FEW) && <button className="link" onClick={() => setAll(true)}>看每一張表</button>}
      {all && <ReadersDialog db={db} onClose={() => setAll(false)} />}
    </section>
  )
}

export function ReadersDialog({ db, onClose }: { db: string; onClose: () => void }) {
  const { page, error } = useReaders()
  return (
    <Dialog title="大家在用你的資料" onClose={onClose}>
      <Hint>最近 {READER_DAYS} 天打開過，或讓 AI 查過的同事，不含你自己。只有大概的人數，不會列出是誰；人太少的部門也不寫出來。</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      {!page && !error && <p className="hint">正在讀取…</p>}
      {page && <List db={db} tables={page.tables} onOpen={onClose} />}
      {page && !page.teams && <Hint>系統管理員設好群組後，會寫出來自哪些部門。</Hint>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
