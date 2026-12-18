import { describe, expect, it } from 'vitest'
import { InputStream } from '../apps/web/src/commands'
import { direction, dragStick, stickOrigin, stickRadius } from '../apps/web/src/controls'
import { Movement } from '../apps/web/src/movement'
import { EDGE, MID, RATE, SIZE, pace } from '../packages/game-config'
import type { Input } from '../packages/protocol'
import { demo } from './fixture'

const right = { x: 1, y: 0 }
const stop = { x: 0, y: 0 }

describe('移动输入', () => {
  it('反向键后按优先，松开恢复之前的按键，另一根轴保持独立', () => {
    const keys = new Set(['KeyD', 'ArrowLeft'])
    expect(direction(keys, stop)).toEqual({ x: -1, y: 0 })
    keys.add('KeyW')
    keys.add('ArrowDown')
    const diagonal = direction(keys, stop)
    expect(diagonal.x).toBeCloseTo(-Math.SQRT1_2)
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2)
    keys.delete('ArrowLeft')
    keys.delete('ArrowDown')
    expect(direction(keys, stop).x).toBeCloseTo(Math.SQRT1_2)
    expect(direction(keys, stop).y).toBeCloseTo(-Math.SQRT1_2)
    keys.clear()
    expect(direction(keys, stop)).toEqual(stop)
  })

  it('落指轻颤保持静止，斜推越过中心区渐进起步，回到中心停住', () => {
    const base = { x: 80, y: 560 }
    expect(dragStick(base, 82, 558)).toEqual(stop)
    expect(dragStick(base, 83, 560)).toEqual(stop)
    const light = dragStick(base, 83, 556)
    expect(light.x).toBeGreaterThan(0)
    expect(light.x).toBeLessThan(3 / stickRadius)
    expect(light.y / light.x).toBeCloseTo(-4 / 3)
    const full = dragStick(base, 160, 500)
    expect(Math.hypot(full.x, full.y)).toBeCloseTo(1)
    expect(dragStick(base, base.x - 2, base.y)).toEqual(stop)
  })

  it.each([21, 251])('按在固定摇杆内从圆心起算，左右布局一致（左边距 %i）', (x) => {
    const bounds = { x, y: 501, width: 118, height: 118 }
    const base = stickOrigin(x + 59, 560 - stickRadius / 2, bounds)
    expect(base).toEqual({ x: x + 59, y: 560 })
    expect(dragStick(base, x + 59, 560 - stickRadius / 2)).toEqual({ x: 0, y: -0.5 })
  })

  it('空白处落指不移动，长拖后回收仍按原点判断方向，越过原点才反向', () => {
    const base = stickOrigin(80, 560, { x: 250, y: 500, width: 118, height: 118 })
    expect(dragStick(base, 80, 560)).toEqual(stop)
    expect(dragStick(base, 205, 560)).toEqual(right)
    expect(dragStick(base, 155, 560)).toEqual(right)
    expect(dragStick(base, 98, 560)).toEqual({ x: 0.5, y: 0 })
    expect(dragStick(base, 80, 560)).toEqual(stop)
    expect(dragStick(base, 44, 560)).toEqual({ x: -1, y: 0 })
  })
})

describe('移动指令流', () => {
  it('起步、急转和松手立即发，同向微调只发最新值，确认后减少保活', () => {
    const stream = new InputStream(7)
    expect(stream.poll(stop, 0)).toEqual({})
    const first = stream.poll(right, 0, true)
    expect(first).toEqual({ packet: { ...right, stream: 7, seq: 1 }, reliable: true, delay: 50 })
    expect(stream.poll({ x: 1, y: 0.1 }, 10, true).packet).toBeUndefined()
    const next = stream.poll({ x: 0.8, y: 0.6 }, 34, true)
    expect(next.packet).toEqual({ x: 0.8, y: 0.6, stream: 7, seq: 2 })
    expect(next.reliable).toBe(false)
    const left = { x: -1, y: 0 }
    const turn = stream.poll(left, 35, true)
    expect(turn.reliable).toBe(true)
    expect(turn.packet?.seq).toBe(3)
    stream.acknowledge({ seq: 3, tick: 1 })
    stream.acknowledge({ seq: 1, tick: 0 })
    expect(stream.read(left).commands).toEqual([{ ...left, at: 35, seq: 3 }])
    expect(stream.poll(left, 85)).toEqual({ delay: 50 })
    expect(stream.poll(left, 135)).toEqual({ packet: turn.packet, reliable: false, delay: 100 })
    const release = stream.poll(stop, 135)
    expect(release).toEqual({ packet: { ...stop, stream: 7, seq: 4 }, reliable: true, delay: 50 })
    stream.acknowledge({ seq: 4, tick: 5 })
    expect(stream.poll(stop, 185)).toEqual({})
  })

  it('首个停步包丢失时补发，超过 400 毫秒停止重试，旧保活不能复活移动', () => {
    const g = demo()
    const p = g.heroes[0]
    const stream = new InputStream(p.stream)
    const start = stream.poll(right, 0).packet!
    g.input(p, start)
    g.step()
    const release = stream.poll(stop, 40)
    const retry = stream.poll(stop, 90)
    expect(retry.packet).toEqual(release.packet)
    expect(retry.reliable).toBe(false)
    g.input(p, retry.packet!)
    expect(g.input(p, start)).toBe(false)
    g.step()
    expect(g.frame(p).input).toEqual({ seq: 2, tick: 1 })
    expect(p.x).toBe(MID + pace(0) / RATE)
    expect(stream.poll(stop, 440)).toEqual({})
  })

  it('长时间无确认时限制历史长度，确认跳过中间指令只留下回放起点和新方向', () => {
    const stream = new InputStream(9)
    for (let i = 0; i < 80; i++) stream.poll(i % 2 ? stop : right, i * 20)
    expect(stream.read(stop).commands).toHaveLength(32)
    stream.acknowledge({ seq: 100, tick: 10 })
    stream.acknowledge({ seq: 2, tick: 10 })
    stream.acknowledge({ seq: 79, tick: 45 })
    expect(stream.read(stop).commands?.map((c) => c.seq)).toEqual([79, 80])
  })

  it('旧服务器未声明输入流时沿用时间标记和旧保活节奏', () => {
    const stream = new InputStream()
    const first = stream.poll(right, 42.1)
    expect(first.packet).toEqual({ ...right, at: 42 })
    expect(stream.read(right).commands).toBeUndefined()
    expect(stream.poll(right, 92.1).packet).toEqual(first.packet)
    expect(stream.poll(stop, 100).delay).toBeUndefined()
  })

  it('仅上行超时换流时保留镜头位置，持续按住的方向重新编号，恢复后不倒退', () => {
    const game = demo()
    const p = game.heroes[0]
    const motion = new Movement()
    let stream = new InputStream(p.stream)
    let move = stream.poll(right, 0).packet!
    let frame = game.frame(p)
    motion.update(0, frame, frame.players[0], stream.read(right))
    for (let tick = 1; tick <= 30; tick++) {
      const now = (tick * 1000) / RATE
      if (tick === 4 || tick === 20) game.input(p, move)
      if (tick === 16) game.resetInput(p, 8)
      game.step()
      if (tick % 2 === 0) {
        frame = game.frame(p)
        if (frame.stream !== stream.stream) {
          stream = new InputStream(frame.stream)
          move = stream.poll(right, now).packet!
          expect(move).toEqual({ ...right, seq: 1, stream: 8 })
        }
        stream.acknowledge(frame.input)
      }
      const x = motion.local!.x
      motion.update(now, frame, frame.players[0], stream.read(right))
      expect(motion.local!.x - x).toBeGreaterThanOrEqual((0.899 * pace(0)) / RATE)
    }
    expect(frame.input).toEqual({ seq: 1, tick: 19 })
  })

  it.each([30, 60, 144])('%i Hz 连续转向遇到合并输入与快照抖动，回放不重复计算已模拟时间', (fps) => {
    const game = demo()
    const p = game.heroes[0]
    const stream = new InputStream(p.stream)
    const motion = new Movement()
    const pending: { tick: number; packet: Input }[] = []
    const step = 1000 / RATE
    const stick = (n: number) => ({ x: Math.cos((n * step) / 500), y: Math.sin((n * step) / 500) })
    let frame = game.frame(p)
    let sample = 0
    const path = [{ x: p.x, y: p.y }]
    const shown = []
    const speeds: number[] = []
    function simulate() {
      while (pending[0]?.tick <= game.ticks) game.input(p, pending.shift()!.packet)
      game.step()
      // 扣除起步前的三步上行延迟，保留合并输入后服务器实际走出的路径。
      if (game.ticks > 3) path.push({ x: p.x, y: p.y })
    }
    for (let i = 0; i <= 4 * fps; i++) {
      const now = (1000 * i) / fps
      while (sample * fps <= i * RATE) {
        const packet = stream.poll(stick(sample), sample * step, true).packet!
        // 常规上行 100 ms。每七个输入中的第二个晚一步，与后续输入同时到达。
        pending.push({ tick: sample + 3 + (sample % 7 === 1 ? 1 : 0), packet })
        sample++
      }
      while (now + 1e-6 >= (game.ticks + 2) * step + (game.ticks % 4 ? 40 : 0)) {
        simulate()
        simulate()
        frame = game.frame(p)
        stream.acknowledge(frame.input)
      }
      const last = motion.local
      motion.update(now, frame, frame.players[0], stream.read(stick(sample - 1)))
      if (!last || i < fps / 2) continue
      const { x, y } = motion.local!
      shown.push({ x, y, tick: (i * RATE) / fps })
      speeds.push(Math.abs(Math.hypot(x - last.x, y - last.y) * fps - pace(0)))
    }
    while (game.ticks < 4 * RATE + 3) simulate()
    const errors = shown.map(({ x, y, tick }) => {
      const a = path[Math.floor(tick)]
      const b = path[Math.ceil(tick)]
      const t = tick % 1
      return Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y))
    })
    const p95 = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length * 0.95)]
    expect(p95(errors)).toBeLessThan(1.5)
    expect(p95(speeds)).toBeLessThan(3)
  })
})

describe('战场移动显示', () => {
  it.each([
    { lag: 15, scenario: '起步晚 500 毫秒生效时持续移动' },
    { lag: Infinity, scenario: '上行中断时限制预测距离' }
  ])('下行保持 15 Hz，$scenario', ({ lag }) => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    const packet = stream.poll(right, 0).packet!
    let frame = game.frame(hero)
    for (let i = 0; i <= 120; i++) {
      if (i && i % 2 === 0) {
        if (game.ticks === lag) game.input(hero, packet)
        game.step()
        if (game.ticks % 2 === 0) {
          frame = game.frame(hero)
          stream.acknowledge(frame.input)
        }
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stream.read(right))
      if (Number.isFinite(lag) || i <= 30) expect(motion.local!.x).toBeCloseTo(MID + (i * pace(0)) / 60)
      if (lag === Infinity) expect(motion.local!.x - hero.x).toBeLessThanOrEqual(pace(0) * 0.6 + 1e-6)
    }
  })

  it('快照提前到达时，已有飞弹连续移动，新飞弹不倒推到首次出现的位置之前', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const motion = new Movement()
    const shot = { id: 1, x: 500, y: 400, velocity: { x: 156, y: 0 } }
    frame.shots = [shot]
    motion.update(0, frame, frame.players[0], stop)
    const moved = { ...shot, x: shot.x + (shot.velocity.x * 6) / RATE }
    const fresh = { ...shot, id: 2 }
    const early = { ...frame, time: 6 / RATE, shots: [moved, fresh] }
    motion.update(16, early, early.players[0], stop)
    expect(motion.shot(moved).x - shot.x).toBeCloseTo(156 * 0.02)
    expect(motion.shot(fresh).x).toBe(fresh.x)
  })

  it('飞弹从首包起逐帧直飞，跨出角色边界也不贴墙，长时间断流后停止外推', () => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    const x = SIZE - EDGE - 20
    game.shots.push({ id: 90, x, y: 500, dir: { x: 156, y: 0 }, expire: 4 })
    let frame = game.frame(hero)
    for (let i = 0; i <= 60; i++) {
      if (i && i % 12 === 0) {
        for (let j = 0; j < 6; j++) game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stream.read(stop))
      const shown = motion.shot(frame.shots[0])
      expect(shown.x).toBeCloseTo(x + (156 * i) / 60)
      expect(shown.y).toBe(500)
    }
    const shot = frame.shots[0]
    const last = shot.x
    motion.update(1800, frame, frame.players[0], stream.read(stop))
    const frozen = motion.shot(shot)
    expect(frozen.x).toBeGreaterThan(last)
    expect(frozen.x - last).toBeLessThanOrEqual(156 * 0.6)
    motion.update(2100, frame, frame.players[0], stream.read(stop))
    expect(motion.shot(shot)).toEqual(frozen)
    expect(shot.x).toBe(last)
    const legacy = { id: 91, x: 42, y: 77 }
    expect(motion.shot(legacy)).toEqual(legacy)
  })

  it.each([30, 60, 144])('%i Hz 每 467 毫秒成批收包，直行、折返和松手不能重置镜头', (fps) => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    const left = { x: -1, y: 0 }
    friend.x = 420 // 给队友留足六秒的直线路程。
    const ally = { x: friend.x, y: friend.y }
    const wolf = { x: 400, y: 800 }
    let frame = game.frame(hero)
    const monster = { ...frame.enemies[0], kind: 1, ...wolf }
    frame.enemies = [monster]
    let packet: Input
    let x = hero.x
    game.input(friend, right)
    // 先站定一秒。输入从采样到出现在下行时间线上相差 13 步，每 14 步一起交付。
    for (let i = 0; i <= 6 * fps; i++) {
      const now = (i * 1000) / fps
      const dir = i < fps ? stop : i < 3 * fps ? right : i < 5 * fps ? left : stop
      const sent = stream.poll(dir, now)
      if (sent.packet) packet = sent.packet
      if ((game.ticks + 14) * fps <= i * RATE) {
        for (let j = 0; j < 14; j++) {
          if ([43, 103, 163].includes(game.ticks)) game.input(hero, packet!)
          game.step()
        }
        frame = game.frame(hero)
        frame.enemies = [{ ...monster, x: monster.x + game.ticks * 3 }]
        stream.acknowledge(frame.input)
      }
      motion.update(now, frame, frame.players[0], stream.read(dir))
      const dx = motion.local!.x - x
      const friendTarget = motion.teammate(frame.players[1], ally)
      const allyStep = (friendTarget.x - ally.x) * friendTarget.blend
      const enemyTarget = motion.enemy(frame.enemies[0], wolf)
      const wolfStep = (enemyTarget.x - wolf.x) * enemyTarget.blend
      if (dir.x) expect(Math.abs((dx * fps) / pace(0) - dir.x)).toBeLessThan(0.101)
      else expect(dx).toBeCloseTo(0)
      if (i > 3 * fps) {
        expect(allyStep * fps).toBeCloseTo(pace(0))
        expect(wolfStep * fps).toBeCloseTo(RATE * 3)
      }
      x = motion.local!.x
      ally.x += allyStep
      wolf.x += wolfStep
    }
    expect(Math.abs(x - hero.x)).toBeLessThanOrEqual(pace(0) / RATE + Math.SQRT1_2)
  })

  it.each([
    { fps: 30, stride: 6, lag: 6, delays: [0] },
    { fps: 60, stride: 6, lag: 6, delays: [0] },
    { fps: 144, stride: 10, lag: 10, delays: [0] },
    { fps: 60, stride: 2, lag: 8, delays: [0, 0, 110, 80, 20, 10, 0, 130, 60, 0, 0, 0] }
  ])('$fps Hz 高延迟下每 $stride 步收包，直行和远端移动不随收包停顿', ({ fps, stride, lag, delays }) => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    const packet = stream.poll(right, 0).packet!
    game.input(friend, right)
    let frame = game.frame(hero)
    let local = hero.x
    const ally = { x: friend.x, y: friend.y }
    // 让一只怪物以每步 3 像素匀速移动，排除受击、索敌和整数取整的干扰。
    const monster = { ...frame.enemies[0], kind: 1, x: 400, y: 800 }
    const shown = { x: monster.x, y: monster.y }
    frame.enemies = [monster]
    let next = 1
    for (let i = 0; i <= 4 * fps; i++) {
      const now = (1000 * i) / fps
      // 按首包为零点，lag 包含上下行。只渲染同一帧内收到的最后一包。
      while (now >= (next * stride * 1000) / RATE + delays[(next - 1) % delays.length]) {
        for (let j = 0; j < stride; j++) {
          if (game.ticks === lag) game.input(hero, packet)
          game.step()
        }
        frame = game.frame(hero)
        frame.enemies = [{ ...monster, x: monster.x + game.ticks * 3 }]
        stream.acknowledge(frame.input)
        next++
      }
      motion.update(now, frame, frame.players[0], stream.read(right))
      const target = motion.teammate(frame.players[1], ally)
      const dx = (target.x - ally.x) * target.blend
      const enemy = motion.enemy(frame.enemies[0], shown)
      const step = (enemy.x - shown.x) * enemy.blend
      if (i > fps) {
        expect((motion.local!.x - local) * fps).toBeCloseTo(pace(0))
        expect(step * fps).toBeCloseTo(RATE * 3)
        // 首包迟到后队友仍按 1.25 倍限速追赶，追平后恢复匀速。
        expect(dx * fps).toBeGreaterThanOrEqual(pace(0) - 1e-6)
        expect(dx * fps).toBeLessThanOrEqual(pace(0) * 1.25 + 1e-6)
        if (i > 1.5 * fps) expect(dx * fps).toBeCloseTo(pace(0))
      }
      local = motion.local!.x
      ally.x += dx
      shown.x += step
    }
  })

  it.each([55, 58])('长轮询在第 %i 步后反向，跨过折返点的快照不能让镜头停住', (turnTick) => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    const left = { x: -1, y: 0 }
    let packet = stream.poll(right, 0).packet!
    let frame = game.frame(hero)
    for (let i = 0; i <= 180; i++) {
      const now = (i * 1000) / 60
      if (i === 80) packet = stream.poll(left, now).packet!
      if (i && i % 20 === 0) {
        for (let j = 0; j < 10; j++) {
          // 第 55 步后反向时，第 50、60 步快照坐标相同，确认序号不同。
          if (game.ticks === 10 || game.ticks === turnTick) game.input(hero, packet)
          game.step()
        }
        frame = game.frame(hero)
        stream.acknowledge(frame.input)
      }
      const x = motion.local?.x ?? hero.x
      motion.update(now, frame, frame.players[0], stream.read(i < 80 ? right : left))
      if (i >= 80) {
        expect(x - motion.local!.x).toBeGreaterThanOrEqual((pace(0) * 0.899) / 60)
        expect(x - motion.local!.x).toBeLessThanOrEqual((pace(0) * 1.101) / 60)
      }
    }
  })

  it('首领突进不外推，断流后角色和怪物都不能无限移动', () => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const stream = new InputStream(hero.stream)
    game.input(hero, stream.poll(right, 0).packet!)
    const first = game.frame(hero)
    const boss = { ...first.enemies[0], kind: 4, x: 400 }
    const wolf = { ...first.enemies[1], kind: 1, x: 600 }
    first.enemies = [boss, wolf]
    motion.update(0, first, first.players[0], stream.read(right))
    for (let i = 0; i < 10; i++) game.step()
    const frame = game.frame(hero)
    frame.enemies = [
      { ...wolf, x: 630 },
      { ...boss, x: 780 }
    ]
    stream.acknowledge(frame.input)
    for (let i = 1; i <= 90; i++) {
      const f = i < 20 ? first : frame
      motion.update((i * 1000) / 60, f, f.players[0], stream.read(right))
    }
    const x = motion.local!.x
    const target = motion.enemy(frame.enemies[0], wolf)
    expect(x - hero.x).toBeLessThanOrEqual(pace(0) * 0.4 + 1e-6)
    expect(target.x).toBeGreaterThan(630)
    expect(target.x).toBeLessThan(660)
    motion.update(3000, frame, frame.players[0], stream.read(right))
    expect(motion.local!.x).toBe(x)
    expect(motion.enemy(frame.enemies[0], wolf).x).toBe(target.x)
    expect(motion.enemy(frame.enemies[1], boss).x).toBe(780)
  })

  it('触控回调略晚于动画帧时间戳时，起步和反向都不空等一帧', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, stop)
    motion.update(16, frame, p, { ...right, at: 18 })
    expect(motion.local!.x).toBeCloseTo(MID + pace(0) * 0.016)
    motion.update(32, frame, p, { x: -1, y: 0, at: 34 })
    expect(motion.local!.x).toBeCloseTo(MID)
  })

  it.each([stop, right])('长帧末尾才按下的方向只从按键时刻算起，原方向 $x', (before) => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, before)
    motion.update(16, frame, p, before)
    const x = motion.local!.x
    const left = { x: -1, y: 0, at: 111 }
    motion.update(116, frame, p, left)
    expect(motion.local!.x).toBeCloseTo(x - pace(0) * 0.005)
    motion.update(132, frame, p, left)
    expect(motion.local!.x).toBeCloseTo(x - pace(0) * 0.021)
  })

  it.each([30, 60, 144])('%i Hz 已确认的持续移动漏三包，间隔八步的快照不会触发重置', (fps) => {
    const game = demo()
    const hero = game.heroes[0]
    const dir = { ...right, at: 0 }
    const motion = new Movement()
    let frame = game.frame(hero)
    for (let i = 0; i <= fps; i++) {
      // 输入晚两步生效，第 4 步后直到第 12 步才收到新快照。
      while ((game.ticks + 1) * fps <= i * RATE) {
        if (game.ticks === 2) game.input(hero, dir)
        game.step()
        if (game.ticks % 2 === 0 && (game.ticks <= 4 || game.ticks >= 12)) frame = game.frame(hero)
      }
      motion.update((i * 1000) / fps, frame, frame.players[0], dir)
      expect(motion.local!.x).toBeCloseTo(MID + (i * pace(0)) / fps)
    }
  })

  it.each([30, 60, 144])('%i Hz 满幅摇杆绕圈不会持续降速或偏离服务器轨迹', (fps) => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    let frame = game.frame(hero)
    const stick = (tick: number) => {
      const ms = (tick * 1000) / RATE
      return { x: Math.cos(ms / 500), y: Math.sin(ms / 500), at: Math.round(ms) }
    }
    let travel = 0
    for (let i = 0; i <= fps * 4; i++) {
      // 每步开始时采样一次摇杆，渲染帧读到的是此刻最新的方向。
      while ((game.ticks + 1) * fps <= i * RATE) {
        game.input(hero, stick(game.ticks))
        game.step()
        if (game.ticks % 2 === 0) frame = game.frame(hero)
      }
      const last = motion.local
      motion.update((i * 1000) / fps, frame, frame.players[0], stick(game.ticks))
      const p = motion.local!
      if (last) travel += Math.hypot(p.x - last.x, p.y - last.y)
      if (i % fps === 0) expect(Math.hypot(p.x - hero.x, p.y - hero.y)).toBeLessThan(pace(0) / RATE)
    }
    expect(Math.abs(travel / 4 - pace(0))).toBeLessThan(pace(0) * 0.02)
  })

  it('队友短暂断流后分帧追上，不能在收包时跳过一大段路', () => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const shown = { x: friend.x, y: friend.y }
    const motion = new Movement()
    let frame = game.frame(hero)
    game.input(friend, right)
    for (let i = 0; i <= 90; i++) {
      while ((game.ticks + 2) * 2 <= i && (i <= 8 || i >= 25)) {
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stop)
      const target = motion.teammate(frame.players[1], shown)
      const dx = (target.x - shown.x) * target.blend
      expect(dx).toBeGreaterThanOrEqual(0)
      expect(dx).toBeLessThanOrEqual((pace(0) * 1.25) / 60 + 1e-6)
      shown.x += dx
      if (i > 65) expect(dx).toBeCloseTo(pace(0) / 60)
    }
  })

  it('队友轻推摇杆每包不足一像素时，连续三秒不能误判停步', () => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const shown = { x: friend.x, y: friend.y }
    let frame = game.frame(hero)
    game.input(friend, { stream: friend.stream, seq: 1, x: 0.03, y: 0 })
    for (let i = 0; i < 4 * 60; i++) {
      if (i && i % 4 === 0) {
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stop)
      const target = motion.teammate(frame.players[1], shown)
      const dx = (target.x - shown.x) * target.blend
      shown.x += dx
      if (i >= 60) {
        expect(target.resting).toBe(false)
        expect(dx).toBeCloseTo((pace(0) * 0.03) / 60)
      }
    }
  })

  it.each([30, 60, 144])('%i Hz 输入晚三个逻辑步生效，起步、反向、转弯和松手不回拉', (fps) => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const input = (ms: number) => {
      if (ms <= 0) return stop
      if (ms <= 1000) return { ...right, at: 0 }
      if (ms <= 2000) return { x: -1, y: 0, at: 1000 }
      if (ms <= 2500) return { x: 0, y: -1, at: 2000 }
      return { ...stop, at: 2500 }
    }
    let frame = game.frame(hero)
    let last = { x: hero.x, y: hero.y }
    for (let i = 0; i <= fps * 3; i++) {
      const now = (i * 1000) / fps
      // 服务器收到的方向滞后 100 ms，快照另有 0～40 ms 的传输抖动。
      while (now >= ((game.ticks + 2) * 1000) / RATE + (game.ticks % 4 ? 40 : 0)) {
        for (let j = 0; j < 2; j++) {
          game.input(hero, input(((game.ticks + 1) * 1000) / RATE - 100))
          game.step()
        }
        frame = game.frame(hero)
      }
      const dir = input(now)
      motion.update(now, frame, frame.players[0], dir)
      const p = motion.local!
      expect(p.x - last.x).toBeCloseTo((dir.x * pace(0)) / fps)
      expect(p.y - last.y).toBeCloseTo((dir.y * pace(0)) / fps)
      last = p
    }
    expect(last.x).toBeCloseTo(hero.x)
    expect(last.y).toBeCloseTo(hero.y)
  })

  it.each([30, 60, 144])('%i Hz 大偏差也不能把轻推的摇杆拉向反方向', (fps) => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    const dir = { x: -0.1, y: 0 }
    motion.update(0, frame, p, dir)
    let x = p.x
    const step = (pace(0) * -dir.x) / fps
    for (let i = 1; i <= fps / 2; i++) {
      const tick = 2 * Math.floor((i * RATE) / fps / 2)
      const late = { ...p, x: p.x + 30 - (tick * pace(0) * -dir.x) / RATE }
      motion.update((i * 1000) / fps, { ...frame, time: tick / RATE, players: [late] }, late, dir)
      expect(Math.abs(x - motion.local!.x - step)).toBeLessThan(step * 0.101)
      x = motion.local!.x
    }
  })

  it.each([30, 60, 120])('%i Hz 匀速移动时，快照晚一帧到达也不会周期性减速', (fps) => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const start = hero.x
    const motion = new Movement()
    let frame = game.frame(hero)
    let teammate = friend.x
    game.input(hero, right)
    game.input(friend, right)
    const period = (2 * fps) / RATE
    const step = pace(0) / fps
    for (let i = 0; i <= fps; i++) {
      const phase = i % (2 * period)
      if (i && (phase === 0 || phase === period + 1)) {
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / fps, frame, frame.players[0], right)
      expect(motion.local?.x).toBeCloseTo(start + i * step)
      const target = motion.teammate(frame.players[1], { x: teammate, y: friend.y })
      const dx = (target.x - teammate) * target.blend
      teammate += dx
      expect(dx).toBeGreaterThanOrEqual(0)
      expect(teammate).toBeLessThanOrEqual(frame.players[1].x)
      if (i > fps / 2) expect(Math.abs(dx - step)).toBeLessThan(step * 0.01)
    }
  })

  it.each(
    [60, 120, 144].flatMap((fps) => [
      { fps, mode: '合并到达', delays: [0, 0, 89, 11, 0, 52] },
      { fps, mode: '连续抖动', delays: [0, 0, 35, 44, 55, 10, 0, 29, 0] }
    ])
  )('$fps Hz 快照$mode 时，连续直行的角色不减速也不追帧', ({ fps, delays }) => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const step = pace(0) / fps
    let frame = game.frame(hero)
    let local = hero.x
    let teammate = friend.x
    let next = 1
    game.input(hero, right)
    game.input(friend, right)
    for (let i = 0; i <= fps * 2; i++) {
      const now = (i * 1000) / fps
      while (now >= (next * 2000) / RATE + delays[(next - 1) % delays.length]) {
        game.step()
        game.step()
        frame = game.frame(hero)
        next++
      }
      motion.update(now, frame, frame.players[0], right)
      if (i) expect(motion.local!.x - local).toBeCloseTo(step)
      local = motion.local!.x
      const target = motion.teammate(frame.players[1], { x: teammate, y: friend.y })
      const dx = (target.x - teammate) * target.blend
      teammate += dx
      if (i > fps / 2) expect(dx).toBeCloseTo(step)
    }
  })

  it('网络延迟持续增加后重新留出插值时间，队友停步时不会先越过目标再回拉', () => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    let frame = game.frame(hero)
    let x = friend.x
    motion.update(0, frame, frame.players[0], stop)
    for (let i = 1; i <= 60; i++) {
      // 从第二包开始额外延迟 7 个渲染帧，之后保持原来的发送间隔。
      if (i > 7 && (i - 7) % 4 === 0) {
        game.input(friend, i <= 31 ? right : stop)
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stop)
      const target = motion.teammate(frame.players[1], { x, y: friend.y })
      const dx = (target.x - x) * target.blend
      expect(dx).toBeGreaterThanOrEqual(0)
      x += dx
    }
    expect(x).toBeCloseTo(friend.x)
  })

  it('队友的停步快照迟到时，外推过量也只分帧校正，不播放反向走路', () => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    let frame = game.frame(hero)
    const shown = { x: friend.x, y: friend.y }
    for (let i = 0; i <= 90; i++) {
      // 第 28 帧停下，接下来两包在第 38 帧合并到达。
      while ((game.ticks + 2) * 2 <= i && (i < 32 || i >= 38)) {
        game.input(friend, i <= 28 ? right : stop)
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], stop)
      const target = motion.teammate(frame.players[1], shown)
      const dx = (target.x - shown.x) * target.blend
      if (i >= 38) {
        expect(target.resting).toBe(true)
        expect(dx).toBeLessThanOrEqual(0)
        expect(Math.abs(dx)).toBeLessThanOrEqual(0.5 * (pace(0) / 60) + 1e-6)
      }
      shown.x += dx
      if (i === 37) expect(shown.x).toBeGreaterThan(friend.x)
    }
    expect(shown.x).toBeCloseTo(friend.x)
  })

  it.each([0, -1])('延迟快照跨过停步或转向时，按当时的输入补算位移（方向 %i）', (x) => {
    const game = demo()
    const hero = game.heroes[0]
    const frame = game.frame(hero)
    const motion = new Movement()
    motion.update(0, frame, frame.players[0], right)
    motion.update(100, frame, frame.players[0], right)
    game.input(hero, right)
    game.step()
    game.step()
    const late = game.frame(hero)
    motion.update(120, late, late.players[0], { x, y: 0 })
    expect(motion.local!.x).toBeCloseTo(MID + pace(0) * (0.1 + x * 0.02))
  })

  it('服务器晚一个逻辑步转向时，反向移动不中断，位置差逐渐消除', () => {
    const game = demo()
    const hero = game.heroes[0]
    const motion = new Movement()
    const left = { x: -1, y: 0 }
    const step = pace(0) / 60
    let frame = game.frame(hero)
    let last = hero.x
    for (let i = 0; i <= 60; i++) {
      if (i && i % 2 === 0) {
        game.input(hero, i <= 6 ? right : left)
        game.step()
        if (i % 4 === 0) frame = game.frame(hero)
      }
      motion.update((i * 1000) / 60, frame, frame.players[0], i <= 4 ? right : left)
      const x = motion.local!.x
      if (i > 4) expect(Math.abs(last - x - step)).toBeLessThan(step * 0.101)
      last = x
    }
    expect(Math.abs(last - hero.x)).toBeLessThan(1)
  })

  it('断流时队友外推有上限，倒地、离线和恢复连接后丢弃旧速度', () => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const first = game.frame(hero)
    motion.update(0, first, first.players[0], stop)
    game.input(friend, right)
    game.step()
    game.step()
    const second = game.frame(hero)
    const p = second.players[1]
    motion.update(2000 / RATE, second, second.players[0], stop)
    motion.update(500, second, second.players[0], stop)
    expect(motion.teammate(p).x).toBeCloseTo(p.x + (pace(0) * 2.5) / RATE)
    expect(motion.teammate({ ...p, hp: 0 }).x).toBe(p.x)
    expect(motion.teammate({ ...p, online: false }).x).toBe(p.x)
    const resumed = { ...second, time: 0.5 }
    motion.update(510, resumed, resumed.players[0], stop)
    motion.update(610, resumed, resumed.players[0], stop)
    expect(motion.teammate(p).x).toBe(p.x)
  })

  it('低速摇杆移动不受快照坐标取整影响', () => {
    const game = demo()
    const hero = game.heroes[0]
    hero.skills.speed = 3
    const motion = new Movement()
    const dir = { x: 0.12, y: -0.07 }
    game.input(hero, dir)
    let frame = game.frame(hero)
    for (let i = 0; i <= 120; i++) {
      if (i && i % 8 === 0) {
        game.step()
        game.step()
        frame = game.frame(hero)
      }
      motion.update((i * 1000) / 120, frame, frame.players[0], dir)
      expect(motion.local!.x).toBeCloseTo(MID + (pace(3) * dir.x * i) / 120)
      expect(motion.local!.y).toBeCloseTo(MID + (pace(3) * dir.y * i) / 120)
    }
  })

  it.each([30, 60, 120])('%i Hz 松手当帧停住，迟到的移动快照和一步内的误差不会拖动镜头', (fps) => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const motion = new Movement()
    const player = frame.players[0]
    motion.update(0, frame, player, right)
    motion.update(100, frame, player, right)
    const stopped = { ...motion.local! }
    for (let i = 1; i <= fps; i++) {
      const now = 100 + (i * 1000) / fps
      const tick = 2 * Math.floor(((now - 50) * RATE) / 2000)
      const p = { ...player, x: MID + Math.min(4, tick) * (pace(0) / RATE) }
      motion.update(now, { ...frame, time: tick / RATE, players: [p] }, p, stop)
      expect(motion.local).toEqual(stopped)
    }
  })

  it('直角转弯不沿旧方向滑动，反向第一帧按新方向全速移动', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const motion = new Movement()
    const p = frame.players[0]
    motion.update(0, frame, p, right)
    motion.update(50, frame, p, right)
    const corner = motion.local!.x
    const late = { ...p, x: MID + 12 }
    const moving = { ...frame, time: 2 / RATE, players: [late] }
    for (const t of [70, 90, 110]) {
      motion.update(t, moving, late, { x: 0, y: -1 })
      expect(motion.local!.x).toBe(corner)
    }
    const y = motion.local!.y
    motion.update(130, moving, late, { x: 0, y: 1 })
    expect(motion.local!.y - y).toBeCloseTo(pace(0) * 0.02)
  })

  it('停下时忽略单个过时位置，确认较大偏差后分帧回到服务器位置', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(100, frame, p, right)
    const x = motion.local!.x
    motion.update(120, { ...frame, time: 2 / RATE }, p, stop)
    expect(motion.local!.x).toBe(x)
    for (let i = 1; i <= 60; i++) {
      const before = motion.local!.x
      const tick = 2 + 2 * Math.floor(i / 4)
      motion.update(120 + (i * 1000) / 60, { ...frame, time: tick / RATE }, p, stop)
      expect(before - motion.local!.x).toBeGreaterThanOrEqual(0)
      expect(before - motion.local!.x).toBeLessThanOrEqual(pace(0) / 60)
      if (i < 4) expect(motion.local!.x).toBe(x)
    }
    expect(motion.local!.x).toBeCloseTo(p.x)
  })

  it('根据摇杆幅度、移速和实际帧间隔立即转向与停步，不修改快照', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    p.skills.speed = 3
    const motion = new Movement()
    motion.update(0, frame, p, stop)
    motion.update(10, frame, p, { x: 0.5, y: 0 })
    motion.update(35, frame, p, { x: 0, y: -1 })
    motion.update(60, frame, p, stop)
    expect(motion.local?.x).toBeCloseTo(MID + pace(3) * 0.005)
    expect(motion.local?.y).toBeCloseTo(MID - pace(3) * 0.025)
    expect([p.x, p.y]).toEqual([MID, MID])
  })

  it('短时丢帧限制预测距离，长时间断流后直接跟随新快照', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(100, frame, p, right)
    expect(motion.local?.x).toBeCloseTo(MID + 18)
    motion.update(500, frame, p, right)
    expect(motion.local?.x).toBeCloseTo(MID + (pace(0) * 5) / RATE)
    motion.update(520, { ...frame, time: 0.5 }, p, right)
    expect(motion.local?.x).toBe(MID)
  })

  it('断流后先到的是积压的旧位置，不能把仍在前进的角色拉回去', () => {
    const game = demo()
    const hero = game.heroes[0]
    const frame = game.frame(hero)
    const motion = new Movement()
    motion.update(0, frame, frame.players[0], right)
    motion.update(280, frame, frame.players[0], right)
    const x = motion.local!.x
    game.input(hero, right)
    game.step()
    game.step()
    const late = game.frame(hero)
    motion.update(300, late, late.players[0], right)
    expect(motion.local!.x).toBeGreaterThanOrEqual(x)
    expect(motion.local!.x - x).toBeLessThanOrEqual(pace(0) * 0.022)
  })

  it('只有上行中断时也限制预测距离，恢复后可以转身靠近服务器位置', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    for (let i = 0; i <= 60; i++) {
      const snapshot = { ...frame, time: (2 * Math.floor(i / 4)) / RATE }
      motion.update((i * 1000) / 60, snapshot, p, { ...right, at: 0 })
    }
    const x = motion.local!.x
    expect(x).toBeGreaterThan(p.x)
    expect(x - p.x).toBeLessThanOrEqual((10 * pace(0)) / RATE)
    motion.update(1020, { ...frame, time: 1 }, p, { x: -1, y: 0, at: 1000 })
    expect(motion.local!.x).toBeCloseTo(x - pace(0) * 0.02)
  })

  it('已贴住地图边界时，迟到的快照不会把仍按住方向键的角色拽离边界', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = { ...frame.players[0], x: SIZE - EDGE - 12 }
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(100, frame, p, right)
    expect(motion.local!.x).toBe(SIZE - EDGE)
    motion.update(120, { ...frame, time: 2 / RATE }, p, right)
    expect(motion.local!.x).toBe(SIZE - EDGE)
  })

  it('遵守地图边界，倒地或离线时停止预测', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = { ...frame.players[0], x: SIZE - EDGE - 1 }
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(20, frame, p, right)
    expect(motion.local?.x).toBe(SIZE - EDGE)
    motion.update(40, frame, { ...p, hp: 0 }, right)
    expect(motion.local?.x).toBe(p.x)
    motion.update(60, frame, { ...p, online: false }, right)
    expect(motion.local?.x).toBe(p.x)
  })
})
