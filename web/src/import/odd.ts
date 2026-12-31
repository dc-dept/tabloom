/** 和原本差很多，多半是檔案打錯：數字差十倍以上，或號碼的長短差了兩碼以上。 */
export function odd(old: string, now: string) {
  const plain = (s: string) => s.replace(/NT\$|[\s,$元-]/gi, '')
  const [a, b] = [plain(old), plain(now)]
  if (!/^[\d.]+$/.test(a) || !/\d/.test(b)) return false
  if (Math.abs(a.length - b.length) >= 2) return true
  return Number(a) > 0 && Number(b) > 0 && !/^0/.test(a) && Math.max(Number(a) / Number(b), Number(b) / Number(a)) >= 10
}
