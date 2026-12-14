import { describe, expect, it } from 'vitest'
import { direction, dragStick, stickRadius } from '../apps/web/src/controls'
import { Movement } from '../apps/web/src/movement'
import { EDGE, MID, RATE, SIZE, pace } from '../packages/game-config'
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

  it('长拖后回拨只需越过摇杆半径，轻推保留幅度', () => {
    const start = { x: 80, y: 560 }
    const forward = dragStick(start, 205, 560)
    expect(forward.joy).toEqual(right)
    expect(forward.base.x).toBe(205 - stickRadius)
    expect(dragStick(forward.base, 155, 560).joy.x).toBeLessThan(0)
    const half = dragStick(start, 80, 560 - stickRadius / 2)
    expect(half.base).toEqual(start)
    expect(direction(new Set(), half.joy)).toEqual({ x: 0, y: -0.5 })
  })
})

describe('战场移动显示', () => {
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
      const dx = (motion.teammate(frame.players[1]).x - teammate) * motion.blend
      teammate += dx
      expect(dx).toBeGreaterThanOrEqual(0)
      expect(teammate).toBeLessThanOrEqual(frame.players[1].x)
      if (i > fps / 2) expect(Math.abs(dx - step)).toBeLessThan(step * 0.01)
    }
  })

  it.each([60, 144])('%i Hz 快照延迟或合并到达时，连续直行的角色不减速也不追帧', (fps) => {
    const game = demo(2)
    const [hero, friend] = game.heroes
    const motion = new Movement()
    const step = pace(0) / fps
    const delays = [0, 0, 89, 11, 0, 52]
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
      const dx = (motion.teammate(frame.players[1]).x - teammate) * motion.blend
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
      const dx = (motion.teammate(frame.players[1]).x - x) * motion.blend
      expect(dx).toBeGreaterThanOrEqual(0)
      x += dx
    }
    expect(x).toBeCloseTo(friend.x)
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

  it('停下时忽略单个过时位置，连续快照确认较大偏差后回到服务器位置', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(100, frame, p, right)
    const x = motion.local!.x
    motion.update(120, { ...frame, time: 2 / RATE }, p, stop)
    expect(motion.local!.x).toBe(x)
    motion.update(180, { ...frame, time: 4 / RATE }, p, stop)
    expect(motion.local!.x).toBe(p.x)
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
