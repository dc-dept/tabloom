import { useCallback, useEffect, useRef, useState } from 'react'
import { stageOf, type Sprout } from '../../../shared/learn/sprout.ts'
import { account } from '../api.ts'
import { SproutArt, type Mood } from './SproutArt.tsx'

/** 做完一件事時，要不要讓絨絨獸出來。收起來或沒讀到時是 null，畫面就和原本一樣。 */
export function useSprout() {
  const [sprout, setSprout] = useState<Sprout | null>(null)
  /** 這一次與打開之後各多了多少陽光；只說伺服器真的記到的。 */
  const [gained, setGained] = useState({ now: 0, all: 0 })
  const first = useRef<number | null>(null), last = useRef(0)
  const read = useCallback(() => { setGained((g) => ({ ...g, now: 0 })); return account.sprout().then((s) => {
    first.current ??= last.current = s.total
    setGained({ now: s.total - last.current, all: s.total - first.current })
    last.current = s.total
    setSprout(s)
  }, () => {}) }, [])
  useEffect(() => { void read() }, [read])
  return { sprout: sprout?.off ? null : sprout, gained, read }
}

/** 旁邊已經寫著做好了什麼，所以圖不另外唸出來。 */
export const Joy = ({ sprout, mood }: { sprout: Sprout; mood: Mood }) => <span className="joy"><SproutArt worn={sprout.worn} stage={stageOf(sprout.total)} mood={mood} /></span>
