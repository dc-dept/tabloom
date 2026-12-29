import { Component, type ReactNode } from 'react'
import { reload } from './hosted.ts'

interface Props { /** 目前在哪裡；換到別處時再試一次。 */ at: string; children: ReactNode }

/** 裡面的畫面出錯時只換掉這一塊，外面的選單還能用。 */
export class Boundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override componentDidUpdate(was: Props) { if (this.state.failed && was.at !== this.props.at) this.setState({ failed: false }) }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="empty" role="alert">
        <h1>這個畫面打不開</h1>
        <p>已經存好的資料不受影響。可以重新整理，或先到其他表格；如果一直這樣，請告訴管理 tabloom 的人是在哪個畫面。</p>
        <button className="primary" onClick={reload}>重新整理</button>
      </div>
    )
  }
}
