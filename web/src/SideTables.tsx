import { useCallback, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import { canArrange, type DatabaseContents, type Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { NameDialog } from './dialogs.tsx'
import { DeleteTableDialog, RenameTableDialog } from './TableDialogs.tsx'
import { MenuGroup, MenuItem, Popover } from './ui.tsx'

/** 打開選單的是哪張表或哪一組，以及放在哪裡。 */
type Menu = { left: number; top: number } & ({ table: Table } | { group: string })
/** 清單本身會捲動，選單放在裡面會被切掉，所以照按鈕的位置固定在畫面上。 */
const beside = (e: MouseEvent, room: number) => {
  const box = e.currentTarget.getBoundingClientRect()
  // 選單最高是畫面的六成。下面放不下時往上移，並開在旁邊，才不會蓋住按鈕而關不掉。
  const top = Math.max(8, Math.min(box.bottom, innerHeight - Math.min(room, innerHeight * 0.6 + 8)))
  return { left: top < box.bottom && box.right + 300 < innerWidth ? box.right + 4 : box.left, top }
}

/** 選單大約多高，下面放不下就往上移。 */
const roomOf = (t: Table) => 50 + (canArrange(t) ? 250 : 0) + (t.can.alter ? 100 : 0)
const placed = ({ left, top }: Menu) => ({ '--left': `${left}px`, '--top': `${top}px` }) as CSSProperties

const PinIcon = () => <svg className="pin-mark" viewBox="0 0 16 16" aria-label="已釘選" role="img"><path d="M5.5 2h5l-.7 4.2L12 8.5v1H4v-1l2.2-2.3zM8 9.5V14" /></svg>

/** 左側的表格：自己釘選的在最上面，再來是沒有分組的，最後是可以收起來的各組。 */
export function SideTables({ contents, current, onOpen, onMoved, reload }: { /** 正在看的那張改了名，或刪掉了。 */ onMoved: (to?: string) => void; contents: DatabaseContents; /** 正在看的那張表。 */ current: string | null; onOpen: (table: Table) => void; reload: () => Promise<void> }) {
  const api = useApi()
  const { groups, pinned } = contents, tables = contents.tables.filter((t) => !t.archived), archived = contents.tables.filter((t) => t.archived)
  const [shelf, setShelf] = useState(false)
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

  const row = (t: Table) => {
    const open = menu !== null && 'table' in menu && menu.table.name === t.name
    return (
      <li key={t.name} className="side-table" data-open={open || undefined} style={open ? placed(menu) : undefined} draggable={all.length > 0 && canArrange(t)}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.name); setDragged(t.name) }} onDragEnd={() => { setDragged(null); setOver(null) }}>
        <button className="ellipsis" title={t.name} onContextMenu={(e) => { e.preventDefault(); setMenu({ table: t, ...beside(e, roomOf(t)) }) }} aria-current={t.name === current ? 'page' : undefined} onClick={() => onOpen(t)}>{pinned.includes(t.name) && <PinIcon />}{t.draft ? <span>{t.name}</span> : t.name}{t.draft && <small className="side-stage">草稿</small>}</button>
        <button className="side-more" aria-label={`「${t.name}」的選項`} aria-expanded={open} onClick={(e) => setMenu(open ? null : { table: t, ...beside(e, roomOf(t)) })}>⋯</button>
        {open && tableMenu(t)}
      </li>
    )
  }
  const tableMenu = (t: Table) => {
    const on = pinned.includes(t.name), group = groups[t.name]
    return (
      <Popover className="menu" onClose={closeMenu}>
        {t.can.alter && <MenuItem text="改名" onClick={() => { closeMenu(); setChanging({ table: t }) }} />}
        <MenuItem text={on ? '取消釘選' : '釘選到最上面'} hint={on ? undefined : '只有你的畫面會變'} onClick={() => act(api.pinTable(t.name, !on))} />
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
      {top.length > 0 && <ul className="side-tables side-top" aria-label="你釘選的表格">{top.map(row)}</ul>}
      {(loose.length > 0 || dragged !== null && !!groups[dragged]) && <ul className="side-tables" aria-label="表格" {...drop(null)}>{loose.map(row)}{!loose.length && <li className="side-out hint">移出分組</li>}</ul>}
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
            <ul className="side-tables">{(closed ? shown.filter((t) => t.name === current) : shown).map(row)}</ul>
          </section>
        )
      })}
      {archived.length > 0 && (
        <section className="side-group" aria-label="封存區">
          <div className="side-group-head"><button className="side-fold" aria-expanded={shelf} title="很久沒有人用的表。只能看，隨時可以拿回來" onClick={() => setShelf(!shelf)}><i aria-hidden /><span className="ellipsis">封存區</span>{!shelf && <small>{archived.length}</small>}</button></div>
          <ul className="side-tables">{(shelf ? archived : archived.filter((t) => t.name === current)).map((t) => (
            <li key={t.name} className="side-table"><button className="ellipsis" title={t.name} aria-current={t.name === current ? 'page' : undefined} onClick={() => onOpen(t)}>{t.name}</button></li>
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
