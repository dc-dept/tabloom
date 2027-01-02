import type { WhySees } from '../../shared/access/why.ts'
import { BEST, OVERDUE } from '../database/databases.ts'
import type { Context } from '../editing.ts'
import { UserError } from '../errors.ts'
import type { DatabaseParams, DbRequest } from '../formats.ts'
import { GROUP } from '../table/meta.ts'

// 「為什麼他看不到」：照實際判斷的順序一條一條看，第一條成立的就是答案（docs/permissions.md 的判斷順序）。
// 讀的都是真正拿來授權的資料（members、BEST、blocked、drafts、存下來的限制），不另外算一套。

export const createWhy = ({ pool, databases, load, sharing }: Context) => {
  const why = async (req: DbRequest, name: string, asked: string): Promise<WhySees> => {
    const db = (req.params as DatabaseParams).db
    if (!await sharing.canShare(req, name)) throw new UserError('只有這張表的負責人與資料庫的管理者可以查別人為什麼看不到。', 403)
    const { cat } = await load(req), table = cat.table(name), owner = await databases.owner(db), manager = owner === req.me!.id
    const who = asked.normalize('NFKC').trim().toLowerCase()
    const { rows: [u] } = await pool.query<{ id: string; email: string; active: boolean; company: boolean }>(
      'select id::text, email, active, oidc_subject is not null as company from tabloom.users where email = $1', [who])
    // 負責人只管這一張表：誰有沒有帳號、是不是被移除過，只有管理者知道。
    const outside = (line: string): WhySees => ({ who, sees: 'none', lines: [manager ? line : '他還不能用這個資料庫。'], fix: manager ? '在「邀請同事、設定權限」邀請他，或分享給他在的群組。' : '請資料庫的管理者邀請他。' })
    if (!u) return outside(`找不到 ${who} 這個帳號，他可能還沒登入過 tabloom。`)
    if (u.id === owner) return { who: u.email, sees: 'all', lines: ['他是這個資料庫的管理者，看得到全部。'] }
    if (!u.active) return outside('他的帳號停用了，不能登入。')
    const { rows: [blocked] } = await pool.query('select from tabloom.blocked where database_id = $1 and user_id = $2', [db, u.id])
    // 期限到了的人很快就被整理掉（他一打開就整理，另外每小時一次），成員那一筆不在了，所以看紀錄：最近一次是因為期限到了而不能用，之後管理者沒有另外給過。
    // 和他本人看到「期限到了」用的是同一種紀錄（review.ts 的 ended）。
    const { rows: [over] } = await pool.query(
      `select from tabloom.access_events o where o.database_id = $1 and o.user_id = $2 and o.what = 'lose' and o.why = 'overdue'
          and not exists (select from tabloom.access_events e where e.database_id = o.database_id and e.user_id = o.user_id and e.id > o.id and e.what in ('get', 'lose', 'change') and not coalesce(e.about -> 'to', e.about -> 'from') ? 'group')
          and not exists (select from tabloom.members m where m.database_id = o.database_id and m.user_id = o.user_id) limit 1`, [db, u.id])
    if (over) return { who: u.email, sees: 'none', lines: ['他的期限到了，所以先進不來：邀請時設了期限，或換過部門（或離開後又回來）之後沒有人確認要留下他。'], fix: manager ? '在「邀請同事、設定權限」重新邀請他；他也在分享到的群組裡時，在群組底下按「讓他也能用」。' : '請資料庫的管理者重新邀請他。' }
    if (blocked) return { ...outside('他以前被移除過，所以就算在分享到的群組裡也看不到。'), ...(manager && { fix: '在「邀請同事、設定權限」的群組底下按「讓他也能用」，或重新個別邀請他。' }) }
    const { rows: [m] } = await pool.query<{ own: boolean; late: boolean; moved: boolean; personal: boolean }>(
      `select m.share_id is null as personal, m.share_id is null and m.username is null as own, m.share_id is null and m.until is not null and m.until <= now() as late,
              m.share_id is null and m.asked_at is not null and m.asked_at <= ${OVERDUE} as moved
         from tabloom.members m where m.database_id = $1 and m.user_id = $2`, [db, u.id])
    // 他在哪幾個分享到的群組裡；照哪一個和實際授權用同一段 BEST。
    const { rows: groups } = await pool.query<{ share: string; name: string; everyone: boolean; best: boolean }>(
      `with ${BEST} select s.id::text as share, g.name, g.claim is not distinct from '*' as everyone, exists (select from best b where b.share_id = s.id) as best
         from tabloom.shares s join tabloom.groups g on g.id = s.group_id join tabloom.group_people p on p.group_id = s.group_id and p.user_id = $2 where s.database_id = $1 order by g.name`, [db, u.id, null])
    const personal = !!m?.personal, via = personal ? undefined : groups.find((g) => g.best)
    if (!personal && !via) {
      const { rows: shared } = await pool.query<{ name: string; everyone: boolean }>(`select g.name, g.claim is not distinct from '*' as everyone from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1 order by g.name`, [db])
      if (shared.some((g) => g.everyone) && !u.company) return outside('這個資料庫有分享給全公司，但他不是用公司帳號登入的，不算在內。')
      return outside(shared.length ? `沒有個別邀請他，他也不在分享到的群組（${shared.map((g) => g.name).join('、')}）裡。` : '沒有個別邀請他，這個資料庫也沒有分享給任何群組。')
    }
    if (m?.late) return { who: u.email, sees: 'none', lines: ['個別邀請他時設了期限，期限已經到了。'], fix: manager ? '在「邀請同事、設定權限」延長他的期限。' : '請資料庫的管理者延長期限。' }
    // 調部門或回來之後要管理者確認還要不要留；過了期限沒有人確認，就先進不來（和 BEST 同一個條件）。
    if (m?.moved) return { who: u.email, sees: 'none', lines: ['他換過部門（或離開後又回來），要確認還要不要讓他用；過了期限沒有人確認，所以先進不來。'], fix: manager ? '在「邀請同事、設定權限」的權限檢查確認要留下他。' : '請資料庫的管理者在權限檢查確認要留下他。' }
    if (m?.own) return { who: u.email, sees: 'unknown', lines: ['他用自己的資料庫帳號，看得到什麼由資料庫管理者在 PostgreSQL 決定，tabloom 不知道。'] }
    const target = via ? GROUP + via.share : u.id, called = via ? `群組「${via.name}」` : '他'
    const lines = [via ? `他是透過群組「${via.name}」進來的。` : '他是個別邀請進來的，照他自己的設定，不照群組。']
    const others = via && !via.everyone ? groups.filter((g) => !g.best && !g.everyone) : []
    if (others.length) lines.push(`他也在${others.map((g) => `「${g.name}」`).join('')}，同時在兩個群組時照比較嚴的「${via!.name}」。`)
    const result = (sees: WhySees['sees'], line: string, fix?: string): WhySees => ({ who: u.email, sees, lines: [line, ...lines], ...(fix && { fix }) })
    const draft = (await cat.meta.drafts()).find((d) => d.name === name)
    if (draft && !draft.open.includes(u.id) && !draft.open.includes(target)) return result('none', '這張表還是草稿，只有建立的人、受邀的人與管理者看得到。', '按表名旁邊的「草稿」，邀請他先看，或變成正式。')
    const limit = (await cat.meta.savedLimits(name)).find((l) => l.user === target)?.limit
    const more = others.length ? '要只讓他多看，個別邀請他，再改他看得到的。' : undefined
    if (limit?.hidden) return result('none', `這張表對${called}設成整張看不到。`, more ?? '在「誰看得到」選「整張表」，改成看得到。')
    const own = new Set(table.fields.map((f) => f.name)), columns = Object.entries(limit?.columns ?? {}).filter(([c]) => own.has(c))
    const parts = [
      ...(limit?.filters.length ? ['只看得到符合條件的幾筆'] : []),
      ...(columns.some(([, as]) => as === 'hide') ? [`看不到${columns.filter(([, as]) => as === 'hide').map(([c]) => `「${c}」`).join('')}`] : []),
      ...(columns.some(([, as]) => as === 'mask') ? [`${columns.filter(([, as]) => as === 'mask').map(([c]) => `「${c}」`).join('')}遮住一部分`] : []),
    ]
    if (parts.length) return result('part', `${called}看這張表時，${parts.join('，')}。`, more ?? '在「誰看得到」選那一欄或整張表就能改。')
    return result('all', '這張表沒有對他收起任何東西，他應該看得到全部。', '如果他還是看不到，請他重新整理；還是不行就按「給意見」回報。')
  }
  return { why }
}
