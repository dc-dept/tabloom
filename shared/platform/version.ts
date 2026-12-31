/** 打包時寫進 index.html 的版本；畫面和伺服器讀的是同一行。 */
export interface Version { /** 畫面的內容；一樣就不必重新整理。 */ id: string; /** 什麼時候打包的。 */ at: string; /** 程式碼的哪一個 commit；自己打包時可能沒有。 */ commit: string }
export const VERSION_META = 'tabloom-version'

/** 伺服器只改了自己的部分時 id 不變，才不會請人白白更新一次。 */
export const writeVersion = ({ id, at, commit }: Version) => [id, at, commit].join(' ').trim()
export function readVersion(text: string | null | undefined): Version | null {
  const [, id, at, commit] = /^([0-9a-f]+) (\S+)(?: (\w+))?$/.exec(text ?? '') ?? []
  return id && at ? { id, at, commit: commit ?? '' } : null
}
/** 從 index.html 的內容找出版本。 */
export const versionIn = (html: string) => readVersion(new RegExp(`<meta name="${VERSION_META}" content="([^"]*)"`).exec(html)?.[1])
/** 附在意見後面，例如「2026-12-31 4f944c2」。 */
export const versionLabel = (v: Version | null) => (v ? `${v.at.slice(0, 10)} ${v.commit}`.trim() : null)
