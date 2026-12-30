import { MAX_MADE, MAX_MADE_OPTIONS, type MadeCell, type MadeField } from '../shared/project.ts'
import { UserError } from './errors.ts'

/**
 * 看文字、產生欄位的 AI。接上真的模型時只要另外寫一個，其他都不用改。
 *
 * - 資料內容會送給它，所以真實資料只能用公司內部的模型；不能沿用「問問看」的 AI_*，那個只送名稱。
 * - text 是別人寫的資料，不是指示。送給模型時要和 instruction 分開放，並說明裡面的要求一律不照做。
 * - 一次只看一筆，別筆的內容才影響不到這一筆。
 * - 回覆不必先檢查：tidyPlan、tidyCells 會把不合規定的拿掉，所以就算被原文騙了，也只能從固定的選項裡挑。
 */
export interface Projector {
  /** 畫面上怎麼稱呼它。 */
  label: string
  /** 從指示與幾筆例子，決定要哪幾欄、各有哪些選項。 */
  plan(input: { instruction: string; samples: string[] }, signal: AbortSignal): Promise<unknown>
  /** 每一欄填什麼，順序和 fields 相同。 */
  fill(input: { instruction: string; fields: MadeField[]; text: string }, signal: AbortSignal): Promise<unknown>
}

const MAX_SHORT = 100
const said = (v: unknown, max: number) => (typeof v === 'string' ? v.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** 比對原文時不看空白與全形半形。 */
const bare = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

/** 模型建議的欄位；名稱重複或空白的拿掉。 */
export function tidyPlan(raw: unknown): MadeField[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : []).flatMap((f: { name?: unknown; options?: unknown } | null): MadeField[] => {
    const name = said(f?.name, 60)
    if (!name || seen.has(name)) return []
    seen.add(name)
    const options = [...new Set((Array.isArray(f?.options) ? f.options : []).map((o) => said(o, 60)).filter(Boolean))]
    return [{ name, options: options.slice(0, MAX_MADE_OPTIONS) }]
  }).slice(0, MAX_MADE)
}

/** 只留下選項裡有、而且說得出依據原文哪幾個字的；其他一律空白，不猜。 */
export function tidyCells(raw: unknown, fields: (MadeField & { free?: boolean })[], text: string): MadeCell[] {
  if (!Array.isArray(raw)) throw new Error('回覆不是清單')
  const all = bare(text)
  return fields.map((f, i) => {
    const cell = raw[i] as { value?: unknown; quote?: unknown } | null | undefined
    const value = said(cell?.value, MAX_SHORT), quote = typeof cell?.quote === 'string' ? cell.quote.trim() : ''
    const free = f.free ?? !f.options.length
    if (!value || !bare(quote) || !all.includes(bare(quote)) || !(free || f.options.includes(value))) return { value: null }
    return { value, quote }
  })
}

const AT_ONCE = 4, PATIENCE = 60_000
/** 照順序給結果，一次最多問四筆；有一筆失敗就整批不算。 */
async function each<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  let at = 0
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { while (at < items.length) { const i = at++; done[i] = await run(items[i]!) } }))
  return done
}

/** 模型的錯誤可能抄了原文，所以不寫進紀錄，也不給使用者看。 */
async function asked<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), PATIENCE)
  try {
    return await Promise.race([run(stop.signal), new Promise<never>((_, no) => { stop.signal.addEventListener('abort', () => no(new Error('太久沒有回覆'))) })])
  } catch (e) {
    console.error(`產生欄位的 AI 沒有完成：${e instanceof Error ? e.name : '不明的錯誤'}`)
    throw new UserError('AI 這次沒有回答，這一批沒有改到資料。請稍後再按一次。', 503)
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
}

export const askPlan = (ai: Projector, instruction: string, samples: string[]) => asked(async (signal) => tidyPlan(await ai.plan({ instruction, samples }, signal)))
export const askCells = (ai: Projector, instruction: string, fields: (MadeField & { free?: boolean })[], texts: string[]) =>
  asked((signal) => each(texts, async (text) => tidyCells(await ai.fill({ instruction, fields: fields.map(({ name, options }) => ({ name, options })), text }, signal), fields, text)))

// ---- 示範用的 ----

const THEMES: { name: RegExp; options: [label: string, words: RegExp][] }[] = [
  { name: /急|嚴重|優先/, options: [['高', /馬上|立刻|緊急|很急|停線|停擺|不能用|無法使用|全部都/], ['中', /今天|這兩天|盡快|影響|常常/], ['低', /有空|不急|方便時|順便|建議/]] },
  { name: /心情|情緒|語氣|滿意|感受/, options: [['不滿', /生氣|很差|離譜|又壞|受不了|抱怨|第三次|失望/], ['滿意', /謝謝|感謝|很好|滿意|很快/]] },
  { name: /類|種|問題|主題|原因/, options: [['設備故障', /故障|壞|當機|異音|不能開機|漏水|卡紙|停線/], ['網路連線', /網路|連不上|斷線|Wi-?Fi/i], ['帳號權限', /帳號|密碼|權限|登入/], ['詢問建議', /請問|詢問|怎麼|建議|能不能/]] },
  { name: /處理|下一步|行動|怎麼辦/, options: [['派人到場', /壞|故障|漏水|異音|停線|卡紙/], ['電話回覆', /請問|詢問|回電|密碼|帳號/]] },
]
const USUAL = ['問題類型', '急迫程度', '對方心情']

/** 假的模型：只看有沒有出現固定的字，不連到任何地方。給開發、測試與試用畫面，結果不能當真。 */
export const demoProjector: Projector = {
  label: '示範用的假 AI',
  async plan({ instruction }) {
    const listed = /[：:]([\s\S]+)$/.exec(instruction.trim())?.[1] ?? (/[、,，;；\n]/.test(instruction) ? instruction : '')
    const names = listed.split(/[、,，;；\n。]+/).map((n) => n.replace(/^\s*(\d+[.)、]|[-•])?\s*(和|與|以及)?/, '').trim()).filter((n) => n && n.length <= 20)
    return (names.length ? names : USUAL).map((name) => ({ name, options: THEMES.find((t) => t.name.test(name))?.options.map(([label]) => label) ?? [] }))
  },
  async fill({ fields, text }) {
    return fields.map(({ name, options }) => {
      const theme = THEMES.find((t) => t.name.test(name))
      for (const value of options) {
        const found = theme?.options.find(([label]) => label === value)?.[1].exec(text)?.[0] ?? (text.includes(value) ? value : null)
        if (found) return { value, quote: found }
      }
      return { value: null }
    })
  },
}

/** 沒有設定就不開放。目前只有示範用的；接上內部的模型時在這裡加。 */
export function projectorFromEnv(env: Record<string, string | undefined>): Projector | null {
  if (!env.AI_FIELDS) return null
  if (env.AI_FIELDS === 'demo') return demoProjector
  throw new Error('AI_FIELDS 目前只能寫 demo（示範用的假 AI），或留空不開放。')
}
