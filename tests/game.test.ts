import { describe, expect, it } from 'vitest'
import { demo, members, random } from './fixture'
import {
  DURATION,
  EDGE,
  evolved,
  evolutions,
  keys,
  active,
  RATE,
  sects,
  relics,
  type Sect,
  type Relic
} from '../packages/game-config'
import { Battle, offer } from '../packages/game-core'

function playToEnd(g: Battle) {
  for (let i = 0; i < DURATION * RATE && !g.result; i++) {
    const boss = g.enemies.find((e) => e.kind === 4)
    const downed = g.heroes.find((p) => !p.hp)
    for (const p of g.heroes) {
      if (!p.hp) continue
      if (p.options.length) g.select(p, p.options[0], p.ticket)
      const a = g.time * 0.49 + (p.slot * Math.PI) / 2
      const target = downed ?? (boss && Math.hypot(p.x - boss.x, p.y - boss.y) > 170 ? boss : null)
      g.input(p, target ? { x: target.x - p.x, y: target.y - p.y } : { x: Math.cos(a), y: Math.sin(a) })
    }
    g.step()
  }
}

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
    p.skills.yin = p.skills.fire = p.skills.bloom = 0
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
  it.each(Object.keys(sects) as Sect[])('clears a seeded solo run as %s with normal inputs', (sect) => {
    const g = new Battle('solo', [{ ...members(1)[0], sect }], random()),
      p = g.heroes[0]
    expect(keys.filter((k) => p.skills[k])).toEqual([sects[sect].start])
    expect(p.skills[sects[sect].start]).toBe(1)
    playToEnd(g)
    expect(g.result?.won).toBe(true)
    expect(g.result?.team[0].sect).toBe(sect)
    if (sect === 'baihua') expect(g.result?.team[0].healing).toBeGreaterThan(0)
    expect(g.time).toBeGreaterThan(240)
  })
  it('keeps each loadout and the four-active limit through a full mixed party run', () => {
    const team = members(4)
    team[1].sect = 'longhu'
    team[1].relic = 'jade'
    team[2].sect = 'baihua'
    team[3].relic = 'compass'
    const g = new Battle('mixed', team, random())
    playToEnd(g)
    expect(g.result?.won).toBe(true)
    for (const [i, p] of g.result!.team.entries()) {
      expect(p.sect).toBe(team[i].sect)
      expect(p.relic).toBe(team[i].relic)
      expect(active.filter((k) => p.skills[k]).length).toBeLessThanOrEqual(4)
      if (p.relic) expect(p.skills[relics[p.relic].art]).toBeGreaterThan(0)
    }
  })
  it.each(Object.keys(relics) as Relic[])('uses %s for one offer without adding power or slots', (relic) => {
    const team = members(2)
    team[1].relic = relic
    const g = new Battle('party', team, () => 0)
    const [novice, veteran] = g.heroes
    expect(veteran).toMatchObject({
      hp: novice.hp,
      max: novice.max,
      skills: novice.skills,
      cool: novice.cool,
      xp: novice.xp,
      need: novice.need,
      pending: novice.pending,
      lv: novice.lv
    })
    const art = relics[relic].art
    veteran.pending = 2
    offer(veteran, () => 0)
    expect(veteran.options[0]).toBe(art)
    expect(new Set(veteran.options).size).toBe(3)
    expect(veteran.skills[art]).toBe(0)
    expect(g.frame(novice).options).toEqual([])
    const other = veteran.options[1]
    expect(g.select(veteran, other, veteran.ticket)).toBe(true)
    expect(veteran.skills[art]).toBe(0)
    expect(veteran.options[0]).toBe('sword')
  })
  it('heals the lowest nearby health ratio, caps overheal and observes a three-second cooldown', () => {
    const team = members(4)
    team[0].sect = 'baihua'
    const g = new Battle('party', team, random())
    const [caster, friend, downed, absent] = g.heroes
    g.enemies = []
    caster.hp = 80
    friend.hp = 90
    friend.max = 200
    downed.hp = 0
    absent.hp = 1
    absent.online = false
    g.step()
    expect(friend.hp).toBe(96)
    expect(caster.healing).toBe(6)
    expect(g.shared().fx).toContainEqual(expect.objectContaining({ kind: 'heal', value: 6, x: friend.x }))
    expect(downed.hp).toBe(0)
    expect(absent.hp).toBe(1)
    friend.x += 300
    caster.hp = caster.max - 1
    downed.x += 400
    for (let i = 1; i < 3 * RATE; i++) g.step()
    expect(caster.healing).toBe(6)
    g.step()
    expect(caster.hp).toBe(caster.max)
    expect(caster.healing).toBe(7)
    expect(friend.hp).toBe(96)
    expect(caster.saves).toBe(0)
  })
})
