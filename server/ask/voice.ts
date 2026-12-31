import { AiError, type AiOptions } from './ask.ts'
import { UserError } from '../errors.ts'
import { VOICE_SECONDS } from '../../shared/ask/say.ts'

/** 語音轉成文字的服務：相容 OpenAI 的 /audio/transcriptions，換模型只改設定。 */
export type VoiceOptions = Pick<AiOptions, 'url' | 'model' | 'key' | 'timeout'>

/** 16 kHz、16 位元、單聲道的 WAV。 */
export const VOICE_BYTES = 44 + VOICE_SECONDS * 32_000
/** 一個人一分鐘最多幾句。 */
const PER_MINUTE = 30

/** 聲音只經過記憶體，不存檔，也不寫進紀錄；紀錄裡只留錯誤代碼。 */
export function voiceReader(voice: VoiceOptions) {
  const used = new Map<string, number[]>()
  return async (who: string, data: string, hint: string): Promise<string> => {
    const now = Date.now(), recent = (used.get(who) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= PER_MINUTE) throw new UserError('說得太快了，請等一分鐘再說，或先用打字的。', 429)
    used.set(who, [...recent, now])
    if (used.size > 1000) for (const [id, times] of used) if (now - times.at(-1)! > 60_000) used.delete(id)
    const sound = Buffer.from(data, 'base64')
    if (sound.length <= 44 || sound.length > VOICE_BYTES || sound.toString('latin1', 0, 4) !== 'RIFF' || sound.toString('latin1', 8, 12) !== 'WAVE') throw new UserError('收到的聲音讀不出來，請再說一次。')
    const form = new FormData()
    form.set('file', new Blob([sound], { type: 'audio/wav' }), 'voice.wav')
    form.set('model', voice.model)
    form.set('language', 'zh')
    form.set('response_format', 'json')
    form.set('temperature', '0')
    if (hint) form.set('prompt', hint)
    try {
      const res = await fetch(`${voice.url.replace(/\/+$/, '')}/audio/transcriptions`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(voice.timeout ?? 20_000), headers: voice.key ? { authorization: `Bearer ${voice.key}` } : {}, body: form,
      })
      if (!res.ok) throw new AiError(res.status, ((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code)
      const text = ((await res.json().catch(() => null)) as { text?: unknown } | null)?.text
      if (typeof text !== 'string') throw new Error('回覆裡沒有 text')
      const said = text.trim().slice(0, 500)
      // 沒有人說話時，有些模型會把提示原樣念回來。
      return said.length > 3 && hint.includes(said.replace(/[。.]$/, '')) && /^以下是|會提到/.test(said) ? '' : said
    } catch (e) {
      console.error(`語音辨識沒有回應可用的內容：${e instanceof AiError || (e as Error).name === 'TimeoutError' ? (e as Error).message : (e as Error).name}`)
      throw new UserError('現在聽不到，語音辨識連不上。請先用打字的，一樣能改。', 503)
    }
  }
}
