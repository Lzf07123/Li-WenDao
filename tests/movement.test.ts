import { describe, expect, it } from 'vitest'
import { Movement } from '../apps/web/src/movement'
import { EDGE, MID, RATE, SIZE, pace } from '../packages/game-config'
import { demo } from './fixture'

const right = { x: 1, y: 0 }
const stop = { x: 0, y: 0 }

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
      const dx = (frame.players[1].x - teammate) * motion.blend
      teammate += dx
      expect(dx).toBeGreaterThanOrEqual(0)
      expect(teammate).toBeLessThanOrEqual(frame.players[1].x)
      if (i > fps / 2) expect(Math.abs(dx - step)).toBeLessThan(step * 0.01)
    }
  })

  it('停步后平滑消除与服务器的位置差，过期的移动输入不会继续生效', () => {
    const game = demo()
    const frame = game.frame(game.heroes[0])
    const p = frame.players[0]
    const motion = new Movement()
    motion.update(0, frame, p, right)
    motion.update(50, frame, p, right)
    let x = motion.local!.x
    expect(x).toBeGreaterThan(p.x)
    for (let i = 1; i <= 10; i++) {
      const time = (i * 2) / RATE
      motion.update(time * 1000, { ...frame, time }, p, stop)
      expect(motion.local!.x).toBeLessThan(x)
      expect(motion.local!.x).toBeGreaterThan(p.x)
      x = motion.local!.x
    }
    expect(x - p.x).toBeLessThan(0.05)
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
    expect(motion.local?.x).toBeCloseTo(MID + (pace(0) * 4) / RATE)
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
