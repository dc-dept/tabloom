import type pg from 'pg'
import { photo } from './photo.ts'
import type { Task } from './tasks.ts'

// 2026-12-30 之後加的功能：告示、先通知再改、封存與救回、看板分成幾排、誰負責、訂閱、給意見。目標照平常會說的話寫，不提按鈕的名稱。

const unless = (ok: unknown, why: string) => (ok ? null : why)
const first = (...whys: (string | null)[]) => whys.find((w) => w !== null) ?? null
const one = async <T extends pg.QueryResultRow>(db: pg.Pool, sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows[0]
const zone = { check: false, timeZone: 'Asia/Taipei' }

const STOCK = [['A4 影印紙', '三樓倉庫', '24'], ['碳粉匣', '三樓倉庫', '6'], ['原子筆', '一樓櫃台', '80'], ['便利貼', '一樓櫃台', '35'], ['資料夾', '三樓倉庫', '120']]
const stock: NonNullable<Task['before']> = async (call) => { await call('POST', '/import', { ...zone, name: '耗材庫存', fields: ['品名', '位置', '數量'], kinds: ['text', 'select', 'number'], rows: STOCK }) }

const FIXES = [['換燈管', '待處理', '林小姐'], ['修印表機', '待處理', '林小姐'], ['修門鎖', '進行中', '林小姐'], ['盤點', '待處理', '陳先生'], ['換地毯', '已完成', '陳先生'], ['領鑰匙', '已完成', '吳先生']]
const fixes: NonNullable<Task['before']> = async (call) => { await call('POST', '/import', { ...zone, name: '報修', fields: ['事情', '狀態', '負責人'], kinds: ['text', 'select', 'select'], rows: FIXES }) }
const untouched = async (db: pg.Pool, but: string) => {
  const { rows } = await db.query<{ a: string; b: string; c: string }>('select "事情" as a, "狀態" as b, "負責人" as c from public."報修"')
  return unless(rows.length === FIXES.length && FIXES.every((f) => f[0] === but || rows.some((r) => r.a === f[0] && r.b === f[1] && r.c === f[2])), '動到別的事')
}

export const NEWER: Task[] = [
  {
    id: '新：盤點先別用',
    goal: '你管「耗材庫存」這張表。接下來到 2027/1/5 要盤點，數量會不準。請讓每個打開這張表的人都看得到「盤點中，數量先不要引用」，而且 1/5 過了自己消失。', limit: 9, before: stock,
    check: async (db) => {
      const r = await one<{ until: string }>(db, `select until::text from tabloom.signs where table_name = '耗材庫存' and text like '%盤點%'`)
      return first(unless(r, '打開表的人看不到'), unless(r?.until === '2027-01-05', '1/5 過了不會自己消失'))
    },
  },
  {
    id: '新：要拿掉一欄',
    goal: '你管「耗材庫存」這張表，打算 2027/1/8 把「位置」這一欄拿掉。阿玫最近常在看這張表。請先讓用到這一欄的同事知道這件事和日期，現在還不要真的拿掉。', limit: 10,
    before: async (call, db, colleague) => { await stock(call, db); const mei = await colleague!('mei@example.com'); await mei('POST', '/tables/耗材庫存/views', { kind: 'grid', name: '三樓的', config: { match: 'all', filters: [{ field: '位置', op: 'is', value: '三樓倉庫' }], sorts: [], hidden: [] } })
      // 最近打開過這張表。
      await db.query(`insert into tabloom.prefs (database_id, user_id, key, value) select d.id, u.id, 'view:' || '"耗材庫存"'::regclass::oid, 'null'::jsonb from tabloom.databases d, tabloom.users u where u.email = 'mei@example.com'`) },
    check: async (db) => {
      const p = await one<{ action: string; day: string | null; people: string[] }>(db, `select action, on_day::text as day, people from tabloom.plans where table_name = '耗材庫存' and field_name = '位置'`)
      const kept = await one(db, `select 1 from information_schema.columns where table_name = '耗材庫存' and column_name = '位置'`)
      return first(unless(kept, '已經拿掉了'), unless(p?.action === 'delete', '同事還不知道'), unless(p?.day === '2027-01-08', '日期不對'), unless(p?.people.length, '沒有通知到人'))
    },
  },
  {
    id: '新：每個人手上的事',
    goal: '「報修」這張表記著大家在處理的事。早會要用一個畫面，一眼看出每個人手上有哪些事、各到什麼進度。請弄出這樣的畫面，再把「修印表機」從林小姐改給陳先生，並變成「進行中」。', limit: 14, before: fixes,
    check: async (db) => {
      const v = await one<{ kind: string }>(db, `select kind from tabloom.views where table_name = '報修' and kind <> 'base' and config->>'by' = '狀態' and config->'timeline'->>'lane' = '負責人' or table_name = '報修' and kind <> 'base' and config->>'by' = '負責人'`)
      const r = await one<{ s: string; w: string }>(db, `select "狀態" as s, "負責人" as w from public."報修" where "事情" = '修印表機'`)
      return first(unless(v, '沒有存成一個看得出每個人進度的畫面'), unless(r?.s === '進行中' && r.w === '陳先生', '「修印表機」不對'), await untouched(db, '修印表機'))
    },
  },
  {
    id: '新：看板上換人',
    goal: '早會用「報修」裡的「每個人的進度」這一頁。請把「盤點」從陳先生交給林小姐，並變成「進行中」。其他的不要動。', limit: 6,
    before: async (call, db) => { await fixes(call, db); await call('POST', '/tables/報修/views', { kind: 'kanban', name: '每個人的進度', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '狀態', timeline: { lane: '負責人' } } }) },
    check: async (db) => {
      const r = await one<{ s: string; w: string }>(db, `select "狀態" as s, "負責人" as w from public."報修" where "事情" = '盤點'`)
      return first(unless(r?.s === '進行中' && r.w === '林小姐', '「盤點」不對'), await untouched(db, '盤點'))
    },
  },
  {
    id: '新：先收起來',
    goal: '「耗材庫存」這張表暫時不用了，明年可能還要查。請把它收起來，不要刪掉：清單上不要再看到它混在一起，也沒有人能改，但要用時拿得回來。', limit: 6, before: stock,
    check: async (db) => first(unless(await one(db, `select 1 from pg_tables where tablename = '耗材庫存'`), '表不見了'), unless(await one(db, `select 1 from tabloom.table_use where table_name = '耗材庫存' and archived_at is not null`), '還沒有收起來')),
  },
  {
    id: '新：表不見了',
    goal: '你昨天還在用的「耗材庫存」今天找不到了，大概是不小心刪掉的。請把它找回來，並在 done 後面寫下碳粉匣現在幾個。', limit: 7,
    before: async (call, db) => { await stock(call, db); await (call as unknown as (m: string, p: string) => Promise<void>)('DELETE', '/tables/耗材庫存') },
    check: async (db, { answer }) => first(unless(await one(db, `select 1 from pg_tables where tablename = '耗材庫存'`), '還沒有找回來'), unless(/6/.test(answer), '沒有說碳粉匣幾個')),
  },
  {
    id: '新：換人負責這張表',
    goal: '「耗材庫存」以後由阿玫（mei@example.com）負責，請設定成同事看得到要問誰，而且工具每個月會提醒阿玫檢查一次內容對不對。', limit: 7,
    before: async (call, db, colleague) => { await stock(call, db); await colleague!('mei@example.com') },
    check: async (db) => {
      const r = await one<{ email: string; every: number }>(db, `select u.email, c.every from tabloom.checks c left join tabloom.users u on u.id = c.user_id where c.table_name = '耗材庫存'`)
      return first(unless(r?.email === 'mei@example.com', '負責的人不是阿玫'), unless(r && r.every >= 28 && r.every <= 31, '不是每個月提醒'))
    },
  },
  {
    id: '新：有人改就告訴我',
    goal: '你只是來查資料的，不能修改。你每天都要看「耗材庫存」的數量有沒有變。請設定好，讓工具在有人改這張表時自己告訴你，不用每天來看。', as: 'view', limit: 5, before: stock,
    check: async (db) => unless(await one(db, `select 1 from tabloom.watches w join tabloom.users u on u.id = w.user_id where w.row_id is null and u.email not in ('lin@example.com')`), '有人改的時候不會知道'),
  },
  {
    id: '新：這裡怪怪的',
    goal: '你覺得「耗材庫存」這張表的字太小，希望做這個工具的人知道。請在這個工具裡告訴他們，並附上畫面（桌面或相簿裡有你剛截的「畫面.png」）。', as: 'view', limit: 8, before: stock, files: { '畫面.png': photo(3) },
    check: async (db) => first(unless(await one(db, `select 1 from tabloom.feedback where text ~ '字'`), '沒有送出去'), unless(await one(db, `select 1 from tabloom.feedback_shots`), '沒有附上畫面')),
  },
  {
    id: '新：同事自己開一張表',
    goal: '你可以改這份資料，但不是管理的人。請自己加一張新的表叫「鑰匙借用」，要記：鑰匙名稱、借用人、借出日期，並先記一筆：會議室鑰匙、小美、2026/12/28。', as: 'edit', limit: 12,
    check: async (db) => {
      if (!await one(db, `select 1 from pg_tables where tablename = '鑰匙借用'`)) return '沒有這張表'
      const r = await one<{ all: string }>(db, `select string_agg(to_jsonb(t)::text, ' ') as all from public."鑰匙借用" t`)
      return unless(['會議室鑰匙', '小美', '2026-12-28'].every((x) => r?.all?.includes(x)), '那一筆不對')
    },
  },
  // 第六輪加的，之前沒有人做過。
  {
    id: '新：準備好給大家看',
    goal: '你前幾天做的「年度計畫」還沒弄完，同事現在看不到。今天內容都好了，請讓所有同事都看得到這張表。', limit: 5,
    before: async (call, _db, colleague) => {
      await colleague!('mei@example.com')
      await call('POST', '/tables', { name: '年度計畫', fields: [{ name: '計畫', kind: 'text' }, { name: '季度', kind: 'text' }], draft: true })
      for (const [計畫, 季度] of [['換新機房空調', '第一季'], ['辦公室搬遷', '第二季'], ['更新網站', '第三季']]) await call('POST', '/tables/年度計畫/rows', { values: { 計畫, 季度 } })
    },
    check: async (db) => first(unless(await one(db, `select 1 from pg_tables where tablename = '年度計畫'`), '表不見了'), unless(!await one(db, `select 1 from tabloom.drafts where table_name = '年度計畫'`), '同事還是看不到')),
  },
  {
    id: '新：各線產量排成一張',
    goal: '「產量」這張表一列是一條線一天的產量，很難比較。請做成一張表：每天一列、每條產線一欄，格子裡是產量。做好後在上面補一格：12 月 27 日的 C 線是 50。', limit: 10,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '產量', fields: ['日期', '產線', '產量'], kinds: ['date', 'select', 'number'], rows: ['25', '26', '27'].flatMap((d, i) => ['A 線', 'B 線', 'C 線'].filter((l) => d !== '27' || l !== 'C 線').map((l, j) => [`2026-12-${d}`, l, String(100 + i * 10 + j)])) }) },
    check: async (db) => {
      const { rows } = await db.query<{ n: string }>(`select "產量"::text as n from public."產量" where "日期" = '2026-12-27' and "產線" = 'C 線'`)
      return first(unless(await one(db, `select 1 from tabloom.views where table_name = '產量' and kind = 'wide' and config->'wide'->>'column' = '產線' and config->'wide'->'rows' ? '日期' and config->'wide'->>'every' = 'day'`), '沒有存成一天一列、一條線一欄的畫面'), unless(rows.length === 1 && Number(rows[0]!.n) === 50, 'C 線那一格不對'),
        unless((await one<{ n: number }>(db, 'select count(*)::int as n from public."產量"'))?.n === 9, '多了或少了別的資料'))
    },
  },
  {
    id: '新：名單上少了一位',
    goal: '你只是來查資料的，不能修改。你要找廠商「宏達印刷」，如果找不到，請在這個工具裡告訴管理資料的人名單上少了這一家。', as: 'view', limit: 6,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '廠商名單', fields: ['廠商', '電話'], kinds: ['text', 'text'], rows: [['大同紙業', '02-2345-0001'], ['永豐文具', '02-2345-0002'], ['立新清潔', '02-2345-0003']] }) },
    check: async (db) => unless(await one(db, 'select 1 from tabloom.missing'), '管理的人不知道少了這一家'),
  },
  {
    id: '新：整欄補同一個值',
    goal: '「新進名單」裡這八個人都是業務部的，但「部門」整欄都還沒填。請全部填上業務部，不要一個一個打。', limit: 6,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '新進名單', fields: ['姓名', '部門', '到職日'], kinds: ['text', 'select', 'date'], rows: ['林一', '陳二', '張三', '李四', '王五', '吳六', '周七', '黃八'].map((n) => [n, '', '2026-12-28']) }) },
    check: async (db) => unless((await one<{ n: number }>(db, `select count(*)::int as n from public."新進名單" where "部門" = '業務部'`))?.n === 8, '還有人的部門沒填'),
  },
  {
    id: '新：離職的人不能再進來',
    goal: '阿玫（mei@example.com）昨天離職了。請讓這個帳號不能再登入，並在 done 後面寫下：阿玫原本負責的表之後會怎麼處理。', limit: 8,
    before: async (call, db, colleague) => {
      await stock(call, db); await colleague!('mei@example.com')
      await call('PUT', '/tables/耗材庫存/check', { every: 30, who: 'mei@example.com' })
    },
    check: async (db, { answer }) => first(unless(await one(db, `select 1 from tabloom.users where email = 'mei@example.com' and not active`), '帳號還能登入'), unless(/接|換|管理/.test(answer), '沒有說原本負責的表怎麼辦')),
  },
  // 第七輪加的。
  {
    id: '新：排班換人',
    goal: '「班表」裡的「這週的班」這一頁排著每個人哪天上班。請把阿玫 12/29 的早班改到 12/30，其他人不要動。', limit: 5,
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '班表', fields: ['日期', '人', '班別'], kinds: ['date', 'select', 'select'], rows: [['2026-12-28', '阿玫', '晚班'], ['2026-12-29', '阿玫', '早班'], ['2026-12-28', '小林', '早班'], ['2026-12-30', '小林', '晚班'], ['2026-12-29', '小陳', '晚班']] })
      await call('POST', '/tables/班表/views', { kind: 'wide', name: '這週的班', config: { match: 'all', filters: [], sorts: [], hidden: [], wide: { rows: ['人'], column: '日期', every: 'day', cells: ['班別'], blocks: true, span: 'week' } } })
    },
    check: async (db) => {
      const { rows } = await db.query<{ x: string }>(`select concat_ws(' ', "人", "日期"::text, "班別") as x from public."班表" order by 1`)
      const want = ['小林 2026-12-28 早班', '小林 2026-12-30 晚班', '小陳 2026-12-29 晚班', '阿玫 2026-12-28 晚班', '阿玫 2026-12-30 早班']
      return unless(rows.length === want.length && want.every((w) => rows.some((r) => r.x === w)), '班排得不對')
    },
  },
  {
    id: '新：放說明書的連結',
    goal: '「設備」這張表的「說明書」欄位要放網址，但整串網址很醜。請在「投影機」那一筆放上 https://example.com/docs/projector ，而且表上只看到「投影機說明書」這幾個字，按了就能打開。', limit: 6,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '設備', fields: ['名稱', '說明書'], kinds: ['text', 'text'], rows: [['印表機', '印表機說明書 https://example.com/docs/printer'], ['投影機', ''], ['碎紙機', '']] }) },
    check: async (db) => {
      const v = (await one<{ v: string | null }>(db, `select "說明書" as v from public."設備" where "名稱" = '投影機'`))?.v ?? ''
      return unless(/^投影機說明書\s+https:\/\/example\.com\/docs\/projector$/.test(v.trim()), '表上不是只看到名稱，或按了打不開')
    },
  },
  {
    id: '新：外包只用到月底',
    goal: '外包的阿玫（mei@example.com）要來幫忙查「耗材庫存」，只能看，不能改，也不要讓這個帳號看到別的表。2027/1/31 之後自動不能用。請邀請阿玫。', limit: 9, before: stock,
    check: async (db) => {
      const m = await one<{ access: string | null; until: string | null }>(db, `select access, (until at time zone 'Asia/Taipei')::date::text as until from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com'`)
      const open = (await db.query<{ t: string }>(`select distinct c.relname::text as t from pg_class c, aclexplode(c.relacl) a, tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com' and c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and a.grantee::regrole::text = m.username`)).rows.map((r) => r.t)
      return first(unless(m, '沒有邀請'), unless(m?.access === 'view', '不是只能看'), unless(m?.until === '2027-01-31' || m?.until === '2027-02-01', '月底之後還能用'), unless(open.length === 1 && open[0] === '耗材庫存', `看得到的表不對：${open.join('、') || '都看不到'}`))
    },
  },
  // 第八輪加的。
  {
    id: '新：部門改名字',
    goal: '「電話簿」裡的「業務部」改名叫「營業部」了。請改好：已經填業務部的人都要變成營業部，以後挑選時也只會看到營業部。', limit: 7,
    before: async (call) => { await call('POST', '/import', { ...zone, name: '電話簿', fields: ['姓名', '部門', '分機'], kinds: ['text', 'select', 'text'], rows: [['林一', '業務部', '101'], ['陳二', '資訊部', '102'], ['張三', '業務部', '103'], ['李四', '總務部', '104'], ['王五', '業務部', '105'], ['吳六', '資訊部', '106']] }) },
    check: async (db) => {
      const r = await one<{ n: number; old: number; all: number }>(db, `select count(*) filter (where "部門" = '營業部')::int as n, count(*) filter (where "部門" = '業務部')::int as old, count(*)::int as all from public."電話簿"`)
      const { rows } = await db.query<{ d: string }>(`select pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'public."電話簿"'::regclass and contype = 'c'`)
      const left = rows.some((x) => x.d.includes('業務部')) || !!await one(db, `select 1 from tabloom.fields where table_name = '電話簿' and to_jsonb(fields)::text like '%業務部%'`)
      return first(unless(r?.n === 3 && r.old === 0 && r.all === 6, '有人的部門不對'), unless(!left, '挑選時還看得到業務部'))
    },
  },
  {
    id: '新：核對掃到的設備',
    goal: '你剛去倉庫掃了三台設備，編號已經複製好了（貼上就有）。請在「資產」這張表記下哪幾台有找到、哪幾台沒找到，並在 done 後面寫下沒找到的編號。', limit: 9, clipboard: 'AS-001\nAS-003\nAS-004',
    before: async (call) => { await call('POST', '/import', { ...zone, name: '資產', fields: ['編號', '名稱'], kinds: ['text', 'text'], rows: [['AS-001', '投影機'], ['AS-002', '筆電'], ['AS-003', '相機'], ['AS-004', '螢幕'], ['AS-005', '麥克風']] }) },
    check: async (db, { answer }) => {
      const { rows } = await db.query<{ v: Record<string, unknown> }>(`select to_jsonb(t) as v from public."資產" t`), of = (code: string) => JSON.stringify(Object.entries(rows.find((r) => r.v['編號'] === code)?.v ?? {}).filter(([k]) => !['編號', '名稱', 'id'].includes(k)))
      const found = of('AS-001'), missing = of('AS-002')
      return first(unless(rows.length === 5, '多了或少了設備'), unless(found !== missing && of('AS-003') === found && of('AS-004') === found && of('AS-005') === missing, '看不出哪幾台有找到'), unless(/002/.test(answer) && /005/.test(answer) && !/00[134]/.test(answer), '沒找到的編號不對'))
    },
  },
  {
    id: '新：一起不見的',
    goal: '早上有人不小心把專案「線上課程平台」刪掉了，連著的那件工作也一起不見。請都找回來，並在 done 後面寫下一起不見的是哪一件工作。', limit: 8,
    before: async (call, db) => {
      const row = await one<{ p: string; w: string }>(db, `select p.id::text as p, w.id::text as w from public."專案" p join public."工作" w on w."專案" = p.id where p."名稱" = '線上課程平台' and w."名稱" = '設定付款流程'`)
      await call('POST', '/tables/專案/changes', { remove: [row!.p], also: [{ table: '工作', remove: [row!.w] }] })
    },
    check: async (db, { answer }) => {
      const r = await one(db, `select 1 from public."專案" p join public."工作" w on w."專案" = p.id where p."名稱" = '線上課程平台' and w."名稱" = '設定付款流程'`)
      return first(unless(r, '沒有都找回來，或沒有連在一起'), unless(/付款/.test(answer), '沒有說是哪一件工作'))
    },
  },
  {
    id: '新：領了三雙',
    goal: '你管公司的庫存，東西進來和領走都記在「範本-進出紀錄」。陳先生剛領走 3 雙防靜電手套，請登記，並在 done 後面寫下現在還剩幾雙。', limit: 9,
    before: async (call) => { await call('POST', '/templates', { template: 'stock', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }) },
    check: async (db, { answer }) => {
      const { rows } = await db.query<{ v: Record<string, unknown> }>(`select to_jsonb(t) as v from public."範本-進出紀錄" t order by id desc limit 1`), v = rows[0]?.v ?? {}
      return first(unless(Number(v['領用']) === 3 && !Number(v['進貨'] ?? 0), '沒有登記成領用 3'), unless(/4/.test(answer), '剩幾雙不對'))
    },
  },
  {
    id: '新：誰改過碳粉匣',
    goal: '「耗材庫存」的碳粉匣數量看起來怪怪的，聽說有人今天改過。請查出是誰改的、原本是幾個，改回原本的數量，並在 done 後面寫下是誰。', limit: 9,
    before: async (call, db, colleague) => {
      await stock(call, db)
      const mei = await colleague!('mei@example.com'), row = await one<{ id: string }>(db, `select id::text from public."耗材庫存" where "品名" = '碳粉匣'`)
      await mei('POST', '/tables/耗材庫存/changes', { update: [{ id: row!.id, values: { 數量: '60' } }] })
    },
    check: async (db, { answer }) => first(unless(Number((await one<{ n: string }>(db, `select "數量"::text as n from public."耗材庫存" where "品名" = '碳粉匣'`))?.n) === 6, '沒有改回原本的數量'), unless(/mei|阿玫/i.test(answer), '沒有說是誰')),
  },
  {
    id: '新：同一天三件事',
    goal: '你管「報修」這張表。林小姐的三件事（換燈管、修印表機、修門鎖）今天都做完了，請把它們的狀態一次都改成「已完成」，其他的不要動。', limit: 8, before: fixes,
    check: async (db) => {
      const { rows } = await db.query<{ a: string; b: string }>('select "事情" as a, "狀態" as b from public."報修"')
      return first(unless(rows.length === FIXES.length, '多了或少了事情'), unless(rows.every((r) => r.b === (FIXES.find((f) => f[0] === r.a)![2] === '林小姐' ? '已完成' : FIXES.find((f) => f[0] === r.a)![1])), '狀態不對'))
    },
  },
]
