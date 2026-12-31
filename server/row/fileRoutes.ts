// 圖片與附件。
import { Readable } from 'node:stream'
import { MAX_FILE } from '../../shared/row/files.ts'
import { MAX_READ } from '../../shared/row/pictures.ts'
import { type Attached, MAX_CHANGES } from '../../shared/types.ts'
import { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import * as rows from './rows.ts'
import { seen, type Wanted } from '../access/seen.ts'
import { type Params, object, type DbRequest, type DatabaseParams, list, name, str, id, type TableParams, ids } from '../formats.ts'
import type { Context } from '../editing.ts'

export const fileRoutes = ({ app, pictures, proposals, history, files, load, canCreate, owner, STALLED }: Context) => {
  /** 只存圖檔並回傳代號；要再存進某一格，別人才看得到，所以能修改任何一張表的人都能傳。 */
  const canUpload = async (req: Parameters<typeof load>[0], what: string) => {
    const { target, cat, access } = await load(req)
    if (!cat.tables.some((t) => t.can.insert || t.can.update || t.can.alter) && !await canCreate(target, cat, access)) throw new UserError(`你只能看，不能上傳${what}。`, 403)
  }
  app.post<Params & { Body: { data: string; thumb?: string } }>('/api/databases/:db/images',
    { bodyLimit: 4 * 1024 * 1024, schema: { body: object({ data: { type: 'string', maxLength: 4 * 1024 * 1024 }, thumb: { type: 'string', maxLength: 400 * 1024 } }, ['data']) } },
    async (req) => {
      await canUpload(req, '圖片')
      return { value: await pictures.save(req.params.db, req.me!.id, req.body.data, req.body.thumb) }
    })

  // 圖片與檔案的代號，畫面上在哪一筆看到的。
  const hash = { type: 'string', pattern: '^[0-9a-f]{64}$' }
  /** 本人現在打得開哪幾個：表上看得到的，加上等他同意的。 */
  const opens = async (req: DbRequest, target: Db, cat: Catalog, wanted: Wanted[]) => {
    const asked = await proposals.showing(target, cat, owner(req), wanted)
    return new Set([...asked, ...await seen(target, cat, history, (req.params as DatabaseParams).db, wanted.filter((w) => !asked.has(w.hash)))])
  }
  /** 一頁有很多張小圖，所以一次問好幾張；用 POST，瀏覽器不會存下來，權限收回後就打不開。 */
  app.post<Params & { Body: { small: boolean; images: Wanted[] } }>('/api/databases/:db/images/read',
    { schema: { body: object({ small: { type: 'boolean' }, images: list(object({ hash, table: name, row: str, past: { type: 'boolean' }, asked: id }, ['hash']), MAX_READ) }, ['small', 'images']) } },
    async (req) => {
      const { target, cat } = await load(req), { small, images } = req.body
      const can = await opens(req, target, cat, images)
      const read = await pictures.read(req.params.db, [...can], small)
      // 看不到的和不存在的，回答一樣。
      return { images: images.map((i) => read.get(i.hash) ?? null) }
    })

  const LONGEST = Math.ceil(MAX_FILE / 3) * 4
  app.post<Params & { Body: { data: string } }>('/api/databases/:db/files',
    { bodyLimit: LONGEST + 1024, schema: { body: object({ data: { type: 'string', maxLength: LONGEST } }, ['data']) } },
    async (req) => {
      await canUpload(req, '檔案')
      return { hash: await files.save(req.params.db, req.me!.id, req.body.data) }
    })

  app.get<{ Params: DatabaseParams & { hash: string }; Querystring: { table?: string; row?: string; past?: string; asked?: string } }>('/api/databases/:db/files/:hash',
    { schema: { params: object({ db: id, hash }, ['db', 'hash']), querystring: object({ table: name, row: str, past: { type: 'string', enum: ['1'] }, asked: id }) } },
    async (req, reply) => {
      const { target, cat } = await load(req), { db, hash } = req.params, { past, ...at } = req.query
      if (!(await opens(req, target, cat, [{ hash, ...at, past: past === '1' }])).size) throw new UserError('找不到這個檔案，可能已經拿掉，或你現在看不到它。', 404)
      const size = await files.size(db, hash)
      // 檔案可能是網頁或帶著程式的 PDF：一律當成不知道是什麼的資料，只能存到電腦，瀏覽器不會在 tabloom 的網址上打開它。
      return reply.type('application/octet-stream').header('content-disposition', 'attachment').header('content-length', size)
        .header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox")
        .send(Readable.from((async function* () {
          for await (const piece of files.read(db, hash, size)) {
            // 對方停住不收時中斷，不要一直占著。
            const stalled = setTimeout(() => reply.raw.destroy(), STALLED)
            try { yield piece } finally { clearTimeout(stalled) }
          }
        })()))
    })

  /** 刪除之前先看有哪些資料連著，才決定要不要一起刪。 */
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/attached/read', { schema: { body: object({ ids }, ['ids']) } }, async (req): Promise<Attached[]> => {
    const { target, cat } = await load(req)
    return rows.attachedTo(target, cat, cat.table(req.params.table), req.body.ids, MAX_CHANGES)
  })
}
