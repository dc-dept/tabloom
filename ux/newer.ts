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
]
