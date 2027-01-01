import { useEffect, useMemo, useRef, useState } from 'react'
import { grouped, times, type Bom, type BomLine, type BomList, type BomPart, type BomTree } from '../../../shared/view/bom.ts'
import { bareName } from '../../../shared/learn/templates.ts'
import { useApi } from '../api.ts'
import { useFresh } from '../notify/fresh.ts'
import { bomHref, linkTo, tableHref } from '../ui/place.ts'
import { Hint } from '../ui/ui.tsx'

/** 和「一起改」同樣的寬度分界：清單收起來、改成一欄。 */
const NARROW = 1100, SMALL = 600
/** 一次畫幾列；再多就請他打開要看的那一層。 */
const ROWS = 500, ENDS = 100
/** 整份不到這麼多筆時，一開始就全部展開。 */
const FEW = 60

interface Shown { key: string; line: BomLine; part: BomPart; depth: number; total: string | null; open: boolean; more: boolean }

/** 一層連一層的資料：從最上層展開到最底層，或反查一個用在哪裡。例如成品與零件。 */
export function Structure({ db, bom, chosen, n, up }: { db: string; bom: Bom; /** 挑好的那一筆。 */ chosen: string | undefined; /** 要做幾個。 */ n: string | undefined; up: boolean }) {
  const api = useApi(), parts = bom.parts.name, by = bom.table.name
  const [search, setSearch] = useState(''), [list, setList] = useState<BomList | null>(null), [tree, setTree] = useState<BomTree | null>(null)
  const [error, setError] = useState(''), [version, setVersion] = useState(0), [picking, setPicking] = useState(false)
  const [count, setCount] = useState(n ?? '1'), [all, setAll] = useState(false)
  /** 和一開始的樣子不同的那幾層。 */
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  const page = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e!.contentRect.width))
    watch.observe(page.current!)
    return () => watch.disconnect()
  }, [])
  const small = width > 0 && width < SMALL, narrow = width > 0 && width < NARROW

  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(() => api.bomList(parts, by, search, abort.signal).then(setList, (e: Error) => { if (!abort.signal.aborted) setError(e.message) }), search ? 200 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, parts, by, search, version])
  // 手機先挑；電腦右邊有位置，先打開第一個成品。正在找的時候不要跟著換。
  const first = useRef<string>(undefined)
  if (first.current === undefined && !search && list) first.current = list.rows[0]?.id
  const id = chosen ?? (small || !width ? undefined : first.current)
  useEffect(() => {
    if (id === undefined) return setTree(null)
    const abort = new AbortController()
    api.bom(parts, id, by, up, abort.signal).then((t) => { setTree(t); setError('') }, (e: Error) => { if (!abort.signal.aborted) { setTree(null); setError(e.message) } })
    return () => abort.abort()
  }, [api, parts, by, id, up, version])
  useEffect(() => { setFlipped(new Set()); setAll(false) }, [id, up])
  useEffect(() => setCount(n ?? '1'), [n, id])
  useFresh([parts, by], () => setVersion((v) => v + 1), { version })

  const now = tree?.root.id === id && tree?.up === up ? tree : null
  const valid = /^\d{1,12}(\.\d{1,6})?$/.test(count.trim()), made = up || !valid ? '1' : count.trim()
  const href = (to: { row?: string; n?: string; up?: boolean }) => bomHref(db, parts, by, to)
  const go = (row: string | undefined) => { location.hash = href({ ...(row !== undefined && { row }), up }); setPicking(false) }
  const shape = useMemo(() => {
    const next = new Map<string, BomLine[]>()
    for (const l of now?.lines ?? []) { const same = next.get(l.from); if (same) same.push(l); else next.set(l.from, [l]) }
    return { next, of: new Map(now?.parts.map((p) => [p.id, p])) }
  }, [now])
  const { shown, over } = useMemo(() => {
    const list: Shown[] = []
    let more = false
    const few = (now?.lines.length ?? 0) <= FEW && !small
    const walk = (from: string, path: string, depth: number, total: string | null) => {
      for (const line of shape.next.get(from) ?? []) {
        if (list.length >= ROWS) { more = true; return }
        const part = shape.of.get(line.to)
        if (!part) continue
        const key = `${path}/${line.row}`, open = !part.end && flipped.has(key) !== few, here = total === null || line.qty === null ? null : times(total, line.qty)
        list.push({ key, line, part, depth, total: here, open, more: !part.end })
        if (open) walk(line.to, key, depth + 1, here)
      }
    }
    if (now && !now.loop) walk(now.root.id, '', 0, made)
    return { shown: list, over: more }
  }, [now, shape, flipped, made, small])
  const flip = (key: string) => setFlipped((s) => { const next = new Set(s); if (!next.delete(key)) next.add(key); return next })

  const ends = now?.parts.filter((p) => p.end) ?? [], depth = now?.parts.reduce((m, p) => Math.max(m, p.level), 0) ?? 0
  const unitOf = (p: { unit?: string }) => { const unit = up ? now?.root.unit : p.unit; return unit ? ` ${unit}` : '' }
  const sum = (p: BomPart) => { const t = times(p.total, made); return t === null ? '算不出來' : `${grouped(t)}${unitOf(p)}` }

  const picker = (
    <nav className="family-list" aria-label={`挑一筆${parts}`}>
      <h2>{search ? bareName(parts) : '最上層'}</h2>
      <input type="search" aria-label="找" placeholder="找名稱或代號" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul>{list?.rows.map((r) => <li key={r.id}><button aria-current={r.id === id ? 'true' : undefined} onClick={() => go(r.id)}>{r.label}{r.code && <small><span>{r.code}</span></small>}</button></li>)}</ul>
      {list && !list.rows.length && <Hint>{search ? `沒有找到「${search}」。` : `「${by}」還沒有資料。`}</Hint>}
      {list && list.total > list.rows.length && <Hint>還有 {(list.total - list.rows.length).toLocaleString()} 筆，打幾個字找。</Hint>}
    </nav>
  )
  const name = (p: BomPart) => <><a href={linkTo(db, parts, p.id)}>{p.label}</a>{p.code && <> <small>{p.code}</small></>}</>

  return (
    <div className="family bom" ref={page} data-narrow={narrow || undefined} data-small={small || undefined}>
      {(small ? id === undefined : !narrow) && picker}
      {(!small || id !== undefined) && <div className="family-page">
        {small ? <button className="link" onClick={() => go(undefined)}>‹ 換一個</button>
          : narrow && <div className="anchor"><button aria-expanded={picking} onClick={() => setPicking(!picking)}>換一個 ▾</button>{picking && <div className="family-drop">{picker}</div>}</div>}
        {error && <p className="error" role="alert">{error}</p>}
        {now && <>
          <header className="family-title"><h1>{now.root.label}{now.root.code && <> <small>{now.root.code}</small></>}</h1>
            {!up && <label className="bom-count">做 <input inputMode="decimal" aria-label="做幾個" aria-invalid={!valid || undefined} value={count} onChange={(e) => { setCount(e.target.value); if (/^\d{1,12}(\.\d{1,6})?$/.test(e.target.value.trim())) history.replaceState(null, '', href({ row: now.root.id, n: e.target.value.trim() })) }} /> {now.root.unit ?? '個'}</label>}</header>
          <nav className="family-tabs" aria-label="看哪一邊">
            <a href={href({ row: now.root.id, n: valid ? count.trim() : undefined })} aria-current={!up ? 'page' : undefined}>包含哪些</a>
            <a href={href({ row: now.root.id, up: true })} aria-current={up ? 'page' : undefined}>用在哪裡</a>
          </nav>
          {now.loop ? <div className="error" role="alert"><p>{now.loop.map((l) => l.label).join(' → ')} → {now.loop[0]!.label}，繞一圈又用到自己，所以算不出用量。</p>
            <p>改掉其中一筆就好：{now.loop.slice(0, 5).map((l) => <a key={l.row} href={linkTo(db, by, l.row)}>「{l.label}」那一筆</a>)}</p></div>
            : !now.parts.length ? <Hint>{up ? '沒有用在別的上層。' : '下面沒有東西，它就是最底層。'}</Hint> : <>
              <Hint className="hint bom-says">{[`共 ${depth} 層、${now.parts.length.toLocaleString()} 種`, now.blank > 0 && `有 ${now.blank.toLocaleString()} 筆沒填用量，合計不完整`, now.ignored.length > 0 && `「${now.ignored.join('、')}」沒有算進去`, now.partial && '只算你看得到的資料'].filter(Boolean).join('。')}。</Hint>
              <div className="bom-sides">
                <section aria-label="一層一層"><header><h2>一層一層看</h2></header>
                  <table><thead><tr><th>{up ? '用在' : bareName(parts)}</th>{!small && <th className="num">{up ? '這裡用' : '每一個上層用'}</th>}<th className="num">{up ? '每一個總共用' : '合計用量'}</th></tr></thead>
                    <tbody>{shown.map((s) => (
                      <tr key={s.key}><td style={{ paddingLeft: Math.min(s.depth, 9) * (small ? 14 : 24) }}><div>{s.more ? <button className="bom-open" aria-expanded={s.open} aria-label={`${s.part.label}的${up ? '上' : '下'}一層`} onClick={() => flip(s.key)}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden><path d="M6 3.5 10.5 8 6 12.5" /></svg></button> : <span className="bom-open" />}<span>{name(s.part)}{small && <> <small>{up ? '這裡用' : '每個用'} {s.line.qty === null ? '沒填' : grouped(s.line.qty)}</small></>}</span></div></td>
                        {!small && <td className="num">{s.line.qty === null ? '沒填' : grouped(s.line.qty)}</td>}<td className="num">{s.total === null ? '算不出來' : `${grouped(s.total)}${up ? unitOf(s.part) : s.line.unit ? ` ${s.line.unit}` : unitOf(s.part)}`}</td></tr>
                    ))}</tbody></table>
                  {over && <Hint>先列 {ROWS} 列。收起幾層，就看得到後面的。</Hint>}
                </section>
                <section aria-label={up ? '最上層每一個用' : '最底層總共要'}><header><h2>{up ? '最上層每一個用' : '最底層總共要'}</h2><span className="hint">{ends.length.toLocaleString()}</span></header>
                  <table><thead><tr><th>{bareName(parts)}</th><th className="num">{up ? '總共用' : '合計用量'}</th></tr></thead>
                    <tbody>{ends.slice(0, all ? undefined : ENDS).map((p) => <tr key={p.id}><td><div><span>{name(p)}{p.places > 1 && !up && <small className="bom-note">用在 {p.places.toLocaleString()} 個地方，已加在一起</small>}{p.short && <small className="bom-note">{p.total !== null ? '不完整' : now.blank ? '用量沒填，或單位不同' : '單位不同，不能相加'}</small>}</span></div></td><td className="num">{sum(p)}</td></tr>)}</tbody></table>
                  {ends.length > ENDS && !all && <button className="link" onClick={() => setAll(true)}>列出全部 {ends.length.toLocaleString()} 種</button>}
                </section>
              </div></>}
          <a className="link family-more" href={tableHref(db, by)}>打開「{by}」</a>
        </>}
      </div>}
    </div>
  )
}
