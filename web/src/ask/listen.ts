import { VOICE_SECONDS } from '../../../shared/ask/say.ts'

/** 有沒有設定語音辨識，登入後由伺服器說；沒有就只能打字。 */
let ready = false
export const setVoice = (on: boolean) => { ready = on }
/** 瀏覽器只在加密連線開放麥克風。 */
export const canListen = () => ready && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

const RATE = 16_000
/** 16 kHz、16 位元、單聲道的 WAV：每一種辨識服務都收。 */
export function wav(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer)
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i) }
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return bytes
}
const toBase64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) }

export interface Listening { /** 放開：回傳這一句，太短或沒有聲音時是 null。 */ stop: () => Promise<string | null>; cancel: () => void }

/** 按著才打開麥克風，放開就關掉，不會一直聽。 */
export async function listen(onFull: () => void): Promise<Listening> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true } })
  const parts: Blob[] = [], recorder = new MediaRecorder(stream)
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
  const off = () => { clearTimeout(full); for (const t of stream.getTracks()) t.stop() }
  const full = setTimeout(onFull, (VOICE_SECONDS - 1) * 1000)
  recorder.start()
  return {
    cancel: () => { if (recorder.state !== 'inactive') recorder.stop(); off() },
    stop: async () => {
      const ended = new Promise((done) => { recorder.onstop = done })
      if (recorder.state !== 'inactive') { recorder.stop(); await ended }
      off()
      if (!parts.length) return null
      const context = new OfflineAudioContext(1, 1, RATE)
      const sound = await context.decodeAudioData(await new Blob(parts, { type: recorder.mimeType }).arrayBuffer()).catch(() => null)
      if (!sound || sound.duration < 0.3) return null
      // decodeAudioData 已經換成 16 kHz；錄成雙聲道的只留一邊。
      const samples = sound.getChannelData(0).subarray(0, VOICE_SECONDS * RATE)
      let loudest = 0
      for (const s of samples) loudest = Math.max(loudest, Math.abs(s))
      return loudest < 0.01 ? null : toBase64(wav(samples))
    },
  }
}
