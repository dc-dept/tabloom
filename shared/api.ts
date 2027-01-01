// 畫面和伺服器之間的每一個 API：網址、要送什麼、回傳什麼。各功能的寫在自己資料夾的 api.ts，兩邊都從這裡取型別，
// 所以只改一邊會通不過型別檢查。給外部程式用的 /api/v1 與 /mcp 不在這裡，它們的說明是 openapi.json。
import type { AccessApi } from './access/api.ts'
import type { AccountApi } from './account/api.ts'
import type { AiApi } from './ai/api.ts'
import type { SkillApi } from './ai/skills.ts'
import type { AskApi } from './ask/api.ts'
import type { CareApi } from './care/api.ts'
import type { DatabaseApi } from './database/api.ts'
import type { ImportApi } from './import/api.ts'
import type { LearnApi } from './learn/api.ts'
import type { MeasureApi } from './measure/api.ts'
import type { NotifyApi } from './notify/api.ts'
import type { PlatformApi } from './platform/api.ts'
import type { RowApi } from './row/api.ts'
import type { TableApi } from './table/api.ts'
import type { ViewApi } from './view/api.ts'

/** asks 是網址後面的 ?…，sends 是內容，gives 是回傳；沒有寫的就是沒有。 */
export interface Api extends AccessApi, AccountApi, AiApi, AskApi, CareApi, DatabaseApi, ImportApi, LearnApi, MeasureApi, NotifyApi, PlatformApi, RowApi, SkillApi, TableApi, ViewApi {}

export type Call = keyof Api
type Part<K extends Call, P extends string> = Api[K] extends Record<P, infer T> ? T : undefined
export type Asks<K extends Call> = Part<K, 'asks'>
export type Sends<K extends Call> = Part<K, 'sends'>
/** 沒有寫回傳什麼的，畫面只需要知道有沒有成功。 */
export type Gives<K extends Call> = Api[K] extends { gives: infer T } ? T : object

type Names<P extends string> = P extends `${string}:${infer N}/${infer Rest}` ? N | Names<Rest> : P extends `${string}:${infer N}` ? N : never
/** 網址裡用 : 開頭的那幾段。 */
export type In<K extends Call> = { [N in Names<K>]: string }
