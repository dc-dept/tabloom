import type pg from 'pg'
import type { createApp } from '../app.ts'
import { addDemo } from './demo.ts'
import { CALLBACK } from '../account/oidc.ts'

/** 試用站：第一位管理員建立帳號後，自動加入示範資料庫。 */
export async function setUpTrial(tabloom: Pick<Awaited<ReturnType<typeof createApp>>, 'app' | 'auth'>, pool: pg.Pool, url: string, connectionString: string) {
  /** owner 是平台的負責人，他的管理員身分只在這次登入，不存在資料庫。 */
  const ensureDemo = async (owner: string | null = null) => {
    try {
      const { rows: [admin] } = await pool.query<{ id: string }>(
        `select id::text from tabloom.users
          where (admin or id = $1) and active and not exists (select from tabloom.databases) order by tabloom.users.id limit 1`, [owner])
      if (admin) await addDemo(tabloom, pool, url, connectionString, admin.id)
    } catch (e) {
      // 沒有示範資料仍然可以登入，不要因此擋住使用者。
      console.error('無法建立示範資料：', e)
    }
  }
  // 在回應送出前完成，第一次進入時就看得到資料。
  tabloom.app.addHook('onSend', async (req, reply, payload) => {
    const accepted = req.routeOptions.url === '/api/invite/accept' && reply.statusCode === 200
    if (req.routeOptions.url === '/api/auth/launch' && reply.statusCode === 200 && typeof payload === 'string') {
      const { me } = JSON.parse(payload) as { me: { id: string; admin: boolean } | null }
      if (me?.admin) await ensureDemo(me.id)
    }
    if (accepted || req.routeOptions.url === CALLBACK) await ensureDemo()
  })
  await ensureDemo()
}
