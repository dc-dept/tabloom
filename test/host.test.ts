import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { hostProblems, judge } from '../server/platform/host.ts'

const now = Date.parse('2026-12-29T00:00:00Z') / 1000, DAY = 86_400
const fine = { failed: false, last: now - DAY / 2, cert: now + 90 * DAY }

test('備份沒做成、磁碟快滿、憑證快到期才提醒', () => {
  expect(judge(fine, 50e9, now)).toEqual({})
  expect(judge({ ...fine, drill: now, broken: true }, 50e9, now)).toEqual({ drill: true })
  expect(judge({ ...fine, cert: null }, 50e9, now)).toEqual({})
  expect(judge({ ...fine, failed: true }, 50e9, now)).toEqual({ backup: { last: '2026-12-28T12:00:00.000Z' } })
  // 沒有失敗的紀錄，但好幾天沒有備份：VM 當時可能沒開機。
  expect(judge({ ...fine, last: now - 3 * DAY }, 50e9, now).backup).toBeTruthy()
  expect(judge({ ...fine, failed: true, last: null }, 50e9, now)).toEqual({ backup: { last: null } })
  expect(judge({ ...fine, cert: now + 5 * DAY }, 2.34e9, now)).toEqual({ free: 2.3, cert: '2027-01-03T00:00:00.000Z' })
})

test('沒有裝在 VM、還沒備份過或讀不懂時，不提醒', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tabloom-'))
  expect(await hostProblems(null)).toEqual({})
  expect(await hostProblems(join(dir, 'host.json'))).toEqual({})
  await writeFile(join(dir, 'host.json'), '{"failed":true,"last":null,"cert":null}\n')
  expect((await hostProblems(join(dir, 'host.json'))).backup).toEqual({ last: null })
  await writeFile(join(dir, 'host.json'), '{')
  expect(await hostProblems(join(dir, 'host.json'))).toEqual({})
})
