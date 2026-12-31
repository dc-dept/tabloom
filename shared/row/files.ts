// 附件欄位：格子裡一行一個檔案，寫著代號與檔名；檔案本身另外放在 tabloom 的設定資料庫。前後端共用。

/** 一個檔案最多多大。 */
export const MAX_FILE = 20 * 1024 * 1024
/** 一格最多放幾個。 */
export const MAX_FILES = 20

const ONE = String.raw`tabloom:file/[0-9a-f]{64}/[^\n\r\t/\\]{1,200}`
/** 欄位收得下的內容；PostgreSQL 與 JavaScript 都看得懂的寫法。 */
export const FILES_VALUE = String.raw`^${ONE}(\n${ONE}){0,${MAX_FILES - 1}}$`
/** 檔名前面的代號，寫成文字時拿掉。 */
export const FILE_REF = 'tabloom:file/[0-9a-f]{64}/'

/** 改變文字方向的字會讓「報告exe.pdf」看起來不是程式，和控制字元一起拿掉。 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g
/** 檔名太長時留住副檔名。 */
export function cleanName(name: string) {
  const plain = name.replace(HIDDEN, '').replace(/[/\\]/g, '_').trim() || '檔案'
  const end = /\.[^.]{1,10}$/.exec(plain)?.[0] ?? ''
  const cut = plain.length <= 180 ? plain : plain.slice(0, 180 - end.length) + end
  // 從中間切開的表情符號，PostgreSQL 收不下。
  return cut.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
}

export interface Attached { hash: string; name: string }
export const fileRef = ({ hash, name }: Attached) => `tabloom:file/${hash}/${cleanName(name)}`
export const isFilesValue = (v: unknown): v is string => typeof v === 'string' && new RegExp(FILES_VALUE).test(v)
export const filesOf = (v: unknown): Attached[] =>
  isFilesValue(v) ? v.split('\n').map((line) => ({ hash: line.slice(13, 77), name: cleanName(line.slice(78)) })) : []
export const joinFiles = (all: Attached[]) => (all.length ? all.map(fileRef).join('\n') : null)
export const fileNames = (v: unknown) => filesOf(v).map((f) => f.name).join('、')
