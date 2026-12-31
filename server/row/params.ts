/** 查詢的參數：加進來的值換成 $1、$2…。limits.ts 載入時就要用到，所以不能放在 rows.ts，兩邊會互相等。 */
export class Params {
  readonly values: unknown[] = []
  add(value: unknown) {
    this.values.push(value)
    return `$${this.values.length}`
  }
}
