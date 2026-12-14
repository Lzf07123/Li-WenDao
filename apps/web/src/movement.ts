import { EDGE, RATE, SIZE, pace } from '../../../packages/game-config'
import type { Body, Frame, Pt } from '../../../packages/protocol'

const interval = (2 * 1000) / RATE // 每两次逻辑更新发送一次快照，单位为毫秒
const predictionLimit = 2.5 * interval // 漏一包后再容许一个逻辑步的抖动
const renderDelay = 1.25 * interval
type Step = Pt & { from: number; to: number } // 这一段的速度，单位为像素/毫秒
const clamp = (x: number) => Math.max(EDGE, Math.min(SIZE - EDGE, x))
const advance = (p: Pt, vector: Pt, scale: number) => ({
  x: clamp(p.x + vector.x * scale),
  y: clamp(p.y + vector.y * scale)
})
const beyondRounding = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - 0.5)

function reconcile(p: Pt, target: Pt, dir: Pt, speed: number, elapsed: number) {
  let dx = target.x - p.x
  let dy = target.y - p.y
  let k = 1 - Math.exp(-elapsed / 100)
  const input = Math.hypot(dir.x, dir.y)
  if (input) {
    // 快照按整像素取整。移动中忽略半像素内的误差，停下后精确收敛。
    dx = beyondRounding(dx)
    dy = beyondRounding(dy)
    const error = Math.hypot(dx, dy)
    // 一次快照内的偏差每帧最多修正本帧位移的 10%，更大的误差仍需及时追回。
    const excess = Math.max(0, error - speed * interval)
    if (error) k = Math.min(k, (input * speed * elapsed * 0.1 + excess * k) / error)
  }
  return { x: p.x + dx * k, y: p.y + dy * k }
}

export class Movement {
  local?: Pt
  blend = 1
  private anchor?: Pt
  private id?: string
  private serverTime?: number
  private snapshotAt = 0
  private receivedAt = 0
  private renderedAt = 0
  private renderAge = 0
  private steps: Step[] = []
  private previous?: Body[]
  private players?: Body[]
  private span = 0

  teammate(p: Body): Pt {
    const late = this.renderAge - renderDelay
    if (late <= 0 || !p.hp || !p.online) return p
    const prev = this.previous?.find((q) => q.id === p.id)
    if (!prev?.hp || !prev.online) return p
    // 插值用尽后才沿最近两次快照的速度短暂前推，避免正常收包时增加显示延迟。
    const k = Math.min(late, predictionLimit - renderDelay) / this.span
    return advance(p, { x: p.x - prev.x, y: p.y - prev.y }, k)
  }

  update(now: number, frame: Frame, me: Body | undefined, dir: Pt) {
    const elapsed = Math.max(0, now - this.renderedAt)
    const fresh = frame.time !== this.serverTime
    const gap = (frame.time - (this.serverTime ?? 0)) * 1000
    const stale = Math.max(gap, now - this.receivedAt) > 4 * interval
    const reset = fresh && (this.serverTime === undefined || gap < 0 || stale)

    // 延迟的快照仍按服务器时间定位，避免到达较晚就把本机时钟往回拨。
    if (fresh) {
      const previousDelay = this.receivedAt - this.snapshotAt
      const delay = reset ? 0 : Math.max(0, Math.min(predictionLimit, now - this.snapshotAt - gap))
      this.snapshotAt = now - delay
      // 连续两包都迟到时，给远端插值重新留出时间，避免持续延迟让每次收包都瞬移。
      const shift = Math.max(0, Math.min(previousDelay, delay) - interval / 4)
      this.renderAge = Math.min(interval, delay - shift)
      this.previous = reset ? undefined : this.players
      this.players = frame.players
      this.span = gap
      this.serverTime = frame.time
      this.receivedAt = now
    } else this.renderAge += elapsed
    const remaining = renderDelay - this.renderAge
    this.blend = reset || remaining <= 0 ? 1 : elapsed / (elapsed + remaining)

    if (!me || !me.hp || !me.online || reset || this.id !== me.id || !this.local || !this.anchor) {
      this.local = me && { x: me.x, y: me.y }
      this.anchor = this.local
      this.steps.length = 0
    } else {
      const until = Math.min(now, this.receivedAt + predictionLimit)
      const dt = Math.max(0, until - this.renderedAt)
      const speed = pace(me.skills.speed) / 1000
      const p = advance(this.local, dir, speed * dt)
      if (dt) this.steps.push({ from: this.renderedAt, to: until, x: dir.x * speed, y: dir.y * speed })
      if (fresh) {
        // 按快照之后各段真实输入重放，不能用刚刚切换的方向补算整段延迟。
        const at = this.snapshotAt
        this.steps = this.steps.filter((s) => s.to > at)
        this.anchor = me
        for (const s of this.steps) this.anchor = advance(this.anchor, s, s.to - Math.max(s.from, at))
      } else this.anchor = advance(this.anchor, dir, speed * dt)
      this.local = reconcile(p, this.anchor, dir, speed, elapsed)
    }
    this.id = me?.id
    this.renderedAt = now
  }
}
