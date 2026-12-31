// 每個人自己的一株小苗：整理資料、資料有人用、試新功能都會得到陽光，陽光可以換造型。
// 每一種陽光都有一天的上限，而且同一筆資料、同一位同事一天只算一次，所以用程式重複送也不會比平常認真用的人多。

export type Gain = 'care' | 'used' | 'look' | 'help' | 'try' | 'tour'
/** each 是一次幾點，most 是一天最多算幾次；試新功能是每一種只算一次。 */
export const GAINS: Record<Gain, { text: string; how: string; each: number; most: number }> = {
  used: { text: '你整理的資料有人看', how: '每天每位同事算一次', each: 3, most: 10 },
  care: { text: '整理資料', how: '新增、修改，同一筆一天算一次', each: 2, most: 10 },
  help: { text: '說出哪一筆有錯，也處理好了', how: '由維護的人確認才算', each: 5, most: 4 },
  look: { text: '打開表格查資料', how: '每天前三張表', each: 1, most: 3 },
  tour: { text: '走完一章導覽', how: '每一章算一次', each: 5, most: 20 },
  try: { text: '第一次用一種功能', how: '每一種算一次', each: 5, most: 20 },
}
/** 第一次用會得到陽光的功能，代號和 usage.ts 的 TASKS 相同。 */
export const TRIED = ['import', 'table', 'field', 'view', 'remind', 'rule', 'automate', 'check', 'confirm', 'gate', 'ask-people', 'answer', 'report', 'comment', 'ask', 'search', 'teams', 'delivery']

/** 總共得到多少陽光就長到哪裡；換造型不會變小。 */
export const STAGES = [
  { name: '剛發芽', from: 0 }, { name: '長出葉子', from: 40 }, { name: '長高了', from: 150 }, { name: '有花苞', from: 400 }, { name: '開花', from: 900 }, { name: '結滿棉花', from: 2000 },
] as const
export const stageOf = (total: number) => STAGES.findLastIndex((s) => total >= s.from)

/** 從紀錄算出來的，只會增加。 */
export interface Feats { tours: number; tries: number; weeks: number; days: number; best: number; helps: number }
export const QUESTS = [
  { id: 'guide', name: '認路', text: '走完 5 章導覽', of: 'tours', goal: 5 },
  { id: 'explore', name: '探險家', text: '用過 8 種不同的功能', of: 'tries', goal: 8 },
  { id: 'sharp', name: '火眼金睛', text: '說出 3 筆有錯，也都處理好了', of: 'helps', goal: 3 },
  { id: 'steady', name: '細水長流', text: '有 6 個星期整理過資料', of: 'weeks', goal: 6 },
  { id: 'loved', name: '大家都在用', text: '一天有 5 位同事看你整理的資料', of: 'best', goal: 5 },
  { id: 'keeper', name: '老園丁', text: '有 60 天整理過資料', of: 'days', goal: 60 },
] as const satisfies { id: string; name: string; text: string; of: keyof Feats; goal: number }[]
export type QuestId = (typeof QUESTS)[number]['id']

export type Slot = 'pot' | 'hat' | 'face' | 'friend' | 'scene'
export const SLOTS: Record<Slot, string> = { pot: '花盆', hat: '頭上', face: '表情', friend: '朋友', scene: '背景' }
/** 有 quest 的只能完成任務得到，不能換。 */
export interface Skin { id: string; slot: Slot; name: string; price: number; quest?: QuestId }
const skin = (slot: Slot, id: string, name: string, price: number, quest?: QuestId): Skin => ({ id, slot, name, price, ...(quest && { quest }) })
export const SKINS: Skin[] = [
  skin('pot', 'pot-mug', '咖啡杯', 40), skin('pot', 'pot-cat', '貓咪盆', 60), skin('pot', 'pot-pixel', '像素盆', 80), skin('pot', 'pot-star', '星空盆', 100), skin('pot', 'pot-rocket', '火箭', 200), skin('pot', 'pot-gold', '金盆', 0, 'keeper'),
  skin('hat', 'hat-straw', '草帽', 30), skin('hat', 'hat-bow', '蝴蝶結', 30), skin('hat', 'hat-cap', '棒球帽', 30), skin('hat', 'hat-phones', '耳機', 60), skin('hat', 'hat-wizard', '巫師帽', 120), skin('hat', 'hat-explorer', '探險帽', 0, 'explore'), skin('hat', 'hat-crown', '皇冠', 0, 'loved'), skin('hat', 'hat-grad', '學士帽', 0, 'guide'),
  skin('face', 'face-wink', '眨眼', 20), skin('face', 'face-sleepy', '愛睏', 20), skin('face', 'face-round', '圓眼鏡', 40), skin('face', 'face-shades', '墨鏡', 50),
  skin('friend', 'friend-bee', '蜜蜂', 50), skin('friend', 'friend-snail', '蝸牛', 50), skin('friend', 'friend-cat', '小貓', 120), skin('friend', 'friend-robot', '機器人', 120), skin('friend', 'friend-owl', '貓頭鷹', 0, 'sharp'),
  skin('scene', 'scene-sea', '海邊', 60), skin('scene', 'scene-night', '夜空', 60), skin('scene', 'scene-camp', '露營', 100), skin('scene', 'scene-game', '電玩', 100), skin('scene', 'scene-rainbow', '彩虹', 0, 'steady'),
]

/** 每個位置戴著什麼；沒有就是原本的樣子。 */
export type Worn = Partial<Record<Slot, string>>
export interface Sprout {
  /** 收起來了：不顯示，也不再記錄。 */
  off: boolean
  total: number; left: number; today: number
  owned: string[]; worn: Worn; feats: Feats
}
export const reached = (feats: Feats, quest: QuestId) => { const q = QUESTS.find((x) => x.id === quest)!; return feats[q.of] >= q.goal }
/** 可以戴的：換過的，或任務完成了。 */
export const has = (s: Pick<Sprout, 'owned' | 'feats'>, k: Skin) => (k.quest ? reached(s.feats, k.quest) : s.owned.includes(k.id))
