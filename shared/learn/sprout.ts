// 每個人自己的一隻絨絨獸（程式裡一直叫 sprout）：整理資料、資料有人用、試新功能都會得到陽光，陽光可以換造型。
// 每一種陽光都有一天的上限，而且同一筆資料、同一位同事一天只算一次，所以用程式重複送也不會比平常認真用的人多。

import { MONTHS, WORLD } from './places.ts'
import type { Spots } from './room.ts'

export type Gain = 'care' | 'used' | 'look' | 'help' | 'try' | 'tour' | 'share'
/** each 是一次幾點，most 是一天最多算幾次；試新功能是每一種只算一次。有 full 的，超過那麼多次以後每次只有 1 點。 */
export const GAINS: Record<Gain, { text: string; how: string; each: number; most: number; full?: number }> = {
  used: { text: '你整理的資料有人看', how: '每天每位同事算一次，第 11 位起每位 1 點', each: 3, most: 30, full: 10 },
  care: { text: '整理資料', how: '新增、修改，同一筆一天算一次', each: 2, most: 10 },
  share: { text: '你加進來的同事開始用了', how: '他打開表格才算，每位同事只算一次', each: 5, most: 20 },
  help: { text: '說出哪一筆有錯，也處理好了', how: '由維護的人確認才算', each: 5, most: 4 },
  look: { text: '打開表格查資料', how: '每天前三張表', each: 1, most: 3 },
  tour: { text: '走完一章導覽', how: '每一章算一次', each: 5, most: 20 },
  try: { text: '第一次用一種功能', how: '每一種算一次', each: 5, most: 20 },
}
/** 一天做了 n 次得到幾點。 */
export const worth = (kind: Gain, n: number) => { const { each, full = n } = GAINS[kind]; return Math.min(n, full) * each + Math.max(n - full, 0) }
/** 有來的日子：整理或查過資料就算，當天第一件事 first 點；每滿 days 天再多 more 點。累計就好，不必連續。 */
export const VISIT = { first: 10, days: 5, more: 20 }
export const visited = (days: number) => days * VISIT.first + Math.floor(days / VISIT.days) * VISIT.more
/** 他提的意見做好了，每一件得到幾點。 */
export const IDEA = 30
/** 謝謝同事：從自己的陽光送出去。收到的能花，但不能再送，也不算長大，所以互相送不會有好處。 */
export const THANKS = { each: 5, month: 5 }
export const REASONS = { found: '幫我找到資料', tidy: '資料整理得很清楚', quick: '很快就幫我處理好', taught: '教我怎麼用' }
export type Reason = keyof typeof REASONS
export interface ThanksPage {
  /** 可以謝的同事；once 是這個月謝過了。 */ people: { id: string; email: string; once: boolean }[]
  /** 這個月還能謝幾次。 */ times: number
  /** 收到的，新的在前面；by 是空的表示那個帳號不在了。 */ got: { by: string | null; day: string; why: Reason }[]
}
/** 收支：一個月因為什麼得到、花到哪裡、月底剩多少。 */
export const INCOME = { used: '同事看你整理的資料', care: '整理資料', first: '當天的第一件事', week: `每滿 ${VISIT.days} 天`, look: '打開表格查資料', share: '同事開始用', help: '說出哪筆有錯', tour: '走完導覽', try: '第一次用新功能', idea: '你提的做好了', thanked: '同事送的謝謝' }
export const SPENDING = { skin: '換造型', room: '小房間', thanks: '謝謝同事' }
export interface Month { /** 2026-12 */ month: string; gains: Partial<Record<keyof typeof INCOME, number>>; spent: Partial<Record<keyof typeof SPENDING, number>>; end: number }
/** 第一次用會得到陽光的功能，代號和 usage.ts 的 TASKS 相同。 */
export const TRIED = ['import', 'table', 'field', 'view', 'remind', 'rule', 'automate', 'check', 'confirm', 'gate', 'ask-people', 'answer', 'report', 'comment', 'ask', 'search', 'teams', 'delivery']

/** 總共得到多少陽光就長到哪裡；換造型不會變小。 */
export const STAGES = [
  { name: '小毛線球', from: 0 }, { name: '織出第一格', from: 40 }, { name: '站起來', from: 150 }, { name: '抱得住尾巴', from: 400 }, { name: '自己織尾巴', from: 900 }, { name: '織成一道拱門', from: 2000 },
] as const
export const stageOf = (total: number) => STAGES.findLastIndex((s) => total >= s.from)

/** 從紀錄算出來的，只會增加。 */
export interface Feats { tours: number; tries: number; weeks: number; days: number; best: number; helps: number; /** 幾位自己加進來的同事真的打開過表格。 */ shares: number; /** 提的意見做好了幾件。 */ ideas: number; /** 和同事一起完成幾個團隊任務。 */ teams: number }
export const QUESTS = [
  { id: 'guide', name: '認路', text: '走完 5 章導覽', of: 'tours', goal: 5 },
  { id: 'explore', name: '探險家', text: '用過 8 種不同的功能', of: 'tries', goal: 8 },
  { id: 'sharp', name: '火眼金睛', text: '說出 3 筆有錯，也都處理好了', of: 'helps', goal: 3 },
  { id: 'steady', name: '細水長流', text: '有 6 個星期整理過資料', of: 'weeks', goal: 6 },
  { id: 'loved', name: '大家都在用', text: '一天有 5 位同事看你整理的資料', of: 'best', goal: 5 },
  { id: 'host', name: '帶路的人', text: '你加進來的同事有 5 位開始用', of: 'shares', goal: 5 },
  { id: 'wish', name: '願望成真', text: '你提的意見有 1 件做好了', of: 'ideas', goal: 1 },
  { id: 'together', name: '一起完成', text: '和同事一起完成 1 個團隊任務', of: 'teams', goal: 1 },
  { id: 'guard', name: '守護星', text: '有 12 個星期整理過資料', of: 'weeks', goal: 12 },
  { id: 'shine', name: '發光', text: '一天有 10 位同事看你整理的資料', of: 'best', goal: 10 },
  { id: 'keeper', name: '老朋友', text: '有 60 天整理過資料', of: 'days', goal: 60 },
] as const satisfies { id: string; name: string; text: string; of: keyof Feats; goal: number }[]
export type QuestId = (typeof QUESTS)[number]['id']

export type Slot = 'hat' | 'face' | 'wear' | 'back' | 'pot' | 'friend' | 'scene'
export const SLOTS: Record<Slot, string> = { hat: '頭上', face: '表情', wear: '身上', back: '背後', pot: '小窩', friend: '朋友', scene: '背景' }

/** 圖鑑：一季一套，每週推出一款，集滿一套得到榮耀造型。推出後一直都能換。要加一套：這裡加一行、SKINS 用 one 寫每一款與推出日，再加一個 prize。 */
export const SETS = { signs: '十二星座', years: '十二生肖', world: '世界的四季', summer: '台灣的夏天', autumn: '台灣的秋天' }
export type SetId = keyof typeof SETS
/** 有 quest 的只能完成任務得到，不能換；有 since 的到了那一天才推出，之後一直都能換，錯過也不會拿不到。 */
export interface Skin { id: string; slot: Slot; name: string; price: number; quest?: QuestId; since?: string; /** 圖鑑裡哪一套的。 */ set?: SetId; /** 集滿那一套才有。 */ prize?: SetId; /** 一句生活知識；月份要查得到來源，見 docs/notes/learn.md。 */ fact?: string }
/** 不能用陽光換的。 */
export const isGlory = (k: Skin) => !!(k.quest || k.prize)
/** day 是那個人的今天，寫成 2026-12-01。 */
export const isOut = (k: Skin, day: string) => !k.since || day >= k.since
/** 推出 45 天內標成新的。 */
export const isNew = (k: Skin, day: string) => !!k.since && isOut(k, day) && Date.parse(day) - Date.parse(k.since) < 45 * 86_400_000
const skin = (slot: Slot, id: string, name: string, price: number, quest?: QuestId): Skin => ({ id, slot, name, price, ...(quest && { quest }) })
/** 同一天推出的一組。要推出新造型時在 SKINS 加一組，再到 SproutArt.tsx 畫好同一個代號，到了那一天就自己出現。 */
const from = (since: string, ...skins: Skin[]) => skins.map((k) => ({ ...k, since }))
const one = (set: SetId, id: string, name: string, since: string): Skin => ({ ...skin('hat', `hat-${id}`, name, 30), since, set })
/** 台灣的四季：每月四週依序是景點、蔬果、海鮮、小吃。 */
const taste = (set: SetId, slot: Slot, id: string, name: string, since: string, fact: string): Skin => ({ ...skin(slot, `${slot}-${id}`, name, 30), since, set, fact })
export const SKINS: Skin[] = [
  skin('pot', 'pot-mug', '咖啡杯', 40), skin('pot', 'pot-cat', '貓咪盆', 60), skin('pot', 'pot-pixel', '像素盆', 80), skin('pot', 'pot-star', '星空盆', 100), skin('pot', 'pot-rocket', '火箭', 200), skin('pot', 'pot-gold', '金盆', 0, 'keeper'),
  skin('hat', 'hat-straw', '草帽', 30), skin('hat', 'hat-bow', '蝴蝶結', 30), skin('hat', 'hat-cap', '棒球帽', 30), skin('hat', 'hat-phones', '耳機', 60), skin('hat', 'hat-wizard', '巫師帽', 120), skin('hat', 'hat-explorer', '探險帽', 0, 'explore'), skin('hat', 'hat-crown', '皇冠', 0, 'loved'), skin('hat', 'hat-grad', '學士帽', 0, 'guide'), skin('hat', 'hat-idea', '點子燈泡', 0, 'wish'),
  skin('face', 'face-wink', '眨眼', 20), skin('face', 'face-sleepy', '愛睏', 20), skin('face', 'face-round', '圓眼鏡', 40), skin('face', 'face-shades', '墨鏡', 50),
  skin('friend', 'friend-bee', '蜜蜂', 50), skin('friend', 'friend-snail', '蝸牛', 50), skin('friend', 'friend-cat', '小貓', 120), skin('friend', 'friend-robot', '機器人', 120), skin('friend', 'friend-owl', '貓頭鷹', 0, 'sharp'), skin('friend', 'friend-puff', '小毛球', 0, 'host'),
  skin('scene', 'scene-sea', '海邊', 60), skin('scene', 'scene-night', '夜空', 60), skin('scene', 'scene-camp', '露營', 100), skin('scene', 'scene-game', '電玩', 100), skin('scene', 'scene-rainbow', '彩虹', 0, 'steady'),
  skin('wear', 'wear-bow', '蝴蝶結領結', 40), skin('wear', 'wear-cape', '星空披風', 0, 'guard'), skin('wear', 'wear-team', '團隊披風', 0, 'together'),
  skin('back', 'back-wings', '小翅膀', 150), skin('back', 'back-light', '光之翼', 0, 'shine'),
  ...from('2026-12-01', skin('hat', 'hat-beanie', '毛球帽', 60), skin('wear', 'wear-scarf', '毛線圍巾', 50), skin('back', 'back-snow', '雪花光環', 160), skin('scene', 'scene-snow', '雪地', 100)),
  ...from('2027-03-01', skin('hat', 'hat-wreath', '櫻花環', 80), skin('wear', 'wear-sakura', '櫻花結', 60), skin('back', 'back-petal', '花瓣翅膀', 180), skin('scene', 'scene-sakura', '櫻花樹下', 100)),
  one('signs', 'capricorn', '摩羯座', '2026-12-22'),
  one('signs', 'aquarius', '水瓶座', '2027-01-04'),
  one('signs', 'pisces', '雙魚座', '2027-01-11'),
  one('signs', 'aries', '牡羊座', '2027-01-18'),
  one('signs', 'taurus', '金牛座', '2027-01-25'),
  one('signs', 'gemini', '雙子座', '2027-02-01'),
  one('signs', 'cancer', '巨蟹座', '2027-02-08'),
  one('signs', 'leo', '獅子座', '2027-02-15'),
  one('signs', 'virgo', '處女座', '2027-02-22'),
  one('signs', 'libra', '天秤座', '2027-03-01'),
  one('signs', 'scorpio', '天蠍座', '2027-03-08'),
  one('signs', 'sagittarius', '射手座', '2027-03-15'),
  one('years', 'goat', '羊帽', '2027-02-06'),
  one('years', 'monkey', '猴帽', '2027-04-05'),
  one('years', 'rooster', '雞帽', '2027-04-12'),
  one('years', 'dog', '狗帽', '2027-04-19'),
  one('years', 'pig', '豬帽', '2027-04-26'),
  one('years', 'rat', '鼠帽', '2027-05-03'),
  one('years', 'ox', '牛帽', '2027-05-10'),
  one('years', 'tiger', '虎帽', '2027-05-17'),
  one('years', 'rabbit', '兔帽', '2027-05-24'),
  one('years', 'dragon', '龍帽', '2027-05-31'),
  one('years', 'snake', '蛇帽', '2027-06-07'),
  one('years', 'horse', '馬帽', '2027-06-14'),
  taste('summer', 'scene', 'lotus', '白河蓮花', '2027-07-05', '台南白河，7、8 月開花'),
  taste('summer', 'hat', 'mango', '芒果', '2027-07-12', '6 到 8 月是產季'),
  taste('summer', 'hat', 'squid', '鎖管', '2027-07-19', '小的叫小卷，北部 6、7 月常見'),
  taste('summer', 'hat', 'boba', '珍珠奶茶', '2027-07-26', '1980 年代在台灣誕生'),
  taste('summer', 'scene', 'daylily', '六十石山金針花', '2027-08-02', '花蓮富里，7、8 月開花'),
  taste('summer', 'hat', 'dragonfruit', '紅龍果', '2027-08-09', '6 到 11 月都吃得到'),
  taste('summer', 'hat', 'milkfish', '虱目魚', '2027-08-16', '7 到 11 月盛產'),
  taste('summer', 'hat', 'mangoice', '芒果冰', '2027-08-23', '趁芒果季結束前吃一碗'),
  taste('summer', 'scene', 'chive', '大溪韭菜花', '2027-09-06', '桃園大溪，9 月開成一片白'),
  taste('summer', 'hat', 'pomelo', '文旦柚', '2027-09-13', '8 到 10 月，中秋節的水果'),
  taste('summer', 'hat', 'crab', '萬里蟹', '2027-09-20', '新北萬里，9 月有蟹季'),
  taste('summer', 'hat', 'cutlet', '雞排', '2027-09-27', '夜市裡邊走邊吃的炸物'),
  taste('autumn', 'scene', 'silvergrass', '草嶺芒花', '2027-10-04', '新北與宜蘭交界，9、10 月開花'),
  taste('autumn', 'hat', 'persimmon', '柿子', '2027-10-11', '9 到 12 月採收'),
  taste('autumn', 'hat', 'hairtail', '白帶魚', '2027-10-18', '10 月北部海域正多'),
  taste('autumn', 'hat', 'sweetball', '地瓜球', '2027-10-25', '外面脆、裡面是空的才好吃'),
  taste('autumn', 'scene', 'maple', '奧萬大楓葉', '2027-11-08', '南投仁愛，11、12 月轉紅'),
  taste('autumn', 'hat', 'orange', '柳橙', '2027-11-15', '11 月開始上市'),
  taste('autumn', 'hat', 'swordfish', '旗魚', '2027-11-22', '立翅旗魚 10 到 12 月最多'),
  taste('autumn', 'hat', 'wheelcake', '車輪餅', '2027-11-29', '也有人叫它紅豆餅'),
  taste('autumn', 'scene', 'cypress', '三灣落羽松', '2027-12-06', '苗栗三灣，11、12 月轉紅'),
  taste('autumn', 'hat', 'ponkan', '椪柑', '2027-12-13', '10 月開始採收，皮鬆好剝'),
  taste('autumn', 'hat', 'mullet', '烏魚', '2027-12-20', '冬至前後游到台灣海峽'),
  taste('autumn', 'hat', 'xiaolongbao', '小籠包', '2027-12-27', '先咬一小口，喝完湯再吃'),
  // 每個月 1 日推出當月的那一處，一年集滿。
  ...MONTHS.map((m, i): Skin => ({ ...skin('scene', WORLD[i]!, m.world.name, 30), set: 'world', since: `2027-${String(i + 1).padStart(2, '0')}-01`, fact: `${m.world.where}，${m.world.when}` })),
  { ...skin('back', 'back-galaxy', '星河', 0), prize: 'signs' }, { ...skin('scene', 'scene-lantern', '燈會', 0), prize: 'years' }, { ...skin('scene', 'scene-market', '夜市', 0), prize: 'summer' }, { ...skin('back', 'back-maple', '紅葉光環', 0), prize: 'autumn' }, { ...skin('back', 'back-balloon', '熱氣球', 0), prize: 'world' },
]

/** 每個位置戴著什麼；沒有就是原本的樣子。 */
export type Worn = Partial<Record<Slot, string>>
export interface Sprout {
  /** 收起來了：不顯示，也不再記錄。 */
  off: boolean
  total: number; left: number; today: number
  /** 有來過幾天。 */ visits: number
  /** 上次來那天到現在，收到幾次謝謝。 */ thanked: number
  /** 上次來那天到現在，一天最多有幾位同事看過他整理的資料：null 是沒有，0 是有但人少不說幾位，其他是「幾位以上」。 */ seen: number | null
  owned: string[]; worn: Worn; feats: Feats
  /** 小房間裡擺了什麼。 */ room: Spots
}
export const reached = (feats: Feats, quest: QuestId) => { const q = QUESTS.find((x) => x.id === quest)!; return feats[q.of] >= q.goal }
/** 可以戴的：換過的，或任務完成了，或集滿那一套。 */
export const has = (s: Pick<Sprout, 'owned' | 'feats'>, k: Skin) => (k.quest ? reached(s.feats, k.quest) : k.prize ? SKINS.every((x) => x.set !== k.prize || s.owned.includes(x.id)) : s.owned.includes(k.id))
