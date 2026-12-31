import { unless, first } from './scenarios.ts'
import type { Task } from './tasks.ts'

/** 導覽看完，自己做一次剛教的事；做不出來就算沒教會。 */
export const TAUGHT: Task[] = [
  { id: '導覽後自己做', first: true, limit: 60,
    goal: '你第一天用這個系統，先請它帶你認識畫面。跟著看完前三章（「填資料、改資料」那一章也看完），就停下來，不要再看說明。接著自己做：一、把專案「門市庫存盤點」改成暫停。二、加一筆新的專案「官網改版」，其他先不填。三、不要再打開畫面找，憑記憶在 done 後面寫下這三件事各從哪裡進去：想看這張表最近被改了什麼、手上有一份 Excel 清單要放進來、想用一句話問資料。',
    check: async (db, s) => {
      const { rows } = await db.query(`select "名稱" as n, "狀態" as v from "專案" where "名稱" in ('門市庫存盤點', '官網改版')`)
      return first(unless(rows.find((r) => r.n === '門市庫存盤點')?.v === '暫停', '門市庫存盤點還不是暫停'), unless(rows.some((r) => r.n === '官網改版'), '沒有新增官網改版'),
        unless(/更多/.test(s.answer), '記不得最近改了什麼在哪裡'), unless(/新增表格|貼上資料/.test(s.answer), '記不得清單從哪裡放進來'), unless(/問問看/.test(s.answer), '記不得問問看'))
    } },
]
