import type { Backlink, CellValue, ConvertPreview, EditableKind, Row, RowPage, Table, View, ViewConfig } from '../../shared/types.ts'

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      method,
      signal,
      ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error('連不上伺服器，請確認 tabloom 還在執行。')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? '連不上伺服器，請確認 tabloom 還在執行。')
  return data as T
}

const path = (...parts: string[]) => '/' + parts.map(encodeURIComponent).join('/')

export interface FieldPatch {
  name?: string
  kind?: EditableKind
  options?: { name: string; was?: string }[]
  acceptLoss?: number
}
export type Query = ViewConfig & { search: string; limit: number; offset: number }
type Values = Record<string, CellValue>

export const api = {
  tables: () => request<Table[]>('GET', '/tables'),
  createTable: (name: string) => request<{ name: string }>('POST', '/tables', { name }),
  renameTable: (table: string, name: string) => request<{ name: string }>('PATCH', path('tables', table), { name }),
  deleteTable: (table: string) => request('DELETE', path('tables', table)),

  addField: (table: string, field: { name: string; kind: EditableKind; options?: string[]; linkTable?: string }) =>
    request<{ name: string }>('POST', path('tables', table, 'fields'), field),
  changeField: (table: string, field: string, patch: FieldPatch) =>
    request<{ name: string }>('PATCH', path('tables', table, 'fields', field), patch),
  deleteField: (table: string, field: string) => request('DELETE', path('tables', table, 'fields', field)),
  previewConversion: (table: string, field: string, to: EditableKind) =>
    request<ConvertPreview>('GET', `${path('tables', table, 'fields', field, 'conversion')}?to=${to}`),

  query: (table: string, { hidden: _, ...q }: Query, signal?: AbortSignal) =>
    request<RowPage>('POST', path('tables', table, 'query'), q, signal),
  insert: (table: string, values: Values) => request<Row>('POST', path('tables', table, 'rows'), { values }),
  update: (table: string, id: string, values: Values) => request<Row>('PATCH', path('tables', table, 'rows', id), { values }),
  remove: (table: string, id: string) => request('DELETE', path('tables', table, 'rows', id)),
  backlinks: (table: string, id: string) => request<Backlink[]>('GET', path('tables', table, 'rows', id, 'backlinks')),
  choices: (table: string, search: string, signal?: AbortSignal) =>
    request<{ id: string; label: string | null }[]>('GET', `${path('tables', table, 'choices')}?search=${encodeURIComponent(search)}`, undefined, signal),

  createView: (table: string, name: string, config: ViewConfig) => request<View>('POST', path('tables', table, 'views'), { name, config }),
  updateView: (id: string, patch: { name?: string; config?: ViewConfig }) => request<View>('PATCH', path('views', id), patch),
  deleteView: (id: string) => request('DELETE', path('views', id)),
}
