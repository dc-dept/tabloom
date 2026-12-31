import type { Tab } from './ViewTabs.tsx'
import { go } from '../ui/place.ts'
import { signsFor } from '../../../shared/row/sign.ts'
import { CheckedOn, isStale } from '../care/CheckDialog.tsx'
import { type CoreParts, type EditParts, type GainParts, PAGE } from './tableParts.ts'
import { Popover, MenuItem } from '../ui/ui.tsx'
import { closeGains } from './gains.ts'

/** 電腦與手機上，負責人、新增、換頁與建議各放在哪裡。 */
export function placesOf(parts: CoreParts & EditParts & GainParts) {
  const {
    handed, quiet, db, table, view, tables, phone, cards, setDraft, setSearch, offset, setOffset, lasting, picking, setModal, setPanel, checked, version,
    tool, setTool, fixing, layout, keeper, isForm, details, question, config, dirty, sampling, queryKey, total, items, narrowed, gains, counts, gainsKey,
    byPill, status, ideas, setIdeas, gainsHidden, setGainsHidden, gain,
  } = parts
  const tabs: Tab[] = [
      { key: '', name: '全部資料', current: !view, open: () => { if (!view) { setDraft(null); setOffset(0); setTool(null); setSearch('') } go(db, table.name) } },
      ...table.views.map((v) => ({ key: v.id, name: v.name, kind: v.kind, current: v.id === view?.id, mine: v.mine, open: () => go(db, table.name, v.id) })),
      // 每個月的圖存在明細表，從填寫的這張表也找得到。
      ...details.flatMap((d) => d.views.filter((v) => v.kind === 'chart' || v.kind === 'overview').map((v) => ({ key: v.id, name: v.name, kind: v.kind, title: `在「${d.name}」`, open: () => go(db, d.name, v.id) }))),
    ]
  /** 報告裡放了別張表的，那些表的告示也要看得到。 */
  const signs = [...new Map([table, ...(layout?.page ? (config.tiles ?? []).flatMap((x) => tables.find((t) => t.name === x.table) ?? []) : [])].flatMap((t) => signsFor(t, tables)).map((s) => [s.table, s])).values()]
  // 先留好位置，讀到時旁邊的按鈕才不會跳走。
  const careLine = !isForm && <div className="care-line"><CheckedOn table={table} version={version} onEdit={keeper ? () => setModal({ type: 'check' }) : null} /></div>
  /** 電腦上資料上方最多兩排：誰負責、連到哪些表放到最下面，要看時才找得到，平常不和資料搶。 */
  const low = !phone && !isForm
  const pickable = cards && !layout && !!table.primaryKey && (table.can.update || table.can.delete) && total > 1
  const add = (short: boolean) => cards && !layout && table.can.insert && <button className="fab" data-guide="add" aria-label="＋ 新增一筆" onClick={() => setPanel({ row: null })}>＋ 新增{short ? '' : '一筆'}</button>
  /** 手機上，狀態那一排已經寫了有幾筆，新增放在搜尋那一排，不蓋住狀態。 */
  const beside = phone && cards && !layout && !!status && !table.limit && !checked.size && !picking && (!narrowed || byPill)
  /** 手機上正在勾選：告示、範例和建議先收起來，畫面留給清單。不選了就回來。 */
  const choosing = phone && cards && !layout && !isForm && (picking || checked.size > 0)
  /** 手機上名稱短的表，「換個畫面」放在名稱旁邊，清單上面就少一排。 */
  const brief = table.name.length * (Number(document.documentElement.style.getPropertyValue('--fs')) || 1) ** 2 <= 6
  const tucked = phone && brief && !isForm && tabs.length > 1
  /** 負責人在手機上的位置：名稱旁邊有空就放那裡；沒有狀態那一排就和「選取」同一排；都沒有就放在清單最後。 */
  // 手機的表名超過四個字，那一行就只留表名。
  const long = phone && table.name.length > 4
  const careAt = !phone ? 'title' : !tucked && brief && !long ? 'title' : layout ? (tucked ? 'none' : 'row') : cards && status ? 'foot' : 'row'
  /** 換頁。手機放在最後一張卡片後面，看完才會用到；放在上面會把「新增一筆」擠出畫面。 */
  const turn = (to: number) => { setOffset(to); document.querySelectorAll('.content, .cards').forEach((e) => { e.scrollTop = 0 }) }
  const pager = items > PAGE && (
    <span className="pager">
      <button disabled={offset === 0} aria-label="上一頁" onClick={() => turn(offset - PAGE)}>上一頁</button>
      {Math.floor(offset / PAGE) + 1} / {Math.ceil(items / PAGE)}
      <button disabled={offset + PAGE >= items} aria-label="下一頁" onClick={() => turn(offset + PAGE)}>下一頁</button>
    </span>
  )
  const offers = !quiet && !question && !sampling && !(counts && counts.key === `${queryKey} ${version}`) && (!view || (lasting && view.kind === 'grid')) && !gainsHidden && !(table.check?.mine && isStale(table)) && !quiet && !handed && !fixing && (lasting || (!dirty && !tool)) && total > 0 && gains.length > 0 && (
        <section className="gains" aria-label="這張表還能幫你">
          {/* 電腦上最有用的那一個直接看得到、按一下就做；其他的收在後面。 */}
          {!phone && <button className="link" data-use="gain" title={gains[0]!.why} onClick={() => gain(gains[0]!.action)}>{gains[0]!.text}</button>}
          {!phone && <div className="anchor"><button type="button" className="link more-ideas" aria-label="其他建議" aria-expanded={ideas} onClick={() => setIdeas(!ideas)}>{gains.length > 1 ? `還有 ${Math.min(3, gains.length) - 1} 個建議 ▾` : '▾'}</button>
            {ideas && <Popover onClose={() => setIdeas(false)} className="menu up">
              {gains.slice(1, 3).map((g) => <MenuItem key={g.text} text={g.text} hint={g.why ?? ''} onClick={() => { setIdeas(false); gain(g.action) }} />)}
              <MenuItem text="不再顯示這些建議" onClick={() => { setIdeas(false); closeGains(gainsKey); setGainsHidden(true) }} />
            </Popover>}</div>}
          {phone && <strong>還可以</strong>}
          {phone && gains.slice(0, 3).map((g) => <button key={g.text} data-use="gain" title={g.why} onClick={() => gain(g.action)}>{g.text}</button>)}
          {phone && <button className="icon" data-use="gain-close" aria-label="不再顯示這些建議" title="這張表不再顯示這些建議" onClick={() => { closeGains(gainsKey); setGainsHidden(true) }}>✕</button>}
        </section>
      )

  return { tabs, signs, careLine, low, pickable, add, beside, choosing, tucked, long, careAt, pager, offers }
}
