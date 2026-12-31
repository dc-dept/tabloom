import { readdirSync, readFileSync } from 'node:fs'

const dir = new URL('../server/', import.meta.url)
/** 伺服器的每個檔案。API 分在各功能的資料夾，要檢查「每一個 API」的測試都從這裡讀。 */
export const serverFiles = () => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).toSorted().map((file) => ({ file, code: readFileSync(new URL(file, dir), 'utf8') }))
export const serverCode = () => serverFiles().map((f) => f.code).join('\n')
