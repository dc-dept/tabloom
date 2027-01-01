// 怎麼接：可以直接複製的說明與範例。畫面拿到金鑰時、AI 說明怎麼接時，用的是同一份。
import type { Field, ProgramSettings } from '../types.ts'

/** 還沒有金鑰時寫在範例裡的。 */
export const NO_TOKEN = '（到「系統對接」拿到的金鑰）'
interface Known { name: string; fields: Field[] }

const example = (f: Field) => (f.kind === 'number' ? '1' : f.kind === 'checkbox' ? 'True' : f.kind === 'date' ? '"2026-12-31"' : f.kind === 'datetime' ? '"2026-12-31T09:00:00+08:00"' : JSON.stringify(f.options?.[0] ?? (f.kind === 'text' ? 'A-001' : '')))

/** 寫入用的 Python，複製下來就能執行；照選的表填好欄位。home 是 tabloom 的網址，結尾有 /。 */
export function writeSample(p: ProgramSettings, token: string, tables: Known[], home: string) {
  const to = p.tables.find((t) => t.match.length), table = to && tables.find((t) => t.name === to.table)
  const fields = table && [...to.match, ...to.fields.filter((f) => !to.match.includes(f))].slice(0, 5).flatMap((n) => table.fields.find((f) => f.name === n) ?? [])
  const name = to?.table ?? '測試結果'
  return [
    `# 「${p.name}」寫入 tabloom 用的`, 'import requests', '', `URL = "${home}api/v1/tables"`, `HEAD = {"Authorization": "Bearer ${token}"}`, '',
    ...(!fields && p.create ? ['# 建表；已經建好就直接用，每次執行都可以留著這一段', 'r = requests.post(URL, headers=HEAD, json={', `    "name": "${name}", "key": ["結果編號"], "description": "這張表放什麼",`, '    "fields": [{"name": "結果編號", "kind": "text"}, {"name": "實測值", "kind": "number"}],', '})', 'print(r.json())', ''] : []),
    ...(fields || p.create ? ['# 寫入：有就更新，沒有就新增；一次最多 200 筆', `r = requests.put(f"{URL}/${name}/rows", headers=HEAD, json={"rows": [`, `    {${fields ? fields.map((f) => `${JSON.stringify(f.name)}: ${example(f)}`).join(', ') : '"結果編號": "A-001", "實測值": 95.2'}},`, ']})', 'print(r.json())  # 寫錯時會列出哪一筆、哪一欄']
      : ['# 查詢', `r = requests.post(f"{URL}/${p.tables[0]?.table}/query", headers=HEAD, json={"limit": 100})`, 'print(r.json())']),
    ...(!fields && p.create ? ['', '# 試好了，變成正式，同事就看得到', `# requests.put(f"{URL}/${name}/stage", headers=HEAD, json={"draft": False})`] : []),
    ...(fields && p.create ? ['', '# 也能建新表：', '# requests.post(URL, headers=HEAD, json={"name": "測試結果", "key": ["結果編號"],', '#     "fields": [{"name": "結果編號", "kind": "text"}, {"name": "實測值", "kind": "number"}]})'] : []),
    '', `# 其他寫法：${home}api/v1/openapi.json?can=program`,
  ].join('\n')
}

/** 查詢金鑰怎麼用；AI 助理用 MCP，其他系統用 API。 */
export const readSample = (name: string, token: string, home: string) =>
  [`這是「${name}」查詢 tabloom 資料用的金鑰，只能查，不能修改。支援 MCP 的 AI 助理用 MCP 網址，其他的匯入 API 說明。請不要公開金鑰。`, `MCP 網址：${home}mcp`, `API 說明（OpenAPI）：${home}api/v1/openapi.json`, `金鑰：${token}`, `標頭：Authorization: Bearer ${token}`].join('\n')
