import { useEffect, useState } from 'react'
import type { Ask, SeeAsk, MeasureAsk, ShareAsk, TellAsk } from '../../../shared/ai/ask.ts'
import type { Change, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { Dialog } from '../ui/ui.tsx'
import { AskFields } from './AskFields.tsx'
import { AskGuests } from './AskGuests.tsx'
import { AskRemove } from './AskRemove.tsx'
import { AskRestore } from './AskRestore.tsx'
import { AskMeasure, AskTell } from './AskTell.tsx'

/** 打開 AI 給的連結：它想做什麼，看過按「對」才做。 */
export function AskDialog({ ask, tables, onPart, onShare, onSee, onDone, onClose }: { ask: string; tables: Table[]; onPart: () => Promise<void>; /** 換成填好的邀請畫面。 */ onShare: (asked: ShareAsk) => void; /** 換成選好的「誰看得到」。 */ onSee: (asked: SeeAsk) => void; /** undo 是改回去用的；沒有就不能復原。 */ onDone: (table: string, undo: Change | null, message: string) => void; onClose: () => void }) {
  const api = useApi()
  const [asked, setAsked] = useState<Exclude<Ask, ShareAsk | SeeAsk | TellAsk | MeasureAsk> | null>(null), [telling, setTelling] = useState<TellAsk | MeasureAsk | null>(null), [error, setError] = useState('')
  useEffect(() => { api.openAsk(ask).then((a) => (a.about === 'share' ? onShare(a) : a.about === 'see' ? onSee(a) : a.about === 'tell' || a.about === 'measure' ? setTelling(a) : setAsked(a)), (e: Error) => setError(e.message)) }, [api, ask])
  if (telling?.about === 'measure') return <AskMeasure ask={ask} asked={telling} onClose={onClose} />
  if (telling) return <AskTell ask={ask} asked={telling} table={tables.find((t) => t.name === telling.table)} onClose={onClose} />
  const table = tables.find((t) => t.name === asked?.table)
  if (!asked || !table) return <Dialog title="AI 請你確認" onClose={onClose}>{error || asked ? <p className="error" role="alert">{error || `找不到「${asked!.table}」，可能改名或刪除了。`}</p> : <p className="hint">讀取中…</p>}<div className="actions"><button onClick={onClose}>關閉</button></div></Dialog>
  const shared = { table, onClose }
  return asked.about === 'fields' ? <AskFields {...shared} asked={asked} onPart={onPart} onDone={(message) => onDone(table.name, null, message)} />
    : asked.about === 'guests' ? <AskGuests {...shared} asked={asked} onPart={onPart} onDone={(message) => onDone(table.name, null, message)} />
    : asked.about === 'remove' ? <AskRemove {...shared} asked={asked} tables={tables} onDone={(undo, message) => onDone(table.name, undo, message)} />
    : <AskRestore {...shared} asked={asked} onDone={(undo, message) => onDone(table.name, undo, message)} />
}
