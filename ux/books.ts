// 互相有關聯的一批 Excel：公式、共用公式、樞紐分析表、名稱範圍與連到別的檔案。內容全部是編的。
import { zip } from './xlsx.ts'

/** 公式格要連結果一起寫，和 Excel 存檔時一樣；share 是往下拉、只存一次的公式。 */
export interface Formula { f: string; v: string | number | null; share?: { id: number; ref?: string } }
export type Cell = string | number | null | Formula
export interface Book {
  sheets: { name: string; rows: Cell[][]; hidden?: boolean; tables?: { name: string; ref: string; columns: string[] }[]
    pivot?: { at: string; from: { sheet: string; ref: string }; fields: string[]; rows: number[]; columns?: number[]; values: { field: number; name: string; op?: string }[] } }[]
  names?: Record<string, string>
  /** [1]、[2]… 各是哪個檔案。 */
  books?: string[]
}

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const letter = (c: number) => String.fromCharCode(65 + c)
const TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rel = (id: string, kind: string, target: string, outside = false) => `<Relationship Id="${id}" Type="${TYPE}/${kind}" Target="${xml(target)}"${outside ? ' TargetMode="External"' : ''}/>`
const rels = (list: string[]) => `<?xml version="1.0"?><Relationships>${list.join('')}</Relationships>`

function cell(c: Cell, at: string) {
  if (c === null) return ''
  const value = (v: string | number | null) => (v === null ? '' : `<v>${xml(String(v))}</v>`)
  if (typeof c === 'number') return `<c r="${at}">${value(c)}</c>`
  if (typeof c === 'string') return `<c r="${at}" t="inlineStr"><is><t>${xml(c)}</t></is></c>`
  const share = c.share && ` t="shared"${c.share.ref ? ` ref="${c.share.ref}"` : ''} si="${c.share.id}"`
  return `<c r="${at}"${typeof c.v === 'string' ? ' t="str"' : ''}><f${share ?? ''}>${c.share && !c.share.ref ? '' : xml(c.f)}</f>${value(c.v)}</c>`
}

export function book({ sheets, names = {}, books = [] }: Book): Buffer {
  const files: Record<string, string> = {}
  let tables = 0, pivots = 0
  for (const [i, s] of sheets.entries()) {
    const path = `xl/worksheets/sheet${i + 1}.xml`, links: string[] = []
    files[path] = `<?xml version="1.0"?><worksheet><sheetData>${s.rows.map((r, n) => (r.some((c) => c !== null) ? `<row r="${n + 1}">${r.map((c, k) => cell(c, letter(k) + (n + 1))).join('')}</row>` : '')).join('')}</sheetData></worksheet>`
    for (const t of s.tables ?? []) {
      files[`xl/tables/table${++tables}.xml`] = `<table id="${tables}" name="${xml(t.name)}" displayName="${xml(t.name)}" ref="${t.ref}"><autoFilter ref="${t.ref}"/><tableColumns count="${t.columns.length}">${t.columns.map((c, k) => `<tableColumn id="${k + 1}" name="${xml(c)}"/>`).join('')}</tableColumns></table>`
      links.push(rel(`rId${links.length + 1}`, 'table', `../tables/table${tables}.xml`))
    }
    if (s.pivot) {
      const p = s.pivot, n = ++pivots
      files[`xl/pivotCache/pivotCacheDefinition${n}.xml`] = `<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="${p.from.ref}" sheet="${xml(p.from.sheet)}"/></cacheSource><cacheFields>${p.fields.map((f) => `<cacheField name="${xml(f)}" numFmtId="0"><sharedItems/></cacheField>`).join('')}</cacheFields></pivotCacheDefinition>`
      const list = (tag: string, at: number[] = []) => (at.length ? `<${tag}>${at.map((x) => `<field x="${x}"/>`).join('')}</${tag}>` : '')
      files[`xl/pivotTables/pivotTable${n}.xml`] = `<pivotTableDefinition name="樞紐分析表${n}" cacheId="${n}"><location ref="${p.at}" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/><pivotFields>${p.fields.map(() => '<pivotField showAll="0"/>').join('')}</pivotFields>${list('rowFields', p.rows)}${list('colFields', p.columns)}<dataFields>${p.values.map((v) => `<dataField name="${xml(v.name)}" fld="${v.field}"${v.op ? ` subtotal="${v.op}"` : ''}/>`).join('')}</dataFields></pivotTableDefinition>`
      files[`xl/pivotTables/_rels/pivotTable${n}.xml.rels`] = rels([rel('rId1', 'pivotCacheDefinition', `../pivotCache/pivotCacheDefinition${n}.xml`)])
      links.push(rel(`rId${links.length + 1}`, 'pivotTable', `../pivotTables/pivotTable${n}.xml`))
    }
    if (links.length) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels(links)
  }
  for (const [i, name] of books.entries()) {
    files[`xl/externalLinks/externalLink${i + 1}.xml`] = '<externalLink><externalBook r:id="rId1"/></externalLink>'
    files[`xl/externalLinks/_rels/externalLink${i + 1}.xml.rels`] = rels([rel('rId1', 'externalLinkPath', name, true)])
  }
  files['_rels/.rels'] = rels([rel('rId1', 'officeDocument', 'xl/workbook.xml')])
  files['xl/workbook.xml'] = `<?xml version="1.0"?><workbook><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${books.length ? `<externalReferences>${books.map((_, i) => `<externalReference r:id="rIdB${i + 1}"/>`).join('')}</externalReferences>` : ''}${Object.keys(names).length ? `<definedNames>${Object.entries(names).map(([n, f]) => `<definedName name="${xml(n)}">${xml(f)}</definedName>`).join('')}</definedNames>` : ''}</workbook>`
  files['xl/_rels/workbook.xml.rels'] = rels([...sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)), ...books.map((_, i) => rel(`rIdB${i + 1}`, 'externalLink', `externalLinks/externalLink${i + 1}.xml`))])
  return zip(files)
}

// ---- 採購：零件主檔、採購紀錄、主管的彙總，和行政自己複製的一份廠商名單 ----

const PARTS: [code: string, name: string, vendor: string, price: number][] = [
  ['P-001', '墊片', '大同五金', 12], ['P-002', '螺絲', '大同五金', 3], ['P-003', '軸承', '永信機械', 180], ['P-004', '皮帶', '永信機械', 95],
  ['P-005', '濾網', '清泉濾材', 60], ['P-006', '油封', '清泉濾材', 25], ['P-007', '感測器', '遠見電子', 820], ['P-008', '繼電器', '遠見電子', 150],
]
const VENDORS: [string, string, string][] = [['大同五金', '王小明', '02-2111-0001'], ['永信機械', '李大華', '03-3222-0002'], ['清泉濾材', '陳美玲', '04-2333-0003'], ['遠見電子', '林志成', '07-7444-0004']]
const ORDERS = Array.from({ length: 24 }, (_, i) => ({ no: `PO-${String(i + 1).padStart(4, '0')}`, day: `2026-${String(1 + Math.floor(i / 4)).padStart(2, '0')}-${String(3 + i).padStart(2, '0')}`, part: PARTS[(i * 5) % 8]!, count: 2 + (i * 7) % 19, state: i % 3 ? '已到貨' : '待出貨' }))
const HEAD = 3, FIRST = HEAD + 1, LAST = HEAD + ORDERS.length
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const of = (code: string, state?: string) => ORDERS.filter((o) => o.part[0] === code && (!state || o.state === state))

export const purchasing = (): Record<string, Buffer> => ({
  '零件主檔.xlsx': book({ sheets: [
    { name: '零件', rows: [['料號', '品名', '廠商', '單價'], ...PARTS] },
    { name: '廠商', rows: [['廠商', '聯絡人', '電話'], ...VENDORS] },
  ] }),
  '採購紀錄.xlsx': book({ books: ['file:///C:\\資料\\零件主檔.xlsx'], names: { 採購料號: `採購明細!$C$${FIRST}:$C$${LAST}` }, sheets: [
    { name: '採購明細', rows: [['2026 採購明細'], [], ['單號', '日期', '料號', '品名', '單價', '數量', '金額', '狀態'], ...ORDERS.map((o, i): Cell[] => {
      const r = FIRST + i
      return [o.no, o.day, o.part[0], { f: `IFERROR(VLOOKUP(C${r},[1]零件!$A$2:$D$60,2,FALSE),"")`, v: o.part[1] }, { f: `VLOOKUP(C${r},[1]零件!$A$2:$D$60,4,0)`, v: o.part[3] }, o.count,
        { f: `E${FIRST}*F${FIRST}`, v: o.part[3] * o.count, share: { id: 0, ...(!i && { ref: `G${FIRST}:G${LAST}` }) } }, o.state]
    }), ['合計', null, null, null, null, { f: `SUM(F${FIRST}:F${LAST})`, v: sum(ORDERS.map((o) => o.count)) }, { f: `SUM(G${FIRST}:G${LAST})`, v: sum(ORDERS.map((o) => o.part[3] * o.count)) }, null]] },
    { name: '料號彙總', rows: [['料號', '總數量', '總金額'], ...PARTS.map(([code], i): Cell[] => [code,
      { f: `SUMIFS(採購明細!$F$${FIRST}:$F$${LAST},採購料號,A${i + 2})`, v: sum(of(code).map((o) => o.count)) }, { f: `SUMIF(採購明細!C:C,A${i + 2},採購明細!G:G)`, v: sum(of(code).map((o) => o.count * o.part[3])) }])] },
    { name: '狀態對照', rows: [['料號', '已到貨', '待出貨', '合計'], ...PARTS.map(([code], i): Cell[] => {
      const [a, b] = ['已到貨', '待出貨'].map((s) => sum(of(code, s).map((o) => o.count))) as [number, number], r = i + 2
      return [code, { f: `SUMIFS(採購明細!$F:$F,採購明細!$C:$C,$A${r},採購明細!$H:$H,B$1)`, v: a }, { f: `SUMIFS(採購明細!$F:$F,採購明細!$C:$C,$A${r},採購明細!$H:$H,C$1)`, v: b }, { f: `SUM(B${r}:C${r})`, v: a + b }]
    })] },
    { name: '說明', rows: [['這份檔案每週一由採購更新，請不要改灰色的欄位。']] },
  ] }),
  // 行政自己複製一份，後來有人換了電話，另外又多一家。
  '廠商通訊錄.xlsx': book({ sheets: [{ name: '工作表1', rows: [['廠商', '聯絡人', '電話'], ...VENDORS.map((v): Cell[] => (v[0] === '永信機械' ? [v[0], '張雅婷', '03-3222-0999'] : v)), ['宏大物流', '周建宏', '02-2555-0005']] }] }),
})
