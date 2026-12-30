// 模擬的情境：產品負責人維護一張選型表，業務用一句話問有沒有合適的型號。內容都是編的。

export const PRODUCTS = '螢幕選型表'

export const PRODUCT_FIELDS = [
  { name: '型號', kind: 'text' },
  { name: '尺寸（吋）', kind: 'number' },
  { name: '面板', kind: 'select', options: ['IPS', 'VA', 'OLED'] },
  { name: '應用', kind: 'multi', options: ['辦公', '醫療', '電競', '戶外看板'] },
  { name: '是否可壁掛', kind: 'checkbox' },
  { name: '防眩光', kind: 'checkbox' },
  { name: '亮度（nits）', kind: 'number' },
  { name: '負責人', kind: 'text' },
  { name: '最後確認日', kind: 'date' },
]

export const PRODUCT_ROWS = ([
  ['DEMO-2401', 23.8, 'IPS', '辦公', true, true, 300, '示範 PM 甲', '2026-12-15'],
  ['DEMO-2402', 23.8, 'VA', '辦公', false, true, 250, '示範 PM 甲', '2026-12-15'],
  ['DEMO-2701', 27, 'IPS', '辦公\n醫療', true, true, 400, '示範 PM 甲', '2026-11-30'],
  ['DEMO-2702', 27, 'OLED', '電競', true, false, 450, '示範 PM 乙', '2026-12-20'],
  ['DEMO-2703', 27, 'IPS', '醫療', false, true, 500, '示範 PM 乙', '2026-06-01'],
  ['DEMO-3201', 31.5, 'VA', '電競', true, false, 350, '示範 PM 乙', '2026-12-20'],
  ['DEMO-3202', 31.5, 'IPS', '醫療', true, true, 600, '示範 PM 甲', '2026-12-01'],
  ['DEMO-5501', 55, 'VA', '戶外看板', true, true, 2500, '示範 PM 丙', '2026-05-10'],
] as const).map((r) => Object.fromEntries(PRODUCT_FIELDS.map((f, i) => [f.name, r[i]!])))

/** 業務會怎麼問，以及應該找到哪些型號。unsure 是表格裡沒有、一定要說出來的要求。 */
export const QUESTIONS: { ask: string; find: string[]; unsure?: string[] }[] = [
  { ask: '客戶要 27 吋以上、可以壁掛的醫療用螢幕，有哪些？', find: ['DEMO-2701', 'DEMO-3202'] },
  { ask: '有沒有 OLED 的電競螢幕', find: ['DEMO-2702'] },
  { ask: '亮度至少 500 nits 的有哪些型號？', find: ['DEMO-2703', 'DEMO-3202', 'DEMO-5501'] },
  { ask: 'ips，不要壁掛', find: ['DEMO-2703'] },
  { ask: 'DEMO-5501 的負責人是誰', find: ['DEMO-5501'] },
  { ask: 'demo 2402 要找誰問', find: ['DEMO-2402'] },
  { ask: '24 到 32 吋、防眩光', find: ['DEMO-2701', 'DEMO-2703', 'DEMO-3202'] },
  { ask: 'IPS 或 OLED 都可以', find: ['DEMO-2401', 'DEMO-2701', 'DEMO-2702', 'DEMO-2703', 'DEMO-3202'] },
  { ask: '示範 PM 乙負責哪些', find: ['DEMO-2702', 'DEMO-2703', 'DEMO-3201'] },
  { ask: '有 IPS 而且支援觸控筆的嗎？', find: ['DEMO-2401', 'DEMO-2701', 'DEMO-2703', 'DEMO-3202'], unsure: ['支援觸控筆'] },
  { ask: 'OLED 的醫療螢幕', find: [] },
  // 否定的字夾在兩個條件中間，只否定後面那個；後面沒有別的字，才是否定前面的。
  { ask: 'OLED 不需要防眩光的', find: ['DEMO-2702'] },
  { ask: 'VA 沒有壁掛的有哪些', find: ['DEMO-2402'] },
  { ask: '電競 不要 OLED', find: ['DEMO-3201'] },
  { ask: '27 吋 不用 IPS', find: ['DEMO-2702'] },
  { ask: '醫療用 不要太重的', find: ['DEMO-2701', 'DEMO-2703', 'DEMO-3202'], unsure: ['不要太重'] },
  { ask: '防眩光，VA 不要', find: ['DEMO-2401', 'DEMO-2701', 'DEMO-2703', 'DEMO-3202'] },
  { ask: '防眩光，除了 VA 以外的有哪些', find: ['DEMO-2401', 'DEMO-2701', 'DEMO-2703', 'DEMO-3202'] },
  { ask: 'VA 以外、可壁掛的電競螢幕', find: ['DEMO-2702'] },
  { ask: '有沒有適合當戶外看板、需要防眩光的 VA', find: ['DEMO-5501'] },
  { ask: '明天會下雨嗎', find: [], unsure: ['明天會下雨'] },
]
