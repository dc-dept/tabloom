import type { Field, Suspect, SuspectItem } from '../types.ts'

// 可疑的資料為什麼可疑；畫面和 AI 看到的說法相同。

export const num = (s: string) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s).toLocaleString(undefined, { maximumFractionDigits: 6 }) : s)

/** 為什麼覺得可疑，用一句話說。 */
export function reason({ kind, field, other, usual }: Suspect): [title: string, why: string] {
  const [a = '', b = ''] = usual ?? []
  switch (kind) {
    case 'blank': return [`「${field}」沒有填`, '其他幾乎每一筆都有填。']
    case 'number': return [`「${field}」和平常差很多`, other ? `和同樣「${other}」的其他筆比。` : `其他筆多半在 ${num(a)} 到 ${num(b)} 之間。`]
    case 'date': return [`「${field}」的日期很奇怪`, `其他筆多半在 ${a.slice(0, 7).replace('-', '/')} 到 ${b.slice(0, 7).replace('-', '/')} 之間。`]
    case 'order': return [`「${field}」比「${other}」還早`, `其他筆的「${field}」都在「${other}」之後，可能有一個日期打錯。`]
    case 'shape': return [`「${field}」的寫法和其他筆不一樣`, `其他筆的樣子像「${a}」（只是舉例）。`]
    case 'spelling': return [`「${field}」有同一個東西的不同寫法`, '寫法不同的話，搜尋、篩選和統計都會算成兩種。']
    case 'repeat': return [`「${field}」重複了`, '其他筆幾乎都不會重複。可能登記了兩次，或其中一筆打錯。']
    case 'cleared': return [`「${field}」被清空了`, '最近兩週有人清掉的，其他筆幾乎都有填。']
    case 'zeros': return [`「${field}」改完差了好幾倍`, '最近兩週改的，剛好差 10 倍、100 倍，可能多打或少打了 0。']
    case 'tug': return [`「${field}」被改來改去`, '最近兩週有兩個人各自改成不同的內容，請先問清楚以誰的為準。']
    case 'missing': return [`「${field}」新增時沒有填`, '同一段時間新增的其他筆，還有以前的，幾乎都有填。']
  }
}

/** 哪裡不對，盡量說到那個字。 */
export function whyOf({ kind, usual, fixed }: Suspect, field: Field, item: SuspectItem): string {
  const v = item.rows[0]?.values[field.name]
  if (kind === 'number') {
    const x = Number(v), fix = Number(item.fix?.value)
    return x < 0 ? '是負的，其他筆都不是' : item.fix && x > fix ? `可能多打了 ${Math.round(Math.log10(x / fix))} 個 0` : item.fix ? '可能少打了 0' : ''
  }
  if (kind === 'zeros') {
    const [from, to] = [Number(item.past![0]!.before), Number(item.past!.at(-1)!.after)]
    return `${to > from ? '可能多打了' : '可能少打了'} ${Math.round(Math.abs(Math.log10(to / from)))} 個 0`
  }
  if (kind === 'date') return item.fix ? '看起來是民國年' : ''
  if (kind !== 'shape' || !usual) return ''
  const typed = String(v), like = usual[0], count = (s: string, r: RegExp) => s.match(r)?.length ?? 0
  const parts = [
    /\s/.test(typed) && !/\s/.test(like) && '多了空格',
    typed.normalize('NFKC') !== typed && '有全形字',
    ...['-', '/', '.', '_'].filter((c) => like.includes(c) && !typed.includes(c)).map((c) => `少了「${c}」`),
    /[a-z]/.test(typed) && !/[a-z]/.test(like) && '英文要大寫',
    item.fix && count(typed, /\d/g) < count(item.fix.value, /\d/g) && `英文字母「${[...typed.normalize('NFKC')].filter((c) => /[oil]/i.test(c)).at(-1) ?? ''}」應該是數字`,
    !item.fix && fixed && count(typed, /\d/g) !== count(like, /\d/g) && `數字${count(typed, /\d/g) < count(like, /\d/g) ? '少' : '多'}了 ${Math.abs(count(typed, /\d/g) - count(like, /\d/g))} 個`,
  ].filter(Boolean)
  return parts.join('、')
}
