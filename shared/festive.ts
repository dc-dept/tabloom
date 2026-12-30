// 過年過節自動換上應景的圖：哪一天是什麼節日，只看日期，不用有人記得去改。
// 清明這種不適合說「快樂」的日子不放。

export type FestivalKind = 'newyear' | 'spring' | 'lantern' | 'dragon' | 'moon' | 'halloween' | 'christmas'
export interface Festival {
  kind: FestivalKind; name: string
  /** 從哪一天佈置到哪一天，兩天都算。 */
  from: string; to: string
  /** 圖上寫的字：跨年是哪一年，春節是哪一個生肖。 */
  mark: string
  /** 祝福的話：平常顯示第一句，按了圖換下一句。 */
  wishes: string[]
}

const FIRST = 2026
/**
 * 每一年的農曆正月初一、五月初五、八月十五。瀏覽器內建的農曆是估算的，
 * 新月靠近半夜時會差一天（2027、2030 年的春節就算錯），所以照曆書寫下來。
 */
const LUNAR = `
0217 0619 0925|0206 0609 0915|0126 0528 1003|0213 0616 0922|0203 0605 0912|0123 0624 1001|0211 0612 0919
0131 0601 0908|0219 0620 0927|0208 0610 0916|0128 0530 1004|0215 0618 0924|0204 0607 0913|0124 0527 1002
0212 0614 0920|0201 0603 0910|0122 0622 0928|0210 0611 0917|0130 0531 1005|0217 0619 0925|0206 0608 0915
0126 0529 1004|0214 0615 0922|0202 0604 0911|0123 0623 0930|0211 0613 0919|0201 0601 0907|0219 0620 0926
0208 0610 0916|0128 0530 1005|0215 0617 0924|0204 0606 0913|0124 0625 1002|0212 0614 0921|0202 0603 0909`.trim().split(/[|\n]/).map((year) => year.split(' '))
/** 農曆的節日寫到哪一年；國曆的節日沒有期限。 */
export const LAST = FIRST + LUNAR.length - 1

const ANIMALS = '鼠牛虎兔龍蛇馬羊猴雞狗豬'
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** 這一年開始的節日，照先後排。跨年算在前一年。 */
export function festivalsOf(year: number): Festival[] {
  const on = (mmdd: string) => `${year}-${mmdd.slice(0, 2)}-${mmdd.slice(2)}`
  const [spring, dragon, moon] = (LUNAR[year - FIRST] ?? []).map(on)
  const animal = ANIMALS[(year - 4) % 12]!, next = year + 1
  const all: Festival[] = [
    { kind: 'halloween', name: '萬聖節', from: on('1029'), to: on('1031'), mark: '', wishes: ['萬聖節快樂', '不給糖，就幫你整理資料', '今天只有裝扮可以嚇人'] },
    { kind: 'christmas', name: '聖誕節', from: on('1218'), to: on('1226'), mark: '', wishes: ['聖誕快樂', '願你收到想要的禮物', '忙了一年，好好休息一下'] },
    { kind: 'newyear', name: '新年', from: on('1227'), to: `${next}-01-03`, mark: String(next), wishes: [`迎接 ${next}`, '新的一年，事事順利', '願你今年準時下班', '新年新開始，慢慢來就好'] },
  ]
  if (spring) all.push(
    { kind: 'spring', name: '春節', from: plus(spring, -7), to: plus(spring, 6), mark: animal, wishes: [`${animal}年行大運`, '恭喜發財，萬事如意', '平安健康，闔家團圓', '年年有餘，歲歲平安'] },
    { kind: 'lantern', name: '元宵節', from: plus(spring, 12), to: plus(spring, 14), mark: '', wishes: ['元宵節快樂', '吃碗湯圓，圓圓滿滿', '燈火亮亮，心裡暖暖'] },
  )
  if (dragon) all.push({ kind: 'dragon', name: '端午節', from: plus(dragon, -4), to: dragon, mark: '', wishes: ['端午安康', '粽子甜的鹹的都好', '記得多喝水，別中暑'] })
  if (moon) all.push({ kind: 'moon', name: '中秋節', from: plus(moon, -5), to: moon, mark: '', wishes: ['中秋節快樂', '月圓人團圓', '月餅分著吃，柚子慢慢剝'] })
  return all.sort((a, b) => a.from < b.from ? -1 : 1)
}

const around = (today: string) => { const year = Number(today.slice(0, 4)); return [year - 1, year, year + 1].flatMap(festivalsOf) }
/** 今天該有的佈置；today 是使用者那裡的 YYYY-MM-DD。 */
export const festivalOn = (today: string): Festival | null => around(today).find((f) => f.from <= today && today <= f.to) ?? null
/** 接下來的那一個。 */
export const festivalAfter = (today: string): Festival => around(today).find((f) => f.from > today)!
