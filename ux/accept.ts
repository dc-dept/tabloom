import type { Task } from './tasks.ts'

const clock = { today: '2026-12-28', timeZone: 'Asia/Taipei' }

/** 驗收用的起點：七種範本的資料，三個身分共用。照 docs/acceptance.md 一項一項操作，用 `as` 換人。 */
export const ACCEPT: Task[] = [{
  id: '驗收',
  goal: '照 docs/acceptance.md 逐項操作。用「as 看」「as 改」「as 管」換成只能看的、能改的、管理的人，三個人看到的是同一份資料。',
  limit: 9999,
  before: async (call) => {
    for (const template of ['equipment', 'projects', 'budget', 'crm', 'rooms', 'stock', 'specs']) await call('POST', '/templates', { template, clock })
  },
  check: async () => null,
}]
