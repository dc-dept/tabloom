// 還原備份之後，先沒有恢復、等管理者決定的。
export type HeldKind = 'user' | 'admin' | 'group' | 'member' | 'share' | 'limit' | 'draft' | 'database' | 'owner' | 'key' | 'account' | 'program' | 'hook' | 'mail'
/** who 是人、群組、金鑰或資料庫的名稱；about 依種類是哪個群組、哪張表、能做什麼，或為什麼停下來。 */
export interface Held { id: string; kind: HeldKind; who: string; about: string; database: { id: string; name: string } | null }
export interface RestoredPage {
  /** 什麼時候還原的；沒有要看的就是 null。 */
  at: string | null
  /** 有沒有還原前的可以比。false 是還原到別的地方，人的權限照備份，要請系統管理員看過。 */
  compared: boolean
  items: Held[]
  /** 還在整理、先不開放的資料庫。 */
  closed: string[]
}
/** 一項要怎麼說：恢復的話會怎樣。 */
export function heldText({ kind, who, about }: Pick<Held, 'kind' | 'who' | 'about'>): { title: string; more: string } {
  const gone = about === 'gone' ? '還原前已經刪除' : about === 'new' ? '還原到別的地方，所以先停著' : '還原前改過，備份裡是舊的內容'
  switch (kind) {
    case 'user': return { title: who, more: '帳號在備份之後停用了' }
    case 'admin': return { title: who, more: '備份之後不再是系統管理員' }
    case 'group': return { title: who, more: `備份之後離開群組「${about}」` }
    case 'member': return { title: who, more: about === 'edit' ? '備份之後改成只能看' : '備份之後移除了' }
    case 'share': return { title: `群組「${who}」`, more: about === 'edit' ? '備份之後改成只能看' : '備份之後停止分享' }
    case 'limit': return { title: who, more: `備份之後「${about}」改過看得到的範圍` }
    case 'draft': return { title: `「${who}」`, more: '備份之後改回草稿，只有受邀的人看得到' }
    case 'database': return { title: `「${who}」`, more: '備份之後移除了，先封存' }
    case 'owner': return { title: who, more: '還原前是管理者，但換不回去，請確認現在由誰管理' }
    case 'key': return { title: `查詢金鑰「${who}」`, more: gone }
    case 'account': return { title: `資料庫帳號「${who}」`, more: gone }
    case 'program': return { title: `程式金鑰「${who}」`, more: gone }
    case 'hook': return { title: `自動化「${who}」`, more: `會通知其他系統，${gone}` }
    case 'mail': return { title: `定時送出「${who}」`, more: gone }
  }
}
