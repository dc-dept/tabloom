// 把原檔讀成一段一段的文字，給人看、給 AI 讀，也用來搜尋。檔案是別人給的，所以在另外的執行緒裡讀（readWorker.ts）。
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { decode, openBook } from '../../shared/import/book.ts'
import { tidy } from '../../shared/import/tidy.ts'
import { openZip, unescapeXml } from '../../shared/import/xlsx.ts'
import { kindOfFile, type Piece } from '../../shared/row/originals.ts'
import { withoutRefs } from '../../shared/row/pictures.ts'

/** 一段大約多長；太長時搜尋到了也不知道是哪一句。 */
const PIECE = 500
/** 一份檔案最多留多少字。 */
const MOST = 2_000_000
const SECONDS = 60

export interface Read { pieces: Piece[]; /** 太長，後面沒有讀。 */ cut: boolean }

/** 照行接成一段一段，不從一行的中間切開；一行太長時才切。 */
function split(title: string, lines: string[], head?: string): Piece[] {
  const made: Piece[] = []
  let now = ''
  const put = () => { if (now.trim()) made.push({ title, ...(head && { head }), body: now }); now = '' }
  for (const line of lines.flatMap((l) => (l.length > PIECE ? l.match(new RegExp(`[\\s\\S]{1,${PIECE}}`, 'gu'))! : [l]))) {
    if (now && now.length + line.length > PIECE) put()
    now += (now && '\n') + line
  }
  put()
  return made
}

const CELL = ' | '
async function sheets(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const all: Piece[] = []
  for (const sheet of await openBook(bytes, name.replace(/\.[^.]+$/, ''))) {
    const data = await sheet.read()
    if (!data.rows.length) continue
    const line = (r: string[]) => withoutRefs(r.map((c) => c.trim().replace(/\s*\n\s*/g, ' ')).join(CELL))
    // 找得到欄位名稱時每一段都帶著，只看那一段也知道每一格是什麼。
    let head: number | null = null
    try { head = tidy(data).head } catch { /* 看不出來就照順序列 */ }
    const above = head === null ? [] : data.rows.slice(0, head)
    all.push(...split(sheet.name, above.map((r) => r.filter((c) => c.trim()).join(' '))), ...split(sheet.name, data.rows.slice(head === null ? 0 : head + 1).map(line), head === null ? undefined : line(data.rows[head]!)))
  }
  return all
}

/** Word 與 PowerPoint 的文字：一段一行，表格的一列一行。 */
function paragraphs(xml: string) {
  const lines: string[] = []
  let line = '', cells: string[] | null = null, inText = false, cell = ''
  for (const [, end, tag, alone, text] of xml.matchAll(/<(\/?)[wa]:(p|t|tab|br|tr|tc)(?=[\s/>])[^>]*?(\/?)>|([^<]+)|<[^>]*>/g)) {
    if (text !== undefined) { if (inText) line += unescapeXml(text); continue }
    if (tag === 't') inText = !end && !alone
    else if (tag === 'tab') line += end ? '' : ' '
    else if (tag === 'br') { if (!end) line += cells ? ' ' : '\n' }
    else if (tag === 'tr') { if (!end) cells = []; else { if (cells?.some((c) => c.trim())) lines.push(cells.join(CELL)); cells = null } }
    else if (tag === 'tc') { if (!end) cell = ''; else { cells?.push(cell.trim()); cell = '' } }
    else if (tag === 'p' && (end || alone)) { if (cells) cell += (cell && line && ' ') + line; else if (line.trim()) lines.push(...line.split('\n').filter((l) => l.trim())); line = '' }
  }
  return lines
}

async function pdf(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // 不嵌字型的中文 PDF 要另外的對照表，才知道每個代碼是哪個字。
  const at = (folder: string) => fileURLToPath(new URL(`../../${folder}/`, import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')))
  const doc = await getDocument({ data: bytes, cMapUrl: at('cmaps'), cMapPacked: true, standardFontDataUrl: at('standard_fonts'), verbosity: 0 }).promise
  const all: Piece[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), { items } = await page.getTextContent()
    all.push(...split(`第 ${n} 頁`, lineOf(items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''))))
    page.cleanup()
  }
  return all
}

const DROPPED = /<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi
const lineOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

export async function readPieces(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<Read> {
  const pieces = await (async () => {
    if (kindOfFile(name) === 'sheet') return sheets(bytes, name)
    if (/\.pdf$/i.test(name)) return pdf(bytes)
    if (/\.docx$/i.test(name)) return split('', paragraphs(await openZip(bytes)('word/document.xml') ?? ''))
    if (/\.pptx$/i.test(name)) {
      const zip = openZip(bytes), all: Piece[] = []
      for (let n = 1, gap = 0; gap < 5; n++) { const xml = await zip(`ppt/slides/slide${n}.xml`); gap = xml === null ? gap + 1 : 0; if (xml) all.push(...split(`第 ${n} 張`, paragraphs(xml))) }
      return all
    }
    const text = decode(bytes)
    if (/\.html?$/i.test(name)) return split('', lineOf(unescapeXml(text.replace(DROPPED, '').replace(/<\/(p|div|tr|li|h\d)\s*>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/&nbsp;/g, ' ')))
    return split('', lineOf(text))
  })()
  let size = 0
  const kept = pieces.map((p) => ({ ...p, body: p.body.replaceAll('\0', ''), title: p.title.replaceAll('\0', '').slice(0, 200), ...(p.head && { head: p.head.replaceAll('\0', '').slice(0, 2000) }) })).filter((p) => (size += p.body.length) <= MOST)
  return { pieces: kept, cut: kept.length < pieces.length }
}

/** 在另外的執行緒讀；太久或用掉太多記憶體就停，不拖累別人。 */
export const readApart = async (data: Buffer, name: string): Promise<Read> => {
  // 同時只讀兩份，一次傳很多個時伺服器的記憶體才夠。
  const before = lines[turn++ % lines.length]!, at = (turn - 1) % lines.length
  const now = before.then(() => readNow(data, name))
  lines[at] = now.catch(() => {})
  return now
}
const lines: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()]
let turn = 0
function readNow(data: Buffer, name: string): Promise<Read> {
  return new Promise((done, failed) => {
    const bytes = new Uint8Array(data)
    const worker = new Worker(new URL('./readWorker.ts', import.meta.url), { workerData: { bytes, name }, transferList: [bytes.buffer], resourceLimits: { maxOldGenerationSizeMb: 512 }, env: {} })
    const late = setTimeout(() => { void worker.terminate(); failed(new Error('讀太久了，所以停下來。')) }, SECONDS * 1000)
    worker.once('message', (m: Read | { error: string }) => { clearTimeout(late); void worker.terminate(); if ('error' in m) failed(new Error(m.error)); else done(m) })
    worker.once('error', (e) => { clearTimeout(late); failed(e) })
    worker.once('exit', () => { clearTimeout(late); failed(new Error('讀到一半停了。')) })
  })
}
