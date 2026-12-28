import type pg from 'pg'
import type { createApp } from './app.ts'
import { addDemo } from './demo.ts'

/** 試用站：第一位管理員建立帳號後，自動加入示範資料庫。 */
export async function setUpTrial(tabloom: Awaited<ReturnType<typeof createApp>>, pool: pg.Pool, url: string, connectionString: string) {
  const ensureDemo = async () => {
    try {
      const { rows: [admin] } = await pool.query<{ id: string }>(
        `select id::text from tabloom.users
          where admin and active and not exists (select from tabloom.databases) order by tabloom.users.id limit 1`)
      if (admin) await addDemo(tabloom, url, connectionString, admin.id)
    } catch (e) {
      // 沒有示範資料仍然可以登入，不要因此擋住使用者。
      console.error('無法建立示範資料：', e)
    }
  }
  // 在回應送出前完成，第一次進入時就看得到資料。
  tabloom.app.addHook('onSend', async (req, reply) => {
    if (req.routeOptions.url === '/api/invite/accept' && reply.statusCode === 200) await ensureDemo()
  })
  await ensureDemo()
}
