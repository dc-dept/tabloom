import type { Readable } from 'node:stream'
import pg from 'pg'
import { UserError } from '../errors.ts'

// 平台不備份，也進不去資料庫的容器，所以由平台的負責人從畫面下載與還原整個資料庫伺服器。
// 真正執行的是資料庫映像檔裡的 backup.make() 與 backup.restore()（deploy/hosted/init.sh）。

/** 一次讀寫幾個位元組。要是 3 的倍數，每一段轉成的 base64 才能直接接起來。 */
const PIECE = 3 * 256 * 1024

/** 資料庫換上備份時會留下新的記號（deploy/hosted/start.sh）；沒有變就是換回原本的。 */
const STATE = `select pg_postmaster_start_time()::text as at, obj_description('backup'::regnamespace, 'pg_namespace') as mark`
interface State { at: string; mark: string | null }

export class Backup {
  readonly #connectionString: string
  #busy = false
  constructor(connectionString: string) { this.#connectionString = connectionString }

  /** 備份比一般查詢久得多，所以另開連線，也不限制時間。做完一律還原交易，暫存的內容就不會留下。 */
  async #run<T>(work: (tx: pg.Client) => Promise<T>): Promise<T> {
    if (this.#busy) throw new UserError('另一個備份或還原還在進行，請等它完成。', 409)
    this.#busy = true
    const tx = new pg.Client({ connectionString: this.#connectionString, connectionTimeoutMillis: 10_000, keepAlive: true })
    tx.on('error', () => {})
    try {
      await tx.connect()
      await tx.query('begin; set local statement_timeout = 0; set local idle_in_transaction_session_timeout = 0')
      return await work(tx)
    } finally {
      this.#busy = false
      await tx.query('rollback').catch(() => {})
      await tx.end().catch(() => {})
    }
  }

  /** 全部做完才開始給，中途失敗時對方才不會拿到半個檔案。 */
  async make(): Promise<AsyncGenerator<Buffer>> {
    let finish = () => {}
    const finished = new Promise<void>((done) => { finish = done })
    let running!: Promise<void>
    const tx = await new Promise<pg.Client>((ready, failed) => {
      running = this.#run(async (client) => {
        await client.query('select backup.make()')
        await client.query('declare pieces cursor for select data from backup.outgoing order by n')
        ready(client)
        await finished
      })
      running.catch(failed)
    })
    const read = async function* (client: pg.Client) {
      try {
        for (;;) {
          const { rows } = await client.query<{ data: string }>('fetch 4 from pieces')
          if (!rows.length) return
          for (const { data } of rows) yield Buffer.from(data, 'base64')
        }
      } finally { finish(); await running.catch(() => {}) }
    }
    return read(tx)
  }

  /** 檢查過才會換上；回傳後資料庫會重新啟動。switching 是確定要換上的時候。 */
  async restore(file: Readable, switching = () => {}) {
    await this.#run(async (tx) => {
      const { rows: [before] } = await tx.query<State>(STATE)
      const save = (piece: Buffer) => tx.query('insert into backup.incoming (data) values ($1)', [piece.toString('base64')])
      let left = Buffer.alloc(0)
      for await (const chunk of file as AsyncIterable<Buffer>) {
        left = Buffer.concat([left, chunk])
        while (left.length >= PIECE) { await save(left.subarray(0, PIECE)); left = left.subarray(PIECE) }
      }
      if (left.length) await save(left)
      await tx.query('select backup.restore()').catch((e: Error) => {
        console.error(`還原失敗：${e.message}`)
        throw new UserError('這個檔案不完整，或不是這裡下載的備份。沒有還原，現在的內容不受影響。')
      })
      return before!
    }).then((before) => { switching(); return this.#restarted(before) })
  }

  /** 等資料庫換上備份、重新啟動完成。 */
  async #restarted(before: State) {
    for (const end = Date.now() + 10 * 60_000; Date.now() < end; await new Promise((done) => setTimeout(done, 500))) {
      const c = new pg.Client({ connectionString: this.#connectionString, connectionTimeoutMillis: 5000 })
      c.on('error', () => {})
      let now: State | undefined
      try {
        await c.connect()
        now = (await c.query<State>(STATE)).rows[0]
      } catch { /* 還沒啟動完 */ } finally { await c.end().catch(() => {}) }
      if (!now || now.at === before.at) continue
      if (now.mark === before.mark) throw new UserError('這份備份無法啟動，已經換回原本的內容，資料不受影響。')
      return
    }
    throw new UserError('資料庫還沒有重新啟動完成，請到平台看資料庫的紀錄。', 503)
  }
}
