// 把一段文字變成向量，用來找意思相近的。接相容 OpenAI 的 /embeddings；沒有設定就只用字找，其他功能照常。

export interface EmbedOptions {
  url: string
  /** 連版本一起寫。換了名稱，背景會用新的重算，算好以前那一段只用字找。 */
  model: string
  key?: string
  timeout?: number
  /** 多相近才算找到；每個模型的尺度不同。 */
  least?: number
}

export async function embed({ url, model, key, timeout = 20_000 }: EmbedOptions, texts: string[]): Promise<number[][]> {
  const res = await fetch(`${url.replace(/\/+$/, '')}/embeddings`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ model, input: texts }), signal: AbortSignal.timeout(timeout), redirect: 'error',
  })
  if (!res.ok) { await res.body?.cancel(); throw new Error(`向量服務回覆 ${res.status}`) }
  const { data } = await res.json() as { data: { index?: number; embedding: number[] }[] }
  const made = data.toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding)
  if (made.length !== texts.length || made.some((v) => !v.length || v.some((x) => !Number.isFinite(x)))) throw new Error('向量服務給的內容不對')
  // 長度調成 1，內積就是相近的程度。
  return made.map((v) => { const long = Math.hypot(...v) || 1; return v.map((x) => x / long) })
}
/** PostgreSQL 的陣列寫法。 */
export const packed = (v: number[]) => `{${v.join(',')}}`
