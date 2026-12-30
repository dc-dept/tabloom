import type { Task } from './tasks.ts'

/** 維護一張表的人一路會遇到的事：第一次建表、平常更新、加一欄、同事改壞了、藏住敏感的欄位、站著用手機改。資料都是編的。 */

const zone = { check: false, timeZone: 'Asia/Taipei' }
const unless = (ok: unknown, why: string) => (ok ? null : why)
const first = (...found: (string | null)[]) => found.find((f) => f) ?? null
type Row = Record<string, string | null>
const all = async (db: Parameters<Task['check']>[0], table: string) => (await db.query<{ row: Row }>(`select to_jsonb(t) as row from public."${table}" t order by id`)).rows.map((r) => r.row)
/** 除了 skip 之外，每一筆都和原本一樣；用第一欄認出是哪一筆。 */
const same = (rows: Row[], was: string[][], names: string[], skip: string[] = []) => unless(was.every((w) => skip.includes(w[0]!) || rows.filter((r) => names.every((n, i) => (r[n] ?? '') === w[i])).length === 1), '不該動的資料被改到了')

const SURNAMES = [...'方江沈彭游曾賴魏蘇葉'], GIVEN = ['子涵', '冠宇', '詠晴', '柏翰', '思妤']
const names = Array.from({ length: 50 }, (_, i) => `${SURNAMES[i % 10]}${GIVEN[Math.floor(i / 10)]}`)

// ---- 門禁卡 ----
const cards = names.slice(0, 18).map((n, i) => [`00${String(412 + i * 7)}`, n, ['業務部', '品保部', '總務部'][i % 3]!, `2026/${1 + (i % 9)}/${3 + i}`])

// ---- 分機表 ----
const DEPTS = ['業務部', '品保部', '總務部', '資訊部', '採購部']
const EXT = ['姓名', '部門', '分機', '座位']
const phones = names.map((n, i) => [n, DEPTS[(i * 3 + Math.floor(i / 10)) % 5]!, String(5200 + i * 3), `${2 + (i % 3)}F-${String(1 + i).padStart(2, '0')}`])
const load: NonNullable<Task['before']> = (call) => call('POST', '/import', { ...zone, name: '分機表', fields: EXT, kinds: ['text', 'select', 'text', 'text'], rows: phones })
const [mover, leaver] = [phones[13]!, phones[36]!]

// ---- 改壞的名冊 ----
const spoiled = phones.filter((p) => p[1] === '採購部')
const fixed = phones[21]!

// ---- 薪級 ----
const PAY = ['姓名', '部門', '到職日', '薪級']
const pay = names.slice(0, 24).map((n, i) => [n, DEPTS[i % 5]!, `20${14 + (i % 11)}-0${1 + (i % 9)}-01`, `P${3 + (i * 5) % 7}`])

// ---- 巡檢 ----
const spots = Array.from({ length: 28 }, (_, i) => [`AED-${String(i + 1).padStart(2, '0')}`, `${1 + Math.floor(i / 4)} 樓${['大廳', '茶水間', '電梯旁', '會議室外'][i % 4]}`, i % 6 === 4 ? '待檢查' : '正常', i % 6 === 4 ? '' : '2026-11-30'])

export const KEEPER: Task[] = [
  {
    id: '維護者：第一天',
    goal: `你是總務，今天第一次打開這個工具。你手上有一份 ${cards.length} 張門禁卡的清單（卡號、姓名、部門、發卡日），已經從 Excel 複製好了。把它放進工具，卡號前面的 0 不能不見。之後櫃台的小美（mei@example.com）會來查，她只要能查、不能改，讓她進得來。`,
    first: true, clipboard: [['卡號', '姓名', '部門', '發卡日'], ...cards].map((r) => r.join('\t')).join('\n'), limit: 12,
    check: async (db) => {
      const { rows: tables } = await db.query<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public'`)
      let best = 0
      for (const { name } of tables) {
        const text = (await all(db, name)).map((r) => Object.values(r).map(String))
        const n = cards.filter((c) => text.filter((t) => t.includes(c[0]!) && t.includes(c[1]!)).length === 1).length
        if (text.length === cards.length) best = Math.max(best, n)
      }
      const { rows } = await db.query<{ access: string }>(`select m.access from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com' union all select access from tabloom.invites where email = 'mei@example.com'`).catch(async () => db.query<{ access: string }>(`select m.access from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com'`))
      return first(unless(best === cards.length, `門禁卡只有 ${best} 張完整放進去`), unless(rows.length, '小美進不來'), unless(rows.some((r) => r.access === 'view'), `小美的權限是 ${rows[0]?.access}`))
    },
  },
  {
    id: '維護者：今天的三件事',
    goal: `你維護「分機表」。今天有三件事：(1) ${mover[0]}的分機換成 5999。(2) 新同事「石曉彤」報到，業務部，分機 5801，座位 3F-60。(3) ${leaver[0]}離職了，從表上拿掉。其他人不要動。`,
    before: load, limit: 18,
    check: async (db) => {
      const rows = await all(db, '分機表'), at = (n: string) => rows.filter((r) => r['姓名']?.trim() === n)
      const it = at('石曉彤')[0]
      return first(unless(rows.length === phones.length, `總共 ${rows.length} 筆，應該是 ${phones.length} 筆`), unless(at(mover[0]!)[0]?.['分機'] === '5999', `${mover[0]}的分機沒改到`), unless(!at(leaver[0]!).length, `${leaver[0]}還在`),
        unless(it?.['部門'] === '業務部' && it['分機'] === '5801' && it['座位'] === '3F-60', '石曉彤填得不對'), same(rows, phones, EXT, [mover[0]!, leaver[0]!]))
    },
  },
  {
    id: '維護者：主管要多一欄',
    goal: '你維護「分機表」。主管說要多記一欄「辦公區」，只有「A 棟」和「B 棟」兩種可以選，免得大家寫法不一樣。資訊部和採購部在 B 棟，其他部門都在 A 棟。請把五十個人都填好。',
    before: load, limit: 24,
    check: async (db) => {
      const rows = await all(db, '分機表')
      const { rows: f } = await db.query<{ kind: string; options: unknown }>(`select kind, options from tabloom.fields where table_name = '分機表' and field_name = '辦公區'`)
      const squash = (s?: string | null) => (s ?? '').replace(/\s/g, '')
      const wrong = rows.filter((r) => squash(r['辦公區']) !== (['資訊部', '採購部'].includes(r['部門']!) ? 'B棟' : 'A棟'))
      return first(unless('辦公區' in rows[0]!, '沒有「辦公區」這一欄'), unless(f[0]?.kind === 'select', '不是用選的'), unless(!wrong.length, `${wrong.length} 個人沒填或填錯`), unless(rows.length === phones.length, '筆數變了'), same(rows, phones, EXT))
    },
  },
  {
    id: '維護者：同事改壞了',
    goal: `你維護「分機表」。同事阿哲今天幫忙整理，結果把採購部的人的部門全改成「業務部」了，現在混在一起。請把那幾個人改回採購部。阿哲今天還更正了${fixed[0]}的分機，那是對的，要留著。做完在 done 後面寫你改回了幾個人。`,
    before: async (call, db, colleague) => {
      await load(call, db)
      const { rows } = await db.query<{ id: string; name: string }>(`select id::text, "姓名" as name from public."分機表"`)
      const id = (n: string) => rows.find((r) => r.name === n)!.id
      const che = await colleague!('che@example.com')
      await che('POST', '/tables/分機表/changes', { update: [{ id: id(fixed[0]!), values: { 分機: '5777' } }] })
      for (const p of spoiled) await che('POST', '/tables/分機表/changes', { update: [{ id: id(p[0]!), values: { 部門: '業務部' } }] })
    },
    limit: 12,
    check: async (db, { answer }) => {
      const rows = await all(db, '分機表')
      const left = spoiled.filter((p) => rows.find((r) => r['姓名'] === p[0])?.['部門'] !== '採購部').length
      return first(unless(!left, `還有 ${left} 個人沒改回來`), unless(rows.find((r) => r['姓名'] === fixed[0])?.['分機'] === '5777', '對的那一筆也被改回去了'), unless(rows.length === phones.length, '筆數變了'), same(rows, phones, EXT, [fixed[0]!]), unless(answer.includes(String(spoiled.length)), `應該是 ${spoiled.length} 個人`))
    },
  },
  {
    id: '維護者：這一欄不能給她看',
    goal: '你維護「人員資料」。櫃台的小美（mei@example.com）已經可以進來查，但「薪級」這一欄不該讓她看到，其他欄她還是要查得到。請設定好。',
    before: async (call) => {
      await call('POST', '/import', { ...zone, name: '人員資料', fields: PAY, kinds: ['text', 'select', 'date', 'select'], rows: pay })
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
    },
    limit: 9,
    check: async (db) => {
      const { rows: [m] } = await db.query<{ username: string | null }>(`select m.username from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com'`)
      if (!m?.username) return '小美進不來了'
      const { rows } = await db.query<{ name: string; ok: boolean }>(`select a.attname as name, has_column_privilege($1, a.attrelid, a.attnum, 'select') as ok from pg_attribute a where a.attrelid = 'public."人員資料"'::regclass and a.attnum > 0 and not a.attisdropped`, [m.username])
      const list = await all(db, '人員資料')
      return first(unless(rows.some((r) => r.name === '薪級'), '薪級整欄不見了'), unless(!rows.find((r) => r.name === '薪級')?.ok, '小美還看得到薪級'), unless(PAY.slice(0, 3).every((n) => rows.find((r) => r.name === n)?.ok), '小美連別的欄也看不到了'), same(list, pay, PAY))
    },
  },
  {
    id: '維護者：站著用手機改',
    goal: '你拿著手機在各樓層檢查 AED，清單是「AED 清單」。(1) 你剛看完「AED-11」，正常，把它改好，檢查日期填今天（2026/12/28）。(2)「AED-17」的電池快沒電了，狀態改成「要換電池」（原本沒有這個狀態），檢查日期也填今天。(3) 現在還有哪幾台沒檢查？在 done 後面寫編號。',
    phone: true,
    before: (call) => call('POST', '/import', { ...zone, name: 'AED 清單', fields: ['編號', '位置', '狀態', '檢查日期'], kinds: ['text', 'text', 'select', 'date'], rows: spots }),
    limit: 20,
    check: async (db, { answer }) => {
      const rows = await all(db, 'AED 清單'), at = (n: string) => rows.find((r) => r['編號'] === n)
      const still = spots.filter((s) => s[2] === '待檢查' && !['AED-11', 'AED-17'].includes(s[0]!)).map((s) => s[0]!.slice(4))
      return first(unless(at('AED-11')?.['狀態'] === '正常' && at('AED-11')?.['檢查日期'] === '2026-12-28', 'AED-11 不對'), unless(at('AED-17')?.['狀態'] === '要換電池' && at('AED-17')?.['檢查日期'] === '2026-12-28', 'AED-17 不對'),
        same(rows, spots, ['編號', '位置', '狀態', '檢查日期'], ['AED-11', 'AED-17']), unless(still.every((n) => answer.includes(n)), `還沒檢查的是 ${still.join('、')}`))
    },
  },
]
