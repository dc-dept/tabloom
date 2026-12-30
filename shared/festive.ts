// 過年過節自動換上應景的圖：哪一天是什麼節日，只看日期，不用有人記得去改。
// 清明這種不適合說「快樂」的日子不放。

export type FestivalKind = 'newyear' | 'spring' | 'lantern' | 'dragon' | 'moon' | 'halloween' | 'christmas' | 'solstice' | 'budding'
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
/** 立春多半在 2 月 4 日、冬至在 12 月 22 日；這些年早一天，也是照曆書。 */
const EARLY = {
  budding: [2029, 2033, 2037, 2041, 2045, 2049, 2050, 2053, 2054, 2057, 2058],
  solstice: [2028, 2029, 2032, 2033, 2036, 2037, 2040, 2041, 2044, 2045, 2048, 2049, 2052, 2053, 2056, 2057, 2058, 2060],
}
/** 農曆的節日與節氣寫到哪一年；國曆的節日沒有期限。 */
export const LAST = FIRST + LUNAR.length - 1

const ANIMALS = '鼠牛虎兔龍蛇馬羊猴雞狗豬'
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** 這一年開始的節日，照先後排。跨年算在前一年。二十四節氣只放冬至和立春，每半個月換一次反而是干擾。 */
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
  if (spring) {
    // 立春常落在過年期間，那時以春節和元宵為主。
    const budding = on(EARLY.budding.includes(year) ? '0203' : '0204'), until = plus(budding, 1)
    if (!all.some((f) => f.from <= until && budding <= f.to)) all.push({ kind: 'budding', name: '立春', from: budding, to: until, mark: '', wishes: ['立春，萬物醒來', '春天到了，出去走走', '新的一季，慢慢發芽'] })
    const solstice = on(EARLY.solstice.includes(year) ? '1221' : '1222')
    all.push({ kind: 'solstice', name: '冬至', from: solstice, to: solstice, mark: '', wishes: ['冬至，吃碗湯圓暖一暖', '夜最長的一天，早點回家', '天冷了，多穿一件'] })
  }
  return all.sort((a, b) => a.from < b.from ? -1 : 1)
}

const around = (today: string) => { const year = Number(today.slice(0, 4)); return [year - 1, year, year + 1].flatMap(festivalsOf) }
/** 今天該有的佈置；today 是使用者那裡的 YYYY-MM-DD。冬至在聖誕節的佈置中間，那一天以後開始的為準。 */
export const festivalOn = (today: string): Festival | null => around(today).findLast((f) => f.from <= today && today <= f.to) ?? null
/** 接下來的那一個。 */
export const festivalAfter = (today: string): Festival => around(today).find((f) => f.from > today)!
