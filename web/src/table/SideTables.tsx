import { useCallback, useMemo, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import { canArrange, type DatabaseContents, type Table } from '../../../shared/types.ts'
import { bomIn, type Bom } from '../../../shared/view/bom.ts'
import { familyOf, topsOf } from '../../../shared/view/family.ts'
import { useApi } from '../api.ts'
import { linksOf, neighborsOf, togetherOf } from './diagram.ts'
import { NameDialog } from '../ui/dialogs.tsx'
import { DeleteTableDialog, RenameTableDialog } from './TableDialogs.tsx'
import { BarIcon, barIconOf, MenuGroup, MenuItem, Popover } from '../ui/ui.tsx'

/** 打開選單的是哪張表或哪一組，以及放在哪裡。 */
type Menu = { left: number; top: number } & ({ table: Table } | { group: string })
/** 清單本身會捲動，選單放在裡面會被切掉，所以照按鈕的位置固定在畫面上。 */
const beside = (e: MouseEvent, room: number) => {
  const box = e.currentTarget.getBoundingClientRect()
  // 選單最高是畫面的六成。下面放不下時往上移，並開在旁邊，才不會蓋住按鈕而關不掉。
  // 手機最下面那一排會蓋住選單，只能用到它的上緣。
  const bottom = document.querySelector('.bottombar')?.getBoundingClientRect().top || innerHeight
  const top = Math.max(8, Math.min(box.bottom, bottom - Math.min(room, innerHeight * 0.6 + 8)))
  return { left: top < box.bottom && box.right + 300 < innerWidth ? box.right + 4 : box.left, top }
}

/** 選單上最多列幾張連在一起的，其餘的到關係圖看。 */
const LINKED = 4
/** 選單大約多高，下面放不下就往上移。 */
const roomOf = (t: Table, linked: number) => 50 + (linked ? 80 + Math.min(linked, LINKED) * 37 : 0) + (canArrange(t) ? 250 : 0) + (t.can.alter ? 100 : 0)
const placed = ({ left, top }: Menu) => ({ '--left': `${left}px`, '--top': `${top}px` }) as CSSProperties

const PinIcon = () => <svg className="pin-mark" viewBox="0 0 16 16" aria-label="已釘選" role="img"><path d="M5.5 2h5l-.7 4.2L12 8.5v1H4v-1l2.2-2.3zM8 9.5V14" /></svg>

/** 左側的表格：自己釘選的在最上面，再來是沒有分組的，最後是可以收起來的各組。 */
export function SideTables({ contents, current, together, structure, onOpen, onMap, onTogether, onStructure, onMoved, reload }: { /** 打開關係圖，先亮出這張表。 */ onMap: (table: string) => void; /** 正在一起改的那一組，最上面是哪張表。 */ together: string | null; /** 把相連的表放在同一頁改。 */ onTogether: (top: string) => void; /** 正在展開的是用量寫在哪張表。 */ structure: string | null; onStructure: (bom: Bom) => void; /** 正在看的那張改了名，或刪掉了。 */ onMoved: (to?: string) => void; contents: DatabaseContents; /** 正在看的那張表。 */ current: string | null; onOpen: (table: Table) => void; reload: () => Promise<void> }) {
  const api = useApi()
  const { groups, pinned } = contents, tables = contents.tables.filter((t) => !t.archived), archived = contents.tables.filter((t) => t.archived)
  const [shelf, setShelf] = useState(false)
  const edges = useMemo(() => linksOf(contents.tables), [contents])
  const partners = useMemo(() => new Map([...new Set(edges.flatMap((e) => [e.from, e.to]))].map((name) => { const { to, from } = neighborsOf(name, edges); return [name, [...new Set([...to, ...from])]] })), [edges])
  const orders = useMemo(() => new Map<string, string[][]>(), [edges])
  const linkedTo = (name: string) => partners.get(name) ?? []
  /** 滑過或用鍵盤移到的那張；沒有時看正在看的那張。 */
  const [pointed, setPointed] = useState<string | null>(null)
  const at = pointed ?? current, near = at === null ? [] : linkedTo(at)
  const [folded, setFolded] = useState(contents.folded)
  const [menu, setMenu] = useState<Menu | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  /** 正在替哪些表取組名；from 是原本的組名。 */
  const [naming, setNaming] = useState<{ tables: string[]; from?: string } | null>(null)
  /** 正要改名或刪除哪一張。 */
  const [changing, setChanging] = useState<{ table: Table; drop?: boolean } | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [error, setError] = useState('')

  const act = (work: Promise<unknown>) => { closeMenu(); setError(''); work.then(reload).catch((e: Error) => setError(e.message)) }
  const top = pinned.flatMap((name) => tables.find((t) => t.name === name) ?? [])
  const rest = tables.filter((t) => !pinned.includes(t.name))
  const loose = rest.filter((t) => !groups[t.name])
  const all = [...new Set(tables.flatMap((t) => groups[t.name] ?? []))]
  const inside = (group: string) => tables.filter((t) => groups[t.name] === group)

  const fold = (group: string) => {
    const next = folded.includes(group) ? folded.filter((g) => g !== group) : [...folded, group]
    setFolded(next)
    // 沒記住也只是下次打開是展開的，不必打擾。
    api.fold(next).catch(() => {})
  }
  const move = (names: string[], group: string | null) => act(api.groupTables(names, group))
  const drop = (group: string | null) => ({
    'data-over': dragged !== null && over === (group ?? '') || undefined,
    onDragOver: (e: DragEvent) => { if (dragged === null) return; e.preventDefault(); setOver(group ?? '') },
    onDrop: (e: DragEvent) => { if (dragged === null) return; e.preventDefault(); if ((groups[dragged] ?? null) !== group) move([dragged], group); setDragged(null); setOver(null) },
  })

  /** 這張表所在的那一組，從哪張表開始挑、一共幾張；沒有就是 null。 */
  const sets = useMemo(() => new Map<string, { tops: string[]; names: string[]; count: number } | null>(), [contents])
  const setOf = (name: string) => {
    if (!sets.has(name)) { const tops = topsOf(tables, name), names = tops.length ? [tops[0]!.name, ...familyOf(tables, tops[0]!.name).map((p) => p.table.name)] : []; sets.set(name, tops.length ? { tops: tops.map((t) => t.name), names, count: names.length } : null) }
    return sets.get(name)!
  }
  const boms = useMemo(() => new Map(tables.flatMap((t) => { const b = bomIn(t, tables); return b ? [[t.name, b] as const] : [] })), [contents])
  /** 同一組表分散在好幾個分組時，入口只放一次。 */
  const offered = new Set<string>()
  const entry = (name: string) => {
    const set = setOf(name)
    if (!set || offered.has(set.tops[0]!)) return []
    offered.add(set.tops[0]!)
    return [<li key={`together ${name}`} className="side-together"><button title={`${set.names.map((n) => `「${n}」`).join('、')}放在同一頁改`} aria-current={together !== null && set.tops.includes(together) ? 'page' : undefined} onClick={() => onTogether(set.tops[0]!)}>一起改這 {set.count} 張表</button></li>]
  }
  /** 寫用量的那張表下面，放一個看整個結構的入口。 */
  const structureOf = (name: string) => {
    const b = boms.get(name)
    return b ? [<li key={`bom ${name}`} className="side-together"><button title={`從最上層展開到最底層，或反查用在哪裡（照「${name}」算）`} aria-current={structure === name ? 'page' : undefined} onClick={() => onStructure(b)}>一層一層展開</button></li>] : []
  }
  /** 連在一起的排在一起，左邊用一條線括起來。 */
  const rows = (list: Table[]) => {
    const names = list.map((t) => t.name), key = JSON.stringify(names)
    // 滑過每一列都會重畫，表很多時不必每次重排。
    if (!orders.has(key)) orders.set(key, togetherOf(names, edges))
    return orders.get(key)!.flatMap((group) => [...group.map((name, i) => row(list.find((t) => t.name === name)!, group.length < 2 ? undefined : i === 0 ? 'first' : i === group.length - 1 ? 'last' : 'mid')), ...(group.length > 1 ? entry(group[0]!) : []), ...group.flatMap((name) => structureOf(name))])
  }
  const row = (t: Table, run?: 'first' | 'mid' | 'last') => {
    const linked = linkedTo(t.name)
    const open = menu !== null && 'table' in menu && menu.table.name === t.name
    return (
      <li key={t.name} className="side-table" data-run={run} data-near={near.includes(t.name) && t.name !== current || undefined} data-open={open || undefined} onMouseEnter={() => setPointed(t.name)} onMouseLeave={() => setPointed(null)} onFocus={() => setPointed(t.name)} onBlur={() => setPointed(null)} style={open ? placed(menu) : undefined} draggable={all.length > 0 && canArrange(t)}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.name); setDragged(t.name) }} onDragEnd={() => { setDragged(null); setOver(null) }}>
        <button className="ellipsis" data-side={t.name} title={linked.length ? `${t.name}（和${linked.map((n) => `「${n}」`).join('、')}連在一起）` : t.name} onContextMenu={(e) => { e.preventDefault(); setMenu({ table: t, ...beside(e, roomOf(t, linked.length)) }) }} aria-current={t.name === current ? 'page' : undefined} onClick={() => onOpen(t)}><BarIcon kind={barIconOf(t.name)} /><span className="ellipsis">{t.name}</span>{pinned.includes(t.name) && <PinIcon />}{t.draft && <small className="side-stage">草稿</small>}</button>
        <button className="side-more" aria-label={`「${t.name}」的選項`} aria-expanded={open} onClick={(e) => setMenu(open ? null : { table: t, ...beside(e, roomOf(t, linked.length)) })}>⋯</button>
        {open && tableMenu(t)}
      </li>
    )
  }
  const tableMenu = (t: Table) => {
    const on = pinned.includes(t.name), group = groups[t.name], linked = linkedTo(t.name)
    return (
      <Popover className="menu" onClose={closeMenu}>
        {t.can.alter && <MenuItem text="改名" onClick={() => { closeMenu(); setChanging({ table: t }) }} />}
        <MenuItem text={on ? '取消釘選' : '釘選到最上面'} hint={on ? undefined : '只有你的畫面會變'} onClick={() => act(api.pinTable(t.name, !on))} />
        {linked.length > 0 && <>
          <MenuGroup text="連在一起的表" />
          {linked.slice(0, LINKED).map((n) => <MenuItem key={n} text={n} onClick={() => { closeMenu(); onOpen(contents.tables.find((x) => x.name === n)!) }} />)}
          {[...boms.values()].filter((b) => b.table === t || b.parts === t).map((b, _, { length }) => <MenuItem key={`bom ${b.table.name}`} text="一層一層展開" hint={length > 1 ? b.table.name : undefined} onClick={() => { closeMenu(); onStructure(b) }} />)}
          {setOf(t.name) && <MenuItem text={`一起改這 ${setOf(t.name)!.count} 張表`} onClick={() => { closeMenu(); onTogether(setOf(t.name)!.tops[0]!) }} />}
          <MenuItem text="看關係圖" hint={linked.length > LINKED ? `還有 ${linked.length - LINKED} 張` : undefined} onClick={() => { closeMenu(); onMap(t.name) }} />
        </>}
        {canArrange(t) && <>
          <MenuGroup text="分組（大家都看得到）" />
          {all.map((g) => <button key={g} aria-pressed={g === group} onClick={() => (g === group ? closeMenu() : move([t.name], g))}><span>{g === group ? '✓ ' : ''}{g}</span></button>)}
          <MenuItem text="＋ 新的一組" onClick={() => { closeMenu(); setNaming({ tables: [t.name] }) }} />
          {group && <MenuItem text="移出這一組" onClick={() => move([t.name], null)} />}
        </>}
        {t.can.alter && <>
          <MenuGroup text="很少用、不要了" />
          <MenuItem text="收進封存區" hint="只能看，隨時可以拿回來" onClick={() => act(api.decideIdle(t.name, 'archive'))} />
          <MenuItem text={t.kept ? '✓ 一直留著' : '一直留著'} hint="很久沒人用也不會自動封存" onClick={() => act(api.decideIdle(t.name, t.kept ? 'free' : 'keep'))} />
          <MenuItem danger text="刪除表格" onClick={() => { closeMenu(); setChanging({ table: t, drop: true }) }} />
        </>}
      </Popover>
    )
  }

  return (
    <div className="side-list">
      {top.length > 0 && <ul className="side-tables side-top" aria-label="你釘選的表格">{top.map((t) => row(t))}</ul>}
      {(loose.length > 0 || dragged !== null && !!groups[dragged]) && <ul className="side-tables" aria-label="表格" {...drop(null)}>{rows(loose)}{!loose.length && <li className="side-out hint">移出分組</li>}</ul>}
      {all.map((group) => {
        const own = inside(group), shown = own.filter((t) => !pinned.includes(t.name)), closed = folded.includes(group)
        // 每一張都釘在上面了，就不留空的一組。
        if (!shown.length) return null
        const open = menu !== null && 'group' in menu && menu.group === group
        return (
          <section key={group} className="side-group" aria-label={group} {...drop(group)}>
            <div className="side-group-head" data-open={open || undefined} style={open ? placed(menu) : undefined}>
              <button className="side-fold" aria-expanded={!closed} title={group} onClick={() => fold(group)}><i aria-hidden /><span className="ellipsis">{group}</span>{closed && <small>{shown.length}</small>}</button>
              {own.every(canArrange) && <button className="side-more" aria-label={`「${group}」這一組的選項`} aria-expanded={open} onClick={(e) => setMenu(open ? null : { group, ...beside(e, 130) })}>⋯</button>}
              {open && <Popover className="menu" onClose={closeMenu}>
                <MenuItem text="改名" onClick={() => { closeMenu(); setNaming({ tables: own.map((t) => t.name), from: group }) }} />
                <MenuItem text="拆掉這一組" hint="表格都還在" onClick={() => move(own.map((t) => t.name), null)} />
              </Popover>}
            </div>
            {/* 正在看的那張收起來時也留著，才知道自己在哪裡。 */}
            <ul className="side-tables">{rows(closed ? shown.filter((t) => t.name === current) : shown)}</ul>
          </section>
        )
      })}
      {archived.length > 0 && (
        <section className="side-group" aria-label="封存區">
          <div className="side-group-head"><button className="side-fold" aria-expanded={shelf} title="很久沒有人用的表。只能看，隨時可以拿回來" onClick={() => setShelf(!shelf)}><i aria-hidden /><span className="ellipsis">封存區</span>{!shelf && <small>{archived.length}</small>}</button></div>
          <ul className="side-tables">{(shelf ? archived : archived.filter((t) => t.name === current)).map((t) => (
            <li key={t.name} className="side-table"><button className="ellipsis" data-side={t.name} title={t.name} aria-current={t.name === current ? 'page' : undefined} onClick={() => onOpen(t)}>{t.name}</button></li>
          ))}</ul>
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {changing && !changing.drop && <RenameTableDialog table={changing.table} onClose={() => setChanging(null)}
        onDone={async (name) => { const here = changing.table.name === current; await reload(); if (here) onMoved(name) }} />}
      {changing?.drop && <DeleteTableDialog table={changing.table} onClose={() => setChanging(null)}
        onDone={async () => { if (changing.table.name === current) onMoved(); await reload() }} />}
      {naming && <NameDialog title={naming.from === undefined ? '新的一組' : '改組名'} action="儲存" initial={naming.from} onClose={() => setNaming(null)}
        onSubmit={async (name) => {
          await api.groupTables(naming.tables, name)
          // 收起來的組改了名，還是收著。
          if (naming.from !== undefined && folded.includes(naming.from)) { const next = [...folded.filter((g) => g !== naming.from), name.trim()]; setFolded(next); await api.fold(next) }
          await reload()
        }} />}
    </div>
  )
}
