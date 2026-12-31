import { useState, type CSSProperties, type ReactNode } from 'react'
import { accentsOf, BRAND_NAME, GROUNDS, LOGO_LENGTH, looksLikeAlarm, SIZES, THEMES, type Brand, type Display } from '../../../shared/account/theme.ts'
import { festivalAfter } from '../../../shared/learn/festive.ts'
import { account, clock } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { brandName, show, useLook } from './theme.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

function Choices<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: (readonly [T, string])[]; onPick: (v: T) => void }) {
  return (
    <fieldset className="look-choices"><legend>{label}</legend>
      <div className="segments">{options.map(([v, text]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>)}</div>
    </fieldset>
  )
}

const SIZE_NAMES: Record<number, string> = { 90: '小', 100: '標準', 115: '大', 130: '特大' }

/** 每個人自己的顯示方式：一按就看到結果，也同時存好。 */
export function DisplayDialog({ onClose }: { onClose: () => void }) {
  const { display, brand } = useLook()
  const [error, setError] = useState('')
  const next = festivalAfter(clock().today)
  const pick = (part: Partial<Display>) => {
    const next = { ...display, ...part }
    show({ display: next }); setError('')
    account.saveDisplay(next).catch((e: Error) => setError(`這次沒有存好，重新整理後會變回原本的：${e.message}`))
  }
  // 沒有設定公司的主色時，原本的就是青綠。
  const themes = Object.entries(THEMES).filter(([key]) => brand.color || key !== 'teal')
  return (
    <Dialog title="顯示方式" onClose={onClose}>
      <Hint>只影響你自己看到的畫面，換一台電腦或手機登入也一樣。</Hint>
      <Choices label="亮度" value={display.mode} options={[['auto', '跟著電腦或手機'], ['light', '淺色'], ['dark', '深色']]} onPick={(mode) => pick({ mode })} />
      <Choices label="字的大小" value={display.size} options={SIZES.map((s) => [s, SIZE_NAMES[s]!] as const)} onPick={(size) => pick({ size })} />
      <Choices label="疏密" value={display.density} options={[['compact', '緊湊'], ['normal', '標準'], ['roomy', '寬鬆']]} onPick={(density) => pick({ density })} />
      <fieldset className="look-choices"><legend>主題色</legend>
        <div className="themes">
          {[[null, { name: brand.color ? '公司的' : '原本的', color: brand.color ?? THEMES.teal!.color }] as const, ...themes].map(([key, { name, color }]) => {
            const { light, dark } = accentsOf(color)
            return <button type="button" key={key ?? ''} aria-pressed={(display.theme && THEMES[display.theme] ? display.theme : null) === key} onClick={() => pick({ theme: key })}><i style={{ '--light': light.accent, '--dark': dark.accent } as CSSProperties} aria-hidden />{name}</button>
          })}
        </div>
      </fieldset>
      <Hint>過期、刪除這些警示的顏色不會變。</Hint>
      <Choices label="節慶佈置" value={display.festive ? 'on' : 'off'} options={[['on', '自動換上'], ['off', '不要']]} onPick={(v) => pick({ festive: v === 'on' })} />
      <Hint>{`下一個是${next.name}，${Number(next.from.slice(5, 7))}月${Number(next.from.slice(8))}日開始。`}</Hint>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="primary" onClick={onClose}>完成</button></div>
    </Dialog>
  )
}

/** 標誌最高顯示幾點；存兩倍大，螢幕比較細時也清楚。 */
const TALL = 96

/** 縮小後變成可以存的文字。SVG 本來就不會糊，照原本的。 */
async function readLogo(file: File): Promise<string> {
  const raw = await new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.onerror = () => fail(new Error('讀不到這個檔案。')); r.readAsDataURL(file) })
  const image = new Image()
  image.src = raw
  await image.decode().catch(() => { throw new Error('這不是可以用的圖片，請選 PNG、JPG、WebP 或 SVG。') })
  if (file.type === 'image/svg+xml') {
    if (raw.length > LOGO_LENGTH) throw new Error('這個 SVG 太大，請改用 PNG。')
    return raw
  }
  const scale = Math.min(1, TALL / image.naturalHeight, TALL * 5 / image.naturalWidth)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const small = canvas.toDataURL('image/png')
  if (small.length > LOGO_LENGTH) throw new Error('這張圖片太複雜，請換一張簡單一點的標誌。')
  return small
}

/** 在淺色與深色底上各看一次。 */
function Sample({ mode, color, children }: { mode: 'light' | 'dark'; color: string; children: ReactNode }) {
  const { accent, on, soft } = accentsOf(color)[mode], [bg, panel] = GROUNDS[mode]
  return (
    <div className="brand-sample" style={{ background: panel, color: accent }}>
      {children}
      <span style={{ background: soft }}>正在看的表</span>
      <span style={{ background: accent, color: on }}>按鈕</span>
      <span style={{ background: bg }}>連結</span>
      <small>{mode === 'light' ? '淺色' : '深色'}</small>
    </div>
  )
}

/** 管理員設定全公司一致的名稱、主色與標誌。 */
export function BrandDialog({ onClose }: { onClose: () => void }) {
  const { brand } = useLook()
  const [draft, setDraft] = useState<Brand>(brand)
  const [typed, setTyped] = useState(brand.color ?? '')
  const [problem, setProblem] = useState('')
  const own = THEMES.teal!.color
  const setColor = (text: string) => {
    setTyped(text)
    const full = /^#?([0-9a-f]{6})$/i.exec(text.trim())
    setDraft((d) => ({ ...d, color: full ? `#${full[1]!.toLowerCase()}` : null }))
  }
  const wrong = typed.trim() !== '' && draft.color === null
  const save = useAction(async () => { const next = { ...draft, name: draft.name.trim() }; await account.saveBrand(next); show({ brand: next }) }, onClose)
  const color = draft.color ?? own, { light } = accentsOf(color)
  return (
    <Dialog title="公司風格" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Hint>每個人都會看到，登入前的畫面也是，所以請不要放不能公開的內容。</Hint>
        <label>名稱<input value={draft.name} maxLength={BRAND_NAME} placeholder="tabloom" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <div className="brand-line">
          <label>主色<input value={typed} maxLength={7} placeholder="#1c5546，空白就用原本的" onChange={(e) => setColor(e.target.value)} /></label>
          <input type="color" aria-label="用挑的選主色" value={color} onChange={(e) => setColor(e.target.value)} />
        </div>
        {wrong && <Hint role="status">色碼是 # 加上六個數字或英文字母，例如 #1c5546。</Hint>}
        <div className="brand-line">
          <label>標誌<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => {
            const file = e.target.files?.[0]
            if (!file) return
            setProblem('')
            readLogo(file).then((logo) => setDraft((d) => ({ ...d, logo })), (x: Error) => setProblem(x.message))
          }} /></label>
          {draft.logo && <button type="button" className="link" onClick={() => setDraft({ ...draft, logo: null })}>拿掉標誌</button>}
        </div>
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="brand-samples" role="group" aria-label="看起來會像這樣">
          {(['light', 'dark'] as const).map((mode) => <Sample key={mode} mode={mode} color={color}><b style={{ color: mode === 'light' ? '#1a2425' : '#e4eaea' }}>{draft.logo && <img src={draft.logo} alt="" />}{brandName(draft)}</b></Sample>)}
        </div>
        {draft.color && light.accent !== draft.color && <Hint>這個顏色太淺，白底上的字會看不清楚，所以淺色畫面會用深一點的 {light.accent}。</Hint>}
        {draft.color && looksLikeAlarm(draft.color) && <p className="notice warn" role="status">和「過期、刪除」的紅色很像，主色建議選別的。</p>}
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={save.busy || wrong}>儲存</button></div>
      </form>
    </Dialog>
  )
}
