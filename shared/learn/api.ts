import type { Practice } from './practice.ts'
import type { Month, Reason, Sprout, ThanksPage, Worn } from './sprout.ts'
import type { Again, Samples } from './templates.ts'
import type { Clock, PlaygroundPlan } from '../types.ts'



export interface LearnApi {
  'GET /playground': { gives: PlaygroundPlan }
  'POST /playground/reset': { sends: { tables: string[] } }
  'GET /databases/:db/practice': { gives: Practice }
  'POST /databases/:db/practice': { sends: { level: number; clock: Clock }; gives: { table: string | null; practice: Practice } }
  'PUT /databases/:db/practice': { gives: Practice }
  'DELETE /databases/:db/practice': { gives: Practice }
  'GET /sprout': { gives: Sprout }
  'POST /sprout/skins': { sends: { skin: string }; gives: Sprout }
  'PUT /sprout/worn': { sends: Worn; gives: Sprout }
  'GET /sprout/thanks': { gives: ThanksPage }
  'POST /sprout/thanks': { sends: { to: string; why: Reason }; gives: Sprout }
  /** 最近六個月，舊的在前面。 */ 'GET /sprout/months': { gives: Month[] }
  'PUT /sprout/off': { sends: { off: boolean }; gives: Sprout }
  'POST /databases/:db/again': { sends: { table: string; changed: number; clock: Clock; draft?: boolean }; gives: Again & { table: string } }
  'POST /databases/:db/again/undo': { sends: Again }
  'POST /databases/:db/templates': { sends: { template: string; clock: Clock; hiddenFrom?: string[]; draft?: boolean }; gives: { table: string; tables: string[] } }
  'GET /databases/:db/tables/:table/samples': { asks: { edited: 'keep' | 'remove' }; gives: { samples: Samples | null } }
}
