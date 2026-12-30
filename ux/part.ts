import { createHash } from 'node:crypto'
import { beforeEach } from 'vitest'

// UX_PART=2/4 只跑四份中的第二份，自動檢查才能同時跑。依名稱分，所以新的測試會自己分到其中一份，合起來一定是全部。
const [part, parts] = (process.env.UX_PART ?? '1/1').split('/').map(Number) as [number, number]
if (!(part >= 1 && part <= parts)) throw new Error('UX_PART 要寫成 1/4 這樣。')

beforeEach((test) => {
  if (createHash('sha256').update(test.task.name).digest().readUInt32BE() % parts !== part - 1) test.skip()
})
