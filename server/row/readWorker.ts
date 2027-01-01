import { parentPort, workerData } from 'node:worker_threads'
import { readPieces } from './reading.ts'

const { bytes, name } = workerData as { bytes: Uint8Array<ArrayBuffer>; name: string }
readPieces(bytes, name).then((r) => parentPort!.postMessage(r), (e: unknown) => parentPort!.postMessage({ error: e instanceof Error ? e.message : '讀不出來' }))
