import { EDGE, RATE, SIZE, pace } from '../../../packages/game-config'
import type { Body, Frame, Input, Pt } from '../../../packages/protocol'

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

function stopBlend(distance: number, speed: number, elapsed: number) {
  if (distance < 0.5) return 1
  return Math.min(1 - Math.exp(-elapsed / 80), (speed * elapsed * 0.5) / 1000 / distance)
}

function reconcile(from: Pt, p: Pt, target: Pt, speed: number, elapsed: number) {
  const dx = beyondRounding(target.x - p.x)
  const dy = beyondRounding(target.y - p.y)
  const error = Math.hypot(dx, dy)
  if (!error) return p
  // 用边界裁剪后实际走过的距离，贴墙时不能靠校正倒退。
  const vx = p.x - from.x
  const vy = p.y - from.y
  const distance = Math.hypot(vx, vy)
  if (!distance) return p
  // 小偏差只沿当前输入方向校正。较大的横向偏差与纵向偏差共用同一帧的位移上限。
  const along = (dx * vx + dy * vy) / (distance * distance)
  const lateral = Math.max(0, 1 - (speed * interval) / error)
  const x = vx * along + (dx - vx * along) * lateral
  const y = vy * along + (dy - vy * along) * lateral
  const limit = distance * 0.1
  const k = Math.min(1 - Math.exp(-elapsed / 100), limit / (Math.hypot(x, y) || 1))
  return advance(p, { x, y }, k)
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
  private elapsed = 0
  private renderAge = 0
  private steps: Step[] = []
  private lastDir: Pt = { x: 0, y: 0 }
  private stopped?: Pt
  private settling = false
  private previous?: Body[]
  private players?: Body[]
  private span = 0

  teammate(p: Body, shown: Pt = p) {
    const late = this.renderAge - renderDelay
    const prev = this.previous?.find((q) => q.id === p.id)
    let target: Pt = p
    let blend = this.blend
    let resting = false
    if (p.hp && p.online && prev?.hp && prev.online) {
      resting = p.x === prev.x && p.y === prev.y
      if (resting) {
        // 停步包迟到时可能已经外推过头，校正不应导致角色转身。
        const distance = Math.hypot(p.x - shown.x, p.y - shown.y)
        blend = stopBlend(distance, pace(p.skills.speed), this.elapsed)
      } else if (late > 0) {
        const k = Math.min(late, predictionLimit - renderDelay) / this.span
        target = advance(p, { x: p.x - prev.x, y: p.y - prev.y }, k)
      }
    }
    return { x: target.x, y: target.y, blend, resting }
  }

  update(now: number, frame: Frame, me: Body | undefined, dir: Input) {
    const elapsed = Math.max(0, now - this.renderedAt)
    this.elapsed = elapsed
    const fresh = frame.time !== this.serverTime
    const gap = (frame.time - (this.serverTime ?? 0)) * 1000
    // 断流后可能先收到积压的旧包。只有服务器时间也跨过长间隔，才重置本机位置。
    const reset = fresh && (this.serverTime === undefined || gap < 0 || gap > 4 * interval)
    const rebuffer = reset || (fresh && now - this.receivedAt > 4 * interval)

    // 延迟的快照仍按服务器时间定位，避免到达较晚就把本机时钟往回拨。
    if (fresh) {
      const previousDelay = this.receivedAt - this.snapshotAt
      const delay = rebuffer ? 0 : Math.max(0, Math.min(predictionLimit, now - this.snapshotAt - gap))
      this.snapshotAt = now - delay
      // 连续两包都迟到时，给远端插值重新留出时间，避免持续延迟让每次收包都瞬移。
      const shift = Math.max(0, Math.min(previousDelay, delay) - interval / 4)
      this.renderAge = Math.min(interval, delay - shift)
      this.previous = rebuffer ? undefined : this.players
      this.players = frame.players
      this.span = gap
      this.serverTime = frame.time
      this.receivedAt = now
    } else this.renderAge += elapsed
    const remaining = renderDelay - this.renderAge
    this.blend = rebuffer || remaining <= 0 ? 1 : elapsed / (elapsed + remaining)

    const waiting = dir.at !== undefined && frame.input?.at !== dir.at && now - dir.at < predictionLimit
    if (!me || !me.hp || !me.online || reset || this.id !== me.id || !this.local || !this.anchor) {
      this.local = me && { x: me.x, y: me.y }
      this.anchor = this.local
      this.stopped = undefined
      this.settling = false
      this.steps.length = 0
    } else if (!dir.x && !dir.y) {
      // 松手当帧锁住画面。等待停步指令生效，再用连续两包静止确认落点。
      const speed = pace(me.skills.speed)
      const dx = me.x - this.local.x
      const dy = me.y - this.local.y
      const distance = Math.hypot(dx, dy)
      if (fresh || waiting) {
        const confirmed = !waiting && this.stopped?.x === me.x && this.stopped.y === me.y
        this.settling = confirmed && (this.settling || distance > speed / RATE + Math.SQRT1_2)
        this.stopped = waiting ? undefined : me
      }
      if (this.settling) {
        const k = stopBlend(distance, speed, elapsed)
        this.local = advance(this.local, { x: dx, y: dy }, k)
        if (k === 1) this.settling = false
      }
      this.anchor = this.local
      this.steps.length = 0
    } else {
      this.stopped = undefined
      this.settling = false
      const until = Math.min(now, this.receivedAt + predictionLimit)
      const dt = Math.min(predictionLimit, Math.max(0, until - this.renderedAt))
      const speed = pace(me.skills.speed) / 1000
      const p = advance(this.local, dir, speed * dt)
      if (dt) this.steps.push({ from: until - dt, to: until, x: dir.x * speed, y: dir.y * speed })
      const start = this.snapshotAt - predictionLimit
      if (fresh && (frame.input || !waiting || this.steps[0]?.from <= start)) {
        // 本机输入的起点 + 已模拟的时长，才是这包位置覆盖到的本机时间。旧服务器沿用快照时钟。
        const ack = frame.input
        const through = ack ? ack.at + (frame.time - ack.tick / RATE) * 1000 : this.snapshotAt
        const at = Math.max(start, Math.min(through, this.snapshotAt))
        this.steps = this.steps.filter((s) => s.to > start)
        this.anchor = me
        for (const s of this.steps) {
          if (s.to > at) this.anchor = advance(this.anchor, s, s.to - Math.max(s.from, at))
        }
      } else this.anchor = advance(this.anchor, dir, speed * dt)
      // 起步、直角转弯和反向的第一帧完全服从输入，等下一包再校准。
      if (dir.x * this.lastDir.x + dir.y * this.lastDir.y <= 0) this.anchor = p
      const next = reconcile(this.local, p, this.anchor, speed, dt)
      // 若上行丢失但快照不断到达，最多领先服务器两个预测窗口，仍允许向服务器位置靠近。
      const distance = Math.hypot(next.x - me.x, next.y - me.y)
      if (
        distance <= 2 * speed * predictionLimit ||
        distance < Math.hypot(this.local.x - me.x, this.local.y - me.y)
      )
        this.local = next
    }
    this.lastDir = dir
    this.id = me?.id
    this.renderedAt = now
  }
}
