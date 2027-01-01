// 原檔：上傳、列出、下載、清掉、找內容，以及一筆資料是從哪一份來的。
import { MAX_ORIGINAL } from '../../shared/row/originals.ts'
import { refHash } from '../../shared/row/pictures.ts'
import { UserError } from '../errors.ts'
import type { Access } from '../../shared/types.ts'
import { id, name, object, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'
import { getRow } from './rows.ts'

export const originalRoutes = ({ app, originals, load, owner, canUpload }: Context) => {
  const seat = (req: DbRequest, access: Access | null) => ({ ...owner(req), own: access === null })
  const one = object({ db: id, id }, ['db', 'id'])
  const LONGEST = Math.ceil(MAX_ORIGINAL / 3) * 4

  app.get('/api/databases/:db/originals', { schema: { querystring: object({ table: name }) } }, async (req) => {
    const { target, cat, access } = await load(req), { table } = req.query
    return originals.list(target, cat, seat(req, access), table === undefined ? null : cat.table(table).name)
  })
  app.post('/api/databases/:db/originals',
    { bodyLimit: LONGEST + 4096, schema: { body: object({ name: { type: 'string', maxLength: 400 }, data: { type: 'string', maxLength: LONGEST }, picture: { type: 'string', maxLength: 100 } }, ['name', 'data']) } },
    async (req) => {
      await canUpload(req, '檔案')
      const { name, data, picture } = req.body
      // 是不是他看得到的圖，app.ts 已經先看過。
      if (picture !== undefined && !refHash(picture)) throw new UserError('圖片的代號不對，請重新上傳。')
      return { id: await originals.add(owner(req), name, Buffer.from(data, 'base64'), picture ?? null) }
    })
  app.post('/api/databases/:db/originals/find', { schema: { body: object({ search: { type: 'string', maxLength: 500 } }, ['search']) } }, async (req) => {
    const { target, cat, access } = await load(req)
    return { found: await originals.find(target, cat, seat(req, access), req.body.search, 20) }
  })
  app.get('/api/databases/:db/originals/:id', { schema: { params: one, querystring: object({ from: { type: 'string', pattern: '^\\d{1,7}$' } }) } }, async (req) => {
    const { target, cat, access } = await load(req)
    const { file, pieces, next } = await originals.text(target, cat, seat(req, access), req.params.id, Number(req.query.from ?? 0))
    return { file, pieces, next }
  })
  app.get('/api/databases/:db/originals/:id/content', { schema: { params: one } }, async (req, reply) => {
    const { target, cat, access } = await load(req), { data } = await originals.open(target, cat, seat(req, access), req.params.id)
    // 和附件一樣，一律當成不知道是什麼的資料，瀏覽器不會在 tabloom 的網址上打開它（fileRoutes.ts）。
    return reply.type('application/octet-stream').header('content-disposition', 'attachment').header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").send(data)
  })
  app.post('/api/databases/:db/originals/:id/clear', { schema: { params: one } }, async (req) => {
    await load(req)
    await originals.clear(owner(req), req.params.id)
    return {}
  })
  app.get('/api/databases/:db/tables/:table/rows/:id/originals', async (req) => {
    const { target, cat, access } = await load(req), table = cat.table(req.params.table), { id } = req.params as { id: string }
    // 看不到那一筆的，和沒有那一筆一樣。
    await getRow(target, cat, table, id)
    return originals.basis(target, cat, seat(req, access), table.name, id)
  })
}
