// 開程式金鑰之前的檢查：選的是不是本人改得到的、有沒有用到重要的表。網頁上直接開的、申請核可後開的，都用這一份。
import { ownsTable, type ProgramSettings, type ProgramTable } from '../../shared/types.ts'
import { careOf } from '../care/care.ts'
import { UserError } from '../errors.ts'
import type { Context } from '../editing.ts'
import type { DatabaseParams, DbRequest } from '../formats.ts'
import { addMatch, checkGrant, ruleOf } from './programs.ts'
import { readGates } from '../access/gates.ts'

export const granting = ({ pool, platform, fresh, programs, load, canCreate, owner, alter, own }: Context) => {
  /** 選的要是本人改得到的；認出同一筆的欄位還沒有「不能重複」就順便加上，不必先去設定。only 是 check 時只檢查，什麼都不改。 */
  const granted = async (req: DbRequest, body: ProgramSettings, only?: 'check') => {
    if (platform) throw new UserError('從平台打開的 tabloom 收不到程式的請求，所以不能開這種金鑰。', 409)
    const { target, cat, access } = await load(req)
    if (body.create && !await canCreate(target, cat, access)) throw new UserError('你不能建立新表，所以程式也不能。', 403)
    for (const t of body.tables) {
      const table = checkGrant(cat, t)
      if (!table) continue
      const at = { params: { ...(req.params as DatabaseParams), table: t.table }, me: req.me, body: {} }
      if (!ownsTable(table)) throw new UserError(`「${t.table}」還沒有設定${t.match.map((m) => `「${m}」`).join('加')}不能重複，程式會分不出是哪一筆。請負責的 ${(await careOf(pool, target, cat, table, owner(at))).who} 在「避免重複或撞期」加上，再開金鑰。`, 409)
      if (only) continue
      await alter(at, (mine) => { own(at, mine) }, async (tx, now) => { const x = now.table(t.table); if (!ruleOf(x, t.match)) await addMatch(tx, now, x, t.match) }).catch((e: unknown) => {
        throw e instanceof UserError && e.status === 409 && e.message.startsWith('現有的資料') ? new UserError(`「${t.table}」裡已經有重複的${t.match.map((m) => `「${m}」`).join('加')}，程式會分不出是哪一筆。請先整理，或換一欄。`, 409) : e
      })
      fresh.touch((req.params as DatabaseParams).db, true)
    }
    return new Set(cat.tables.map((t) => t.name))
  }

  /** 直接開或改程式金鑰時，多用到重要的表就要先申請；本人就能同意的不必。 */
  const important = async (req: DbRequest, body: ProgramSettings, id?: string) => {
    const { database, user } = owner(req)
    const before = id === undefined ? null : await programs.settings(database, id)
    const wait = (await importantIn(pool, database, body, before)).filter((g) => !g.approvers.some((a) => a.user === user))
    if (wait.length) throw new UserError(`${wait.map((g) => `「${g.table}」`).join('、')}是重要的表，要負責的人同意才能讓程式寫。請到「系統對接」申請。`, 409)
  }
  return { granted, important }
}

/** 比原本多用到的重要的表。重要的意思是設了「要先同意才能改」；改法都寫在這裡，之後換標準只改這一處。 */
export async function importantIn(pool: Context['pool'], database: string, { tables, remove }: Pick<ProgramSettings, 'tables' | 'remove'>, before: Pick<ProgramSettings, 'tables' | 'remove'> | null) {
  const wider = (t: ProgramTable) => {
    const old = before?.tables.find((b) => b.table === t.table)
    return !old || (remove && !before!.remove) || [...t.fields, ...t.match].some((f) => !old.fields.includes(f) && !old.match.includes(f))
  }
  const used = new Set(tables.filter(wider).map((t) => t.table))
  return used.size ? (await readGates(pool, database)).filter((g) => used.has(g.table)) : []
}
