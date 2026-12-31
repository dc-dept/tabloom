import { readFile, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { HostProblems } from '../../shared/types.ts'

/** deploy/tabloom 每次備份後留下的紀錄。時間都是秒。 */
interface Note { failed: boolean; last: number | null; cert: number | null; /** 最近一次實際還原成功。 */ drill?: number | null; /** 最近一次演練還原不了。 */ broken?: boolean }

const DAY = 86_400
/** 每晚備份一次，超過這麼久沒有就是沒做成，例如 VM 當時關機。 */
const BACKUP_LATE = 2 * DAY
const CERT_SOON = 14 * DAY
const LOW_DISK = 5e9

/** 需要管理員處理的事；都正常時是空的。 */
export function judge(note: Note, free: number, now: number): HostProblems {
  const iso = (s: number) => new Date(s * 1000).toISOString()
  return {
    ...((note.failed || (note.last ?? 0) < now - BACKUP_LATE) && { backup: { last: note.last === null ? null : iso(note.last) } }),
    ...(note.broken && { drill: true as const }),
    ...(free < LOW_DISK && { free: Math.round(free / 1e8) / 10 }),
    ...(note.cert !== null && note.cert < now + CERT_SOON && { cert: iso(note.cert) }),
  }
}

/** 正式站的 VM 有沒有問題。file 在 VM 的磁碟上，所以也用它看磁碟剩多少；沒有設定或還沒備份過就不說。 */
export async function hostProblems(file: string | null): Promise<HostProblems> {
  if (!file) return {}
  try {
    const [note, disk] = await Promise.all([readFile(file, 'utf8'), statfs(dirname(file))])
    return judge(JSON.parse(note) as Note, disk.bavail * disk.bsize, Date.now() / 1000)
  } catch { return {} }
}

/** 這台 VM 最近的備份與還原演練；不是裝在 VM 時是 null。 */
export async function hostBackup(file: string | null) {
  if (!file) return null
  const note = await readFile(file, 'utf8').then((t) => JSON.parse(t) as Note, () => null)
  const iso = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null)
  return { by: 'host' as const, last: iso(note?.last), failed: note?.failed ?? false, drill: iso(note?.drill) }
}
