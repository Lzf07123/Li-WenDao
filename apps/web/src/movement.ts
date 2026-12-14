import { EDGE, RATE, SIZE, pace } from '../../../packages/game-config'
import type { Body, Frame, Pt } from '../../../packages/protocol'

const interval = (2 * 1000) / RATE // 每两次逻辑更新发送一次快照，单位为毫秒
const clamp = (x: number) => Math.max(EDGE, Math.min(SIZE - EDGE, x))
const advance = (p: Pt, dir: Pt, distance: number) => ({
  x: clamp(p.x + dir.x * distance),
  y: clamp(p.y + dir.y * distance)
})

export class Movement {
  local?: Pt
  blend = 1
  private anchor?: Pt
  private id?: string
  private serverTime?: number
  private receivedAt = 0
  private renderedAt = 0
  private age = 0

  update(now: number, frame: Frame, me: Body | undefined, dir: Pt) {
    const elapsed = Math.max(0, now - this.renderedAt)
    const fresh = frame.time !== this.serverTime
    const gap = (frame.time - (this.serverTime ?? 0)) * 1000
    const stale = Math.max(gap, now - this.receivedAt) > 4 * interval
    const reset = fresh && (this.serverTime === undefined || gap < 0 || stale)

    // 按服务器时间推进，吸收快照到达前后相差一两帧的抖动。
    this.age += elapsed
    if (fresh) this.age = reset ? 0 : Math.max(0, Math.min(interval / 2, this.age - gap))
    // 队友和怪物匀速走到目标，多留四分之一周期吸收迟到的快照，超时则停下。
    const remaining = 1.25 * interval - this.age
    this.blend = reset || remaining <= 0 ? 1 : elapsed / (elapsed + remaining)

    if (!me || !me.hp || !me.online || reset || this.id !== me.id || !this.local || !this.anchor) {
      this.local = me && { x: me.x, y: me.y }
      this.anchor = this.local
    } else {
      // 本机按输入逐帧推进。快照之间校准点随角色一起移动，避免反复减速追赶静止目标。
      const dt = Math.max(0, Math.min(now, this.receivedAt + 2 * interval) - this.renderedAt)
      const speed = pace(me.skills.speed) / 1000
      const p = advance(this.local, dir, speed * dt)
      this.anchor = fresh ? advance(me, dir, speed * this.age) : advance(this.anchor, dir, speed * dt)
      const k = 1 - Math.exp(-elapsed / 100)
      this.local = { x: p.x + (this.anchor.x - p.x) * k, y: p.y + (this.anchor.y - p.y) * k }
    }
    this.id = me?.id
    this.renderedAt = now
    if (fresh) {
      this.serverTime = frame.time
      this.receivedAt = now
    }
  }
}
