const HOUR = 3_600_000, DAYS = 3

/** 三個完整的工作天之後。週六日不算；國定假日不知道，所以照算，負責人仍然可以在之後改回來。 */
export function dueAfter(from: Date, timeZone: string, days = DAYS) {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone })
  let at = from.getTime()
  for (let left = days * 24; left > 0;) { if (!['Sat', 'Sun'].includes(day.format(at))) left--; at += HOUR }
  // 剛好停在週末的開頭時，負責人要到星期一才看得到，所以移到上班日。
  while (['Sat', 'Sun'].includes(day.format(at))) at += HOUR
  return new Date(at)
}

/** 小數照答案寫的位數比，「33.3」和 33.3333 一樣。 */
export function sameNumber(value: string | null, expected: string) {
  if (value === null) return false
  const clean = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s).replace(/^-0$/, '0')
  const places = expected.split('.')[1]?.length ?? 0
  return clean((value.split('.')[1]?.length ?? 0) <= places ? value : Number(value).toFixed(places)) === clean(expected)
}
