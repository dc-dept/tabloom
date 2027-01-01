// 「為什麼他看不到」：照實際判斷的順序（docs/permissions.md）說出是哪一條擋住。畫面與伺服器共用的形狀。

/** sees 是結論；lines 一句一句說原因，第一句就是擋住（或放行）的那一條；fix 是可以怎麼做。 */
export interface WhySees { who: string; sees: 'all' | 'part' | 'none' | 'unknown'; lines: string[]; fix?: string }
