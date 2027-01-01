// 接下來去哪裡：台灣與世界各一個地方，加一種當季水果。月份都查得到來源（docs/notes/learn.md），改的時候一起查。
export interface Place { name: string; where: string; /** 什麼時候去。 */ when: string }
/** 第一個是 1 月。 */
export const MONTHS: { taiwan: Place; fruit: string; world: Place }[] = [
  { taiwan: { name: '梅嶺梅花', where: '台南楠西', when: '1、2 月開花' }, fruit: '棗子', world: { name: '羅瓦涅米極光', where: '芬蘭', when: '9 到 4 月看得到' } },
  { taiwan: { name: '武陵櫻花', where: '台中和平', when: '1、2 月開花' }, fruit: '蓮霧', world: { name: '烏尤尼天空之鏡', where: '玻利維亞', when: '12 到 4 月的雨季才有' } },
  { taiwan: { name: '陽明山海芋', where: '台北北投', when: '3、4 月開花' }, fruit: '鳳梨', world: { name: '東京櫻花', where: '日本', when: '3 月底到 4 月初' } },
  { taiwan: { name: '瑞里紫藤', where: '嘉義梅山', when: '3、4 月開花' }, fruit: '桃子', world: { name: '庫肯霍夫鬱金香', where: '荷蘭', when: '3 月底到 5 月中' } },
  { taiwan: { name: '公館油桐花', where: '苗栗公館', when: '5、6 月開花' }, fruit: '李子', world: { name: '里斯本藍花楹', where: '葡萄牙', when: '5、6 月開花' } },
  { taiwan: { name: '新化阿勃勒', where: '台南新化', when: '5、6 月開花' }, fruit: '荔枝', world: { name: '普羅旺斯薰衣草', where: '法國', when: '6 月中到 7 月中' } },
  { taiwan: { name: '白河蓮花', where: '台南白河', when: '7、8 月開花' }, fruit: '芒果', world: { name: '拉普蘭永晝', where: '瑞典', when: '7 月半夜太陽還在' } },
  { taiwan: { name: '六十石山金針花', where: '花蓮富里', when: '7、8 月開花' }, fruit: '紅龍果', world: { name: '馬賽馬拉大遷徙', where: '肯亞', when: '7 到 10 月，牛羚過河' } },
  { taiwan: { name: '大溪韭菜花', where: '桃園大溪', when: '9、10 月開花' }, fruit: '文旦柚', world: { name: '阿岡昆楓葉', where: '加拿大安大略', when: '9、10 月轉紅' } },
  { taiwan: { name: '草嶺芒花', where: '新北與宜蘭交界', when: '9、10 月開花' }, fruit: '柿子', world: { name: '西澳野花', where: '澳洲', when: '8 到 10 月開花' } },
  { taiwan: { name: '奧萬大楓葉', where: '南投仁愛', when: '11、12 月轉紅' }, fruit: '柳橙', world: { name: '京都紅葉', where: '日本', when: '11 月轉紅' } },
  { taiwan: { name: '三灣落羽松', where: '苗栗三灣', when: '11、12 月轉紅' }, fruit: '椪柑', world: { name: '巴塔哥尼亞魯冰花', where: '智利', when: '11、12 月開花' } },
]
/** 世界那一處的造型代號，第一個是 1 月。 */
export const WORLD = ['aurora', 'uyuni', 'tokyo', 'tulip', 'lisbon', 'lavender', 'midnight', 'mara', 'algonquin', 'outback', 'kyoto', 'patagonia'].map((id) => `scene-${id}`)

/** 每長大一階，能往後看幾個月。看累計得到的陽光，所以換造型不會變近。 */
export const FAR = [2, 3, 4, 6, 9, 11]
/** 還有幾個月，現在先做什麼。 */
export const plan = (months: number) => months >= 6 ? '先選好想去的地方，記下日子' : months >= 3 ? '可以看機票，和同事排好休假' : months ? '訂住宿，排每天要去哪裡' : '台灣這一處，這個週末就能去'
