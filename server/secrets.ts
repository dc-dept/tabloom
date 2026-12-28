import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/** 加密存進設定資料庫的內容。context 是這筆內容的歸屬，搬到別處就無法解開。 */
export class Secrets {
  readonly #key: Buffer
  constructor(secret: string, purpose: string) {
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', purpose, 32))
  }

  encrypt(text: string, context: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(Buffer.from(context))
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body])
  }

  /** 金鑰不同或內容被改過時丟出錯誤。 */
  decrypt(data: Buffer, context: string) {
    const decipher = createDecipheriv('aes-256-gcm', this.#key, data.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(context)).setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
  }
}
