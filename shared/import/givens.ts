import { openBook } from './book.ts'
import type { Given } from './lineage.ts'
import { tidy, tidyValues, type Note } from './tidy.ts'
import { isZip, type SheetData } from './xlsx.ts'
import { readLinks } from './xlsxLinks.ts'

export interface GivenBook extends Given { hidden?: boolean; notes: Note[]; pictures?: SheetData['pictures'] }

/** 讀出好幾個檔案裡的每一張工作表，一張工作表可能有好幾份清單。 */
export async function readBooks(files: { name: string; bytes: Uint8Array<ArrayBuffer> }[], step?: (name: string) => void): Promise<GivenBook[]> {
  const all: GivenBook[] = []
  for (const { name, bytes } of files) {
    step?.(name)
    const bare = name.replace(/\.[^.]+$/, '')
    const sheets = await openBook(bytes, bare), book = isZip(bytes) ? await readLinks(bytes).catch(() => null) : null
    for (const s of sheets) {
      const data = await s.read(), notes: Note[] = []
      const first = data.rows.length > 1 ? tidy(data) : null
      const lists = first ? (first.parts.length > 1 ? first.parts.map((_, part) => tidy(data, { part })) : [first]).flatMap((found) => {
        const { rows, notes: more } = tidyValues(found, { about: [bare, ...(found.head ? data.rows.slice(0, found.head).flat() : [])].filter(Boolean) })
        notes.push(...found.notes, ...more)
        return rows.length && found.header.length ? [{ header: found.header, rows, head: found.head }] : []
      }) : []
      all.push({ file: name, sheet: s.name, alone: sheets.length === 1, ...(s.hidden && { hidden: true }), data, lists, book, notes, ...(data.pictures && { pictures: data.pictures }) })
    }
  }
  return all
}
