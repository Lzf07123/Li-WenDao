import { describe, expect, it } from 'vitest'
import { demo, random } from './fixture'
import { DURATION, EDGE, evolved, evolutions, keys, active, RATE } from '../packages/game-config'
import { offer } from '../packages/game-core'
describe('authoritative simulation', () => {
  it('normalizes diagonal movement, rejects invalid numbers and enforces map edges', () => {
    const g = demo(),
      p = g.heroes[0],
      x = p.x
    g.input(p, { x: 400, y: 400 })
    g.step()
    expect(p.x - x).toBeCloseTo(6 / Math.SQRT2)
    g.input(p, { x: NaN, y: Infinity })
    expect(Number.isFinite(p.dir.x)).toBe(true)
    p.x = EDGE
    g.input(p, { x: -1, y: 0 })
    g.step()
    expect(p.x).toBe(EDGE)
  })
  it('shares kills as separate drops, picks up independently, continues during offers', () => {
    const g = demo(2),
      [a, b] = g.heroes
    g.enemies = []
    const e = g.spawn(0, 0)
    e.x = a.x
    e.y = a.y
    b.x += 400
    g.step()
    expect(a.kills).toBe(1)
    expect(a.loot.length).toBe(1)
    expect(b.loot.length).toBe(1)
    a.loot[0].xp = 4
    g.step()
    expect(a.options).toHaveLength(3)
    expect(new Set(a.options).size).toBe(3)
    expect(b.lv).toBe(1)
    expect(g.frame(a).drops).toHaveLength(0)
    expect(g.frame(b).drops).toHaveLength(1)
    expect(g.frame(b).options).toEqual([])
    const t = g.time,
      k = a.options[0],
      ticket = a.ticket
    for (let i = 0; i < RATE; i++) g.step()
    expect(g.time - t).toBeCloseTo(1)
    expect(g.select(a, k, ticket + 1)).toBe(false)
    expect(g.select(a, k, ticket)).toBe(true)
    expect(g.select(a, k, ticket)).toBe(false)
  })
  it.each(evolved)('guarantees evolution for %s and consumes a single offer', (k) => {
    const g = demo(),
      p = g.heroes[0]
    p.skills[k] = 5
    p.skills[evolutions[k][1]] = 3
    p.pending = 2
    offer(p, random())
    expect(p.options).toContain(k)
    expect(g.select(p, k, p.ticket)).toBe(true)
    expect(p.skills[k]).toBe(6)
    expect(p.options).not.toContain(k)
    expect(p.pending).toBe(1)
  })
  it('caps active skills and handles the exhausted pool', () => {
    const g = demo(),
      p = g.heroes[0]
    for (const k of keys) p.skills[k] = 5
    p.skills.yin = p.skills.fire = 0
    p.skills.sword = p.skills.thunder = 6
    p.pending = 1
    offer(p, random())
    expect(p.pending).toBe(0)
    p.skills.life = 4
    p.pending = 1
    offer(p, random())
    expect(p.options).toEqual(['life'])
    expect(active.filter((k) => p.skills[k])).toHaveLength(4)
  })
  it('requires uninterrupted proximity for a three second rescue', () => {
    const g = demo(2),
      [a, b] = g.heroes
    a.hp = 0
    b.x = a.x
    for (let i = 0; i < 70; i++) g.step()
    b.x += 200
    g.step()
    expect(a.rescue).toBe(0)
    b.x = a.x
    b.y = a.y
    for (let i = 0; i < 90; i++) g.step()
    expect(a.hp).toBe(48)
    expect(a.inv).toBe(2)
    expect(b.saves).toBe(1)
  })
  it('resolves the boss, victory, total defeat, and timeout only once', () => {
    const g = demo()
    g.ticks = 240 * RATE - 1
    g.step()
    const b = g.enemies.find((e) => e.kind === 4)!
    expect(b).toBeDefined()
    b.hp = 0
    g.step()
    expect(g.result?.won).toBe(true)
    const before = g.time
    g.step()
    expect(g.time).toBe(before)
    const lost = demo(2)
    lost.heroes.forEach((h) => (h.hp = 0))
    lost.step()
    expect(lost.result?.reason).toBe('全队倒下')
    const expired = demo()
    expired.ticks = DURATION * RATE - 1
    expired.step()
    expect(expired.result?.won).toBe(false)
    expect(expired.result?.seconds).toBe(DURATION)
  })
  it('plays a full deterministic solo run without test-only combat bonuses', () => {
    const g = demo(),
      p = g.heroes[0]
    for (let i = 0; i < DURATION * RATE && !g.result; i++) {
      if (p.options.length) g.select(p, p.options[0], p.ticket)
      const a = g.time * 0.49,
        b = g.enemies.find((e) => e.kind === 4)
      g.input(
        p,
        b && Math.hypot(p.x - b.x, p.y - b.y) > 170
          ? { x: b.x - p.x, y: b.y - p.y }
          : { x: Math.cos(a), y: Math.sin(a) }
      )
      g.step()
    }
    expect(g.result?.won).toBe(true)
    expect(g.time).toBeGreaterThan(240)
  })
})
