import type { Locator, Page } from 'playwright-core'

/** 中文要經過輸入法：瀏覽器先收到 Process 按鍵，再收到文字。 */
export async function typeText(page: Page, text: string) {
  if (/^[\x20-\x7e]*$/.test(text)) return page.keyboard.type(text)
  const cdp = await page.context().newCDPSession(page)
  const key = { key: 'Process', code: 'KeyA', windowsVirtualKeyCode: 229 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await page.keyboard.insertText(text)
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  await cdp.detach()
}

/** 像人一樣操作並計算步數：點一下、輸入一段文字、按一次鍵各算一步。 */
export class Person {
  steps = 0
  /** 查詢類的任務最後回答的內容。 */
  answer = ''
  /** 每次列印時紙上的文字。 */
  readonly printed: string[] = []
  readonly downloads: { name: string; text: string }[] = []
  readonly page: Page
  constructor(page: Page) {
    this.page = page
    page.on('download', async (d) => {
      const chunks: Buffer[] = []
      for await (const c of await d.createReadStream()) chunks.push(c as Buffer)
      this.downloads.push({ name: d.suggestedFilename(), text: Buffer.concat(chunks).toString('utf8') })
    })
  }

  /** 每次列印時，瀏覽器真的排出來有幾頁。 */
  readonly sheets: number[] = []

  /** 按下網頁的列印按鈕，或用瀏覽器列印；回傳紙上看得到的文字。 */
  async print() {
    await this.page.emulateMedia({ media: 'print' })
    this.printed.push(await this.page.locator('body').innerText())
  }

  /** 瀏覽器排完會當作印好了，畫面跟著恢復，所以最後才算。 */
  async countSheets() {
    this.sheets.push((await this.page.pdf({ preferCSSPageSize: true })).toString('latin1').match(/\/Type \/Page\b/g)!.length)
  }

  #find = (target: string | Locator) => (typeof target === 'string'
    ? this.page.locator('dialog[open], body').last().getByText(target, { exact: true }).or(this.page.getByRole('button', { name: target, exact: true })).first()
    : target)

  async click(target: string | Locator) { this.steps++; await this.#find(target).click() }
  async doubleClick(target: string | Locator) { this.steps++; await this.#find(target).dblclick() }
  async drag(from: Locator, to: Locator) { this.steps++; await from.dragTo(to) }
  /** 按住後移到目標左邊緣往右 dx 的位置再放開。 */
  async slide(from: Locator, to: Locator, dx: number) {
    this.steps++
    const a = (await from.boundingBox())!, b = (await to.boundingBox())!
    await this.page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await this.page.mouse.down()
    await this.page.mouse.move(b.x + dx, b.y + b.height / 2, { steps: 8 })
    await this.page.mouse.up()
  }
  async type(text: string) { this.steps++; await typeText(this.page, text) }
  async press(key: string) { this.steps++; await this.page.keyboard.press(key) }
  /** 在標有名稱的欄位輸入；要先點進去，所以算兩步。 */
  async fill(label: string | Locator, text: string) { this.steps += 2; await (typeof label === 'string' ? this.page.getByLabel(new RegExp(`^${label}`)) : label).fill(text) }
  /** 打開選單再點選，算兩步。 */
  async choose(label: string | Locator, option: string) { this.steps += 2; await (typeof label === 'string' ? this.page.getByLabel(new RegExp(`^${label}`)) : label).selectOption(option) }
  async upload(name: string, content: string | Buffer) {
    this.steps += 2
    await this.page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
  }
  /** 選檔案的視窗裡按住 Ctrl，一次選好幾個。 */
  async uploadAll(files: Record<string, string | Buffer>) {
    this.steps += 2
    await this.page.locator('input[type=file]').setInputFiles(Object.entries(files).map(([name, content]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })))
  }
  cell(row: number, column: number) { return this.page.locator(`[data-cell="${row}-${column}"]`) }
}

/** 用手指按住再拖過去，和真的手機一樣是觸控，不是滑鼠。stay 是停在終點多久才放開。 */
export async function fingerDrag(page: Page, [x, y]: [number, number], [tx, ty]: [number, number], { hold = 500, stay = 200, before = async () => {} } = {}) {
  const cdp = await page.context().newCDPSession(page), send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] })
  await send('touchStart', [x, y])
  await page.waitForTimeout(hold)
  for (let i = 1; i <= 8; i++) { await send('touchMove', [x + (tx - x) * i / 8, y + (ty - y) * i / 8]); await page.waitForTimeout(16) }
  await page.waitForTimeout(stay); await before()
  await send('touchEnd')
  await cdp.detach()
}
