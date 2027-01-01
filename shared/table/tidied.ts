// 系統自己找出「1月、2月、3月…」各一欄的表，改成一格存一筆之後怎麼告訴負責的人。

/** 為什麼不自己改、要先問。 */
export type AskWhy = 'year' | 'guess' | 'important' | 'used' | 'outside' | 'note' | 'big'
/** done 是改好了，還沒看過；ask 是要先問；later 是現在改不了；left 是看過或不要改，之後都不再自己動。 */
export interface Tidied { state: 'done' | 'ask' | 'later' | 'left' | null; at?: string; /** 告訴了誰。 */ to?: string; why?: AskWhy }
export const emptyTidied: Tidied = { state: null }

const WHY: Record<AskWhy, string> = {
  year: '看不出這幾欄是哪一年的，請你選',
  guess: '看不出這幾欄是不是同一件事，請你確認',
  important: '這是重要的表，要你同意才改',
  used: '有圖表、算式或自動化用到這幾欄，請你看過再決定',
  outside: '可能有其他程式直接讀這張表，請你看過再決定',
  note: '這幾欄寫了說明，改存之後不會顯示，請你看過再決定',
  big: '內容很多，改的時候大家要等一下，請你挑時間',
}
export const whyText = (why: AskWhy) => WHY[why]
export const someFields = (names: string[]) => (names.length > 3 ? `${names[0]}、${names[1]}…${names.at(-1)}` : names.join('、'))

/** 信裡寫的；why 是 null 時已經改好了。 */
export function tidyText(tables: { name: string; fields: string[]; why: AskWhy | null }[]) {
  const done = tables.filter((t) => !t.why), ask = tables.filter((t) => t.why), [only] = tables
  const title = tables.length > 1 ? [done.length && `${done.length} 張表改成一格存一筆了`, ask.length && `${ask.length} 張要請你看一下`].filter(Boolean).join('，')
    : only!.why ? `「${only!.name}」要不要改成一格存一筆？` : `「${only!.name}」改成一格存一筆了`
  return {
    title,
    lines: [...ask, ...done].map((t) => ({ text: `「${t.name}」的「${someFields(t.fields)}」：${t.why ? `${WHY[t.why]}，還沒有改任何內容。` : '改好了。'}` })),
    more: done.length ? '填的方式不變。不想要的話，打開表格按「改回原本的樣子」，內容都會留著。' : '改了之後填的方式不變，可以看每一段時間的合計和圖。',
  }
}
