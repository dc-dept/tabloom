import type { Guide, Handed, Leaving } from './handoff.ts'
import type { Mission } from './missions.ts'
import type { ReadersPage } from './readers.ts'
import type { Advice, Care, Clock, IdleAction, News, Proposal, Quiet, Report, Settled, Suggestion, Suspect, TableCheck, Week } from '../types.ts'



export interface CareApi {
  'PUT /databases/:db/tables/:table/idle': { sends: { to: IdleAction } }
  'GET /databases/:db/tables/:table/advice': { gives: Advice[] }
  'POST /databases/:db/tables/:table/advice/decline': { sends: { keys: string[][] } }
  'GET /databases/:db/readers': { gives: ReadersPage }
  'POST /databases/:db/tables/:table/suspects': { gives: Suspect[] }
  'POST /databases/:db/tables/:table/settle': { sends: { keys: string[]; undo?: boolean } }
  'GET /databases/:db/missions': { gives: Mission[] }
  'POST /databases/:db/tables/:table/mission': {}
  'DELETE /databases/:db/missions/:id': {}
  'PUT /databases/:db/missions/:id/unknown': { sends: { key: string; on: boolean } }
  'POST /databases/:db/missions/:id/seen': {}
  'GET /databases/:db/suggestions': { gives: Record<string, Suggestion[]> }
  'GET /databases/:db/news': { gives: News }
  'POST /databases/:db/news/seen': { sends: { at: string } }
  'POST /databases/:db/weekly': { sends: { clock: Clock; ago: number; unseen?: boolean }; gives: Week }
  'POST /databases/:db/weekly/seen': { sends: Clock }
  'GET /databases/:db/tables/:table/check/people': { gives: { people: string[] } }
  'PUT /databases/:db/tables/:table/check': { sends: TableCheck }
  'POST /databases/:db/tables/:table/check': {}
  'GET /databases/:db/tables/:table/care': { gives: Care }
  'GET /databases/:db/quiet': { gives: Quiet[] }
  'GET /databases/:db/reports': { gives: Report[] }
  'POST /databases/:db/tables/:table/reports': { sends: { row: string; note: string; changes?: Proposal[] } }
  'POST /databases/:db/reports/:id/done': { sends: { how?: Settled; reply?: string; undo?: boolean } }
  'POST /databases/:db/reports/seen': { sends: { ids: string[] } }
  'POST /databases/:db/tables/:table/guide': { sends: Clock; gives: Guide }
  'GET /databases/:db/handed': { gives: Handed[] }
  'POST /databases/:db/tables/:table/handed': {}
  'GET /databases/:db/leaving': { gives: Leaving[] }
  'GET /databases/:db/tables/:table/heirs': { gives: Leaving }
  'PUT /databases/:db/leaving': { sends: { items: { table: string; to: string }[] } }
}
