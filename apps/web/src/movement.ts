import { EDGE, RATE, SIZE, mobs, pace } from '../../../packages/game-config'
import type { Body, Frame, Pt, Shot, Unit } from '../../../packages/protocol'
import type { LocalInput } from './commands'

const interval = (2 * 1000) / RATE // 每两次逻辑更新发送一次快照，单位为毫秒
const predictionLimit = 2.5 * interval // 漏一包后再容许一个逻辑步的抖动
const confirmedLimit = 4 * interval
const inputTimeout = 400
// 云端转发可能成批交付下行快照，此时上行输入仍在生效。
const deliveryLimit = 9 * interval
const renderDelay = 1.25 * interval
type Step = Pt & { from: number; to: number } // 这一段的速度，单位为像素/毫秒
const clamp = (x: number) => Math.max(EDGE, Math.min(SIZE - EDGE, x))
const advance = (p: Pt, vector: Pt, scale: number) => ({
  x: clamp(p.x + vector.x * scale),
  y: clamp(p.y + vector.y * scale)
})
const beyondRounding = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - 0.5)

function replay(
  me: Body,
  commands: NonNullable<LocalInput['commands']>,
  simulated: number,
  until: number,
  snapshotAt: number,
  speed: number
) {
  // 旧方向可能因上行抖动多走了一步。保留未确认的转向，只补算快照尚未覆盖的时间。
  const through = commands[0].at + simulated
  const start = Math.max(through, snapshotAt - deliveryLimit)
  let target: Pt = me
  for (let i = 0; i < commands.length; i++) {
    const from = Math.max(start, commands[i].at)
    const to = Math.min(until, commands[i + 1]?.at ?? until)
    if (to > from) target = advance(target, commands[i], speed * (to - from))
  }
  return target
}

function stopBlend(distance: number, speed: number, elapsed: number) {
  if (distance < 0.5) return 1
  return Math.min(1 - Math.exp(-elapsed / 80), (speed * elapsed * 0.5) / 1000 / distance)
}

function reconcile(from: Pt, p: Pt, target: Pt, tolerance: number, elapsed: number) {
  const dx = beyondRounding(target.x - p.x)
  const dy = beyondRounding(target.y - p.y)
  const error = Math.hypot(dx, dy)
  if (!error) return p
  // 用边界裁剪后实际走过的距离，贴墙时不能靠校正倒退。
  const vx = p.x - from.x
  const vy = p.y - from.y
  const distance = Math.hypot(vx, vy)
  if (!distance) return p
  // 直行时忽略小的横向偏差，沿弧线移动时同时修正两轴，避免横向误差转成持续减速。
  const along = (dx * vx + dy * vy) / (distance * distance)
  const lateral = Math.max(0, 1 - tolerance / error)
  const x = vx * along + (dx - vx * along) * lateral
  const y = vy * along + (dy - vy * along) * lateral
  const limit = distance * 0.1
  const k = Math.min(1 - Math.exp(-elapsed / 100), limit / (Math.hypot(x, y) || 1))
  return advance(p, { x, y }, k)
}

export class Movement {
  local?: Pt
  private blend = 1
  private anchor?: Pt
  private id?: string
  private stream?: number
  private serverTick?: number
  private snapshotAt = 0
  private receivedAt = 0
  private renderedAt = 0
  private elapsed = 0
  private renderAge = 0
  private horizon = predictionLimit
  private steps: Step[] = []
  private lastDir: Pt = { x: 0, y: 0 }
  private steeringUntil = 0
  private stopped?: Pt
  private settling = false
  private previous?: Frame
  private latest?: Frame
  private enemies = new Map<number, Unit>()
  private shotStart = new Map<number, number>()
  private span = 0

  private clearPrediction() {
    this.steps.length = 0
    this.stopped = undefined
    this.settling = false
    this.steeringUntil = 0
    this.anchor = this.local
  }

  private moving(p: Pt, prev: Pt, shown: Pt, speed: number) {
    const late = Math.min(this.renderAge, this.horizon) - renderDelay
    const target = late > 0 ? advance(p, { x: p.x - prev.x, y: p.y - prev.y }, late / this.span) : p
    // 丢包后分帧追上，避免一帧跳到新位置。
    const distance = Math.hypot(target.x - shown.x, target.y - shown.y)
    const limit = (speed * this.elapsed * 1.25) / 1000
    const blend = distance * this.blend > limit ? limit / distance : this.blend
    return { x: target.x, y: target.y, blend, resting: false }
  }

  shot(p: Shot): Pt {
    if (!p.velocity) return p
    // 快照成批追上时渲染时钟可能还在上一包之前，不能把新飞弹画到起点后方。
    const time = this.latest?.time ?? 0
    const first = this.shotStart.get(p.id) ?? time
    const offset = Math.min(this.renderAge, Math.max(inputTimeout, this.horizon)) / 1000
    const seconds = Math.max(first - time, offset)
    return { x: p.x + p.velocity.x * seconds, y: p.y + p.velocity.y * seconds }
  }

  enemy(p: Unit, shown: Pt) {
    const prev = this.enemies.get(p.id)
    const speed = mobs[p.kind].speed
    // 怪物坐标取整。首领突进和怪群挤开造成的额外位移不能当作行走速度继续外推。
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) <= (speed * this.span) / 1000 + Math.SQRT2)
      return this.moving(p, prev, shown, speed)
    return { x: p.x, y: p.y, blend: this.blend, resting: false }
  }

  teammate(p: Body, shown: Pt = p) {
    const prev = this.previous?.players.find((q) => q.id === p.id)
    let blend = this.blend
    let resting = false
    if (p.hp && p.online && prev?.hp && prev.online) {
      resting = p.x === prev.x && p.y === prev.y
      if (!resting) return this.moving(p, prev, shown, pace(p.skills.speed))
      // 停步包迟到时可能已经外推过头，校正不应导致角色转身。
      blend = stopBlend(Math.hypot(p.x - shown.x, p.y - shown.y), pace(p.skills.speed), this.elapsed)
    }
    return { x: p.x, y: p.y, blend, resting }
  }

  update(now: number, frame: Frame, me: Body | undefined, dir: LocalInput) {
    const elapsed = Math.max(0, now - this.renderedAt)
    this.elapsed = elapsed
    const tick = Math.round(frame.time * RATE)
    const changedStream = frame.stream !== this.stream
    const fresh = changedStream || tick !== this.serverTick
    const gapTicks = tick - (this.serverTick ?? tick)
    const gap = (gapTicks * 1000) / RATE
    const commands = dir.commands
    const maxGap = commands ? deliveryLimit : inputTimeout
    // 断流后可能先收到积压的旧包。只有服务器时间也跨过长间隔，才重置本机位置。
    const reset = this.serverTick === undefined || gapTicks < 0 || gap > maxGap
    const silence = now - this.receivedAt
    const rebuffer =
      reset || (fresh && (elapsed > confirmedLimit || gapTicks === 0 || silence > maxGap + interval))
    if (changedStream) {
      // 仅上行超时时下行快照仍连续。丢弃旧预测依据，保留已经显示的位置以免镜头倒跳。
      this.clearPrediction()
    }

    // 记录最近的收包间隔峰值，留一包余量。链路恢复后每秒收回约一个快照周期。
    if (fresh) {
      const age = now - this.snapshotAt
      this.horizon = rebuffer
        ? predictionLimit
        : Math.min(maxGap, Math.max(predictionLimit, age + interval, this.horizon - gap / 16))
      const previousDelay = this.receivedAt - this.snapshotAt
      const delay = rebuffer ? 0 : Math.max(0, age - gap)
      const sustained = Math.min(previousDelay, delay)
      const shift = sustained > renderDelay + 1e-6 ? sustained - interval / 4 : 0
      this.snapshotAt = now - delay + shift
      this.previous = rebuffer ? undefined : this.latest
      this.latest = frame
      this.enemies.clear()
      if (this.previous) for (const e of this.previous.enemies) this.enemies.set(e.id, e)
      const starts = this.shotStart
      this.shotStart = new Map()
      for (const s of frame.shots) {
        this.shotStart.set(s.id, rebuffer ? frame.time : (starts.get(s.id) ?? frame.time))
      }
      this.span = gap
      this.stream = frame.stream
      this.serverTick = tick
      this.receivedAt = now
    }
    // 按模拟时间连续播放。成批到达或延迟持续变化时逐帧调整，不能在收包那一帧倒放。
    this.renderAge = rebuffer ? 0 : this.renderAge + elapsed - gap
    const adjustment = now - this.snapshotAt - this.renderAge
    this.renderAge += Math.max(-elapsed / 4, Math.min(elapsed / 4, adjustment))
    const remaining = renderDelay - this.renderAge
    this.blend = rebuffer || remaining <= 0 ? 1 : elapsed / (elapsed + remaining)

    const ack = frame.input
    const matched = commands && ack?.seq !== undefined && commands[0]?.seq === ack.seq
    const confirmedInput = commands
      ? ack?.seq !== undefined && ack.seq === commands.at(-1)?.seq
      : dir.at !== undefined && ack?.at === dir.at
    const waiting =
      dir.at !== undefined && !confirmedInput && now - dir.at < (commands ? inputTimeout : predictionLimit)
    if (!me || !me.hp || !me.online || reset || this.id !== me.id || !this.local || !this.anchor) {
      this.local = me && { x: me.x, y: me.y }
      this.clearPrediction()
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
      const dot = dir.x * this.lastDir.x + dir.y * this.lastDir.y
      const cross = Math.abs(dir.x * this.lastDir.y - dir.y * this.lastDir.x)
      const turn = dot <= 0
      // 小于 45° 的连续转向保留一个快照周期的横向校正，急转时立即结束。
      if (cross >= dot) this.steeringUntil = 0
      else if (cross > 0) this.steeringUntil = now + interval
      const limit = commands?.length ? inputTimeout : confirmedInput ? confirmedLimit : predictionLimit
      const until = Math.min(now, this.receivedAt + Math.max(limit, this.horizon))
      // 同一刷新周期的触控回调可能略晚于帧时间戳。只在长帧起步或急转时裁掉按下前的时间。
      const from =
        turn && elapsed > 1000 / RATE + 1e-6 && dir.at !== undefined
          ? Math.max(this.renderedAt, dir.at)
          : this.renderedAt
      const dt = Math.min(predictionLimit, Math.max(0, until - from))
      const speed = pace(me.skills.speed) / 1000
      // 连续转弯按这一帧内新旧方向各自持续的时间积分，避免低刷新率下提前转过整帧。
      let vector: Pt = dir
      if (commands && dir.at !== undefined && cross > 0 && cross < dot && dt) {
        const before = Math.max(0, Math.min(1, (dir.at - until + dt) / dt))
        vector = {
          x: dir.x + (this.lastDir.x - dir.x) * before,
          y: dir.y + (this.lastDir.y - dir.y) * before
        }
      }
      const p = advance(this.local, vector, speed * dt)
      this.anchor = advance(this.anchor, vector, speed * dt)
      if (commands) {
        if (fresh && matched) {
          const simulated = ((tick - ack.tick) * 1000) / RATE
          this.anchor = replay(me, commands, simulated, until, this.snapshotAt, speed)
        }
      } else {
        // 兼容未提供输入流的旧服务器。只有这条路径需要记录渲染帧。
        if (dt) this.steps.push({ from: until - dt, to: until, x: dir.x * speed, y: dir.y * speed })
        const start = this.snapshotAt - predictionLimit
        if (fresh && (ack || !waiting || this.steps[0]?.from <= start)) {
          const through = ack?.at !== undefined ? ack.at + ((tick - ack.tick) * 1000) / RATE : this.snapshotAt
          const at = Math.max(start, Math.min(through, this.snapshotAt))
          this.steps = this.steps.filter((s) => s.to > start)
          this.anchor = me
          for (const s of this.steps) {
            if (s.to > at) this.anchor = advance(this.anchor, s, s.to - Math.max(s.from, at))
          }
        }
      }
      // 起步、直角转弯和反向的第一帧完全服从输入，等下一包再校准。
      if (turn) this.anchor = p
      const tolerance = now < this.steeringUntil ? 0 : speed * interval
      const next = reconcile(this.local, p, this.anchor, tolerance, dt)
      // 前后两包可能恰好落在折返点两侧的同一位置。新的移动确认也表示服务端在推进。
      const advancing =
        matched &&
        (commands[0].x !== 0 || commands[0].y !== 0) &&
        (this.previous?.input?.seq !== ack.seq ||
          this.previous.players.some((old) => old.id === me.id && (old.x !== me.x || old.y !== me.y)))
      // 确认可能晚于多次正常下行。收包稀疏时再计入快照年龄，转身靠近服务器位置不受限。
      const age = Math.min(inputTimeout, now - this.snapshotAt)
      const lead = speed * (commands ? Math.max(deliveryLimit, this.horizon + age) : 2 * predictionLimit)
      const offset = { x: next.x - me.x, y: next.y - me.y }
      const distance = Math.hypot(offset.x, offset.y)
      if (advancing || distance <= lead) this.local = next
      else {
        const current = Math.hypot(this.local.x - me.x, this.local.y - me.y)
        if (distance < current) this.local = next
        else if (current < lead) this.local = advance(me, offset, lead / distance)
      }
    }
    this.lastDir = dir
    this.id = me?.id
    this.renderedAt = now
  }
}
