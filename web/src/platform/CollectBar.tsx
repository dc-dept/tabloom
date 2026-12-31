import { useEffect, useRef } from 'react'
import { MAX_SCREENS } from '../../../shared/platform/feedback.ts'
import { overDialogs } from '../ui/ui.tsx'
import { copyScreen } from './capture.ts'
import { back, shoot, useCollected } from './collect.ts'

/** 給意見時去逛別頁：一直留在下面，走到哪裡都能再截一個。 */
function Bar({ onReview }: { onReview: () => void }) {
  const { items, going, busy, problem } = useCollected()
  const early = useRef<ReturnType<typeof copyScreen> | undefined>(undefined)
  if (!going) return null
  return (
    <div className="collect" data-feedback="" role="region" aria-label="給意見">
      <span role="status">{problem || (busy ? '正在截…' : `已加 ${items.length} 個畫面`)}</span>
      {/* 按下去時選單會收起來，所以在那之前先抄好。 */}
      {items.length < MAX_SCREENS && <button type="button" disabled={busy} onPointerDownCapture={() => { early.current = copyScreen() }} onPointerLeave={() => { early.current = undefined }} onClick={() => { void shoot(early.current); early.current = undefined }}>截這個畫面</button>}
      <button type="button" className="primary" onClick={() => { back(); onReview() }}>看過再送出</button>
    </div>
  )
}

export function CollectBar({ onReview }: { onReview: () => void }) {
  const review = useRef(onReview)
  useEffect(() => { review.current = onReview })
  useEffect(() => { overDialogs.bar = () => <Bar onReview={() => review.current()} />; return () => { overDialogs.bar = null } }, [])
  return <Bar onReview={onReview} />
}
