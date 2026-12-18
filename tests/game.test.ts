import { describe, expect, it } from 'vitest'
import { demo, members, mixedParty, playToEnd, random } from './fixture'
import {
  DURATION,
  EDGE,
  GUARDIAN_SECONDS,
  evolved,
  evolutions,
  keys,
  active,
  markSeconds,
  MID,
  NODE_SECONDS,
  MIRE_SECONDS,
  MIRE_SPEED,
  mobs,
  RATE,
  REACTION_CAP,
  reactionKeys,
  realmNodes,
  seals,
  SEAL_SECONDS,
  VOTE_SECONDS,
  type Branch,
  sects,
  relics,
  type Sect,
  type Relic
} from '../packages/game-config'
import { Battle, offer } from '../packages/game-core'
import { realmStats } from '../packages/game-core/realm-stats'
import { realmPlans } from '../packages/game-core/realm'

describe('三层秘境', () => {
  const expedition = (n = 1, seed = 2026) => new Battle('journey', members(n), undefined, seed)
  function vote(g: Battle, slot: number, choice: Branch) {
    return g.vote(g.heroes[slot], { battle: g.id, round: g.realm!.round, choice })
  }
  function enter(g: Battle, choice: Branch) {
    for (const p of g.heroes) expect(vote(g, p.slot, choice)).toBe(true)
    g.step()
    expect(g.realm!.node).toBe(choice)
  }
  function expire(g: Battle) {
    g.ticks = g.realm!.deadline - 1
    g.step()
  }

  it('每层六类岔路各一次，同种子不受战斗随机数和投票用时影响', () => {
    const a = expedition()
    const b = new Battle('other', members(4), () => 0.8, 2026)
    const preview = realmPlans(2026)
    expect([...preview[0].forks[0]].sort()).toEqual(['merchant', 'trial'])
    const expected = Object.keys(realmNodes)
      .filter((k) => k !== 'guardian')
      .sort()
    expect(a.realm!.plan).not.toEqual(expedition(1, 1).realm!.plan)
    for (let floor = 1; floor <= 3; floor++) {
      expect(a.realm!.floor).toBe(floor)
      expect(a.realm!.plan.forks.flat().sort()).toEqual(expected)
      expect(a.realm!.plan).toEqual(b.realm!.plan)
      expect(a.realm!.plan).toEqual(preview[floor - 1])
      for (const g of [a, b]) {
        for (let step = 1; step <= 3; step++) {
          const r = g.realm!
          if (g === a) g.step()
          enter(g, r.choices.find((k) => k !== 'trial')!)
          expect(r.deadline).toBe(g.ticks + NODE_SECONDS * RATE)
          expire(g)
        }
        expect(g.realm!.node).toBe('guardian')
        g.step()
        const boss = g.enemies.find((e) => e.kind === 4)!
        expect(boss.max).toBeGreaterThan(0)
        boss.hp = 0
        g.step()
        if (floor !== 3) {
          expect(g.result).toBeUndefined()
          expect(g.realm!.node).toBeUndefined()
          expect(g.enemies).toHaveLength(0)
        }
      }
    }
    expect(a.result?.won).toBe(true)
    expect(a.result?.realm?.path).toHaveLength(12)
    expect(a.result?.realm).toEqual(b.result?.realm)
    const floors = a.result!.realm!.floors!
    expect(floors).toHaveLength(3)
    for (const floor of floors) {
      expect(floor.routes).toHaveLength(3)
      expect(floor).not.toHaveProperty('sealed')
      expect(floor.guardian).toEqual({ seconds: 2 / RATE, cleared: true })
    }
  })

  it('仅接受本局本轮候选，平票由当前房主裁定，多数票优先', () => {
    const g = expedition(4)
    const p = g.heroes[0]
    const request = { battle: g.id, round: 1, choice: 'trial' } as const
    expect(g.vote(p, { ...request, battle: 'old' })).toBe(false)
    expect(g.vote(p, { ...request, round: 2 })).toBe(false)
    expect(vote(g, 0, 'elite')).toBe(false)
    expect(g.vote(p, request)).toBe(true)
    expect(vote(g, 0, 'merchant')).toBe(false)
    vote(g, 1, 'trial')
    vote(g, 2, 'merchant')
    g.step()
    const snapshot = g.shared().realm!
    expect(snapshot.ballot?.votes).toEqual({ 0: 'trial', 1: 'trial', 2: 'merchant' })
    expect(g.input(p, { x: 1, y: 0 })).toBe(false)
    vote(g, 3, 'merchant')
    g.step('3')
    expect(g.realm!.node).toBe('merchant')
    expect(snapshot.ballot?.votes).not.toHaveProperty('3')
    expect(g.vote(p, request)).toBe(false)
    expect(g.realm!.stones).toBe(0)
    expect(g.heroes.every((h) => h.pending === 1)).toBe(true)
    expire(g)
    expect(g.vote(p, request)).toBe(false)
    expect(g.realm!.step).toBe(2)
    for (const i of [0, 1, 2]) vote(g, i, 'elite')
    vote(g, 3, 'rest')
    g.step('3')
    expect(g.realm!.node).toBe('elite')
    g.step()
    expect(g.enemies.some((e) => e.kind === 3)).toBe(true)
    expire(g)
    expect(g.realm!.stones).toBe(2)
  })

  it('掉线者不占票，未投票在第十五秒自动选路，战斗计时独立', () => {
    const g = expedition(2)
    vote(g, 1, 'trial')
    g.heroes[1].online = false
    vote(g, 0, 'merchant')
    g.step()
    expect(g.realm!.node).toBe('merchant')
    const idle = expedition()
    idle.ticks = VOTE_SECONDS * RATE - 2
    idle.step()
    expect(idle.realm!.node).toBeUndefined()
    idle.step()
    expect(idle.realm!.node).toBe(idle.realm!.choices[0])
    expect(idle.shared().realm?.remaining).toBe(NODE_SECONDS)
    expect(idle.shared().realm).not.toHaveProperty('floors')
    idle.heroes[0].hp = 0
    idle.step()
    const [stats] = realmStats([idle.result!])
    expect(stats.automatic).toBe(1)
    expect(stats.choices.every((c) => !c.offered && !c.chosen)).toBe(true)
  })

  it('多人必须分守，离阵中断，剩一名在线存活者时可单守任意阵眼', () => {
    const g = expedition(2)
    enter(g, 'trial')
    const [a, b] = g.heroes
    Object.assign(a, seals[0])
    Object.assign(b, seals[0])
    g.step()
    expect(g.shared().realm?.trial).toEqual({ required: 2, occupied: [true, false], held: 0 })
    Object.assign(b, seals[1])
    g.step()
    expect(g.shared().realm?.trial?.held).toBe(1 / RATE)
    a.x = MID
    g.step()
    expect(g.shared().realm?.trial?.held).toBe(0)
    a.online = false
    for (let i = 0; i < SEAL_SECONDS * RATE - 1; i++) g.step()
    expect(g.realm!.sealed).toBe(false)
    const before = b.pending
    g.step()
    expect(g.realm!.sealed).toBe(true)
    expect(b.pending).toBe(before + 1)
    a.online = true
    g.step()
    expect(b.pending).toBe(before + 1)
    expire(g)
    expect(g.result).toBeUndefined()
  })

  it('房主未投且平票时，左路计为默认选路', () => {
    const g = expedition(3)
    vote(g, 1, 'merchant')
    vote(g, 2, 'trial')
    expire(g)
    expect(g.realm!.node).toBe(g.realm!.choices[0])
    for (const p of g.heroes) p.hp = 0
    g.step()
    expect(g.result?.realm?.floors?.[0].routes[0].automatic).toBe(true)
  })

  it('阵眼点亮后团灭仍算完成试炼', () => {
    const solo = expedition()
    enter(solo, 'trial')
    Object.assign(solo.heroes[0], seals[0])
    for (let i = 0; i < SEAL_SECONDS * RATE; i++) solo.step()
    solo.heroes[0].hp = 0
    solo.step()
    expect(solo.result?.won).toBe(false)
    expect(solo.result?.realm?.floors?.[0]).toEqual({
      routes: [{ choice: 'trial', other: 'merchant', automatic: false }],
      sealed: true
    })
  })

  it('试炼未完成或守关超时分别失败，结算不会重复推进', () => {
    const g = expedition()
    enter(g, 'trial')
    expire(g)
    expect(g.result).toMatchObject({ won: false, reason: '未能同时点亮阵眼', realm: { path: ['trial'] } })
    expect(g.result?.realm?.floors?.[0].sealed).toBe(false)
    const other = expedition()
    for (const k of ['merchant', 'rest', 'normal'] as const) {
      enter(other, k)
      expire(other)
    }
    expire(other)
    expect(other.result).toMatchObject({ won: false, reason: '守关时限已至' })
    expect(other.result?.realm?.floors?.[0].guardian).toEqual({ seconds: GUARDIAN_SECONDS, cleared: false })
    const tick = other.ticks
    other.step()
    expect(other.ticks).toBe(tick)
  })

  it('秘境统计区分单人门派和队伍，过滤旧记录与快速局，守关均时排除失败', () => {
    const results = [true, false].map((cleared) => {
      const g = expedition()
      for (const k of ['merchant', 'rest', 'normal'] as const) {
        enter(g, k)
        expire(g)
      }
      if (cleared) {
        g.step()
        g.enemies.find((e) => e.kind === 4)!.hp = 0
        g.step()
        g.heroes[0].hp = 0
        g.step()
      } else expire(g)
      return g.result!
    })
    const party = expedition(2)
    enter(party, 'trial')
    expire(party)
    const longhu = new Battle('longhu', [{ ...members(1)[0], sect: 'longhu' }], undefined, 2026)
    enter(longhu, 'trial')
    expire(longhu)
    const [solo, team, thunder] = realmStats([
      ...results,
      party.result!,
      longhu.result!,
      { ...results[0], realm: undefined },
      { ...results[0], realm: { seed: 2026, path: ['trial'] } }
    ])
    expect(solo).toMatchObject({ key: 'shushan', runs: 2, trials: 0 })
    expect(solo.guardians[0]).toMatchObject({ attempts: 2, cleared: 1, average: 2 / RATE })
    expect(solo.guardians[1]).toMatchObject({ attempts: 0, cleared: 0, average: null })
    expect(solo.choices).toContainEqual({ node: 'trial', chosen: 0, offered: 2 })
    expect(team).toMatchObject({ key: 'party', runs: 1, trials: 1, sealed: 0 })
    expect(team.choices).toContainEqual({ node: 'trial', chosen: 1, offered: 1 })
    expect(thunder).toMatchObject({ key: 'longhu', runs: 1 })
  })

  it('休整能救起倒地队友，奇遇和商人只在进入时发放一次', () => {
    const g = expedition(2)
    enter(g, 'merchant')
    expire(g)
    const [a, b] = g.heroes
    a.hp = 0
    b.hp = 1
    enter(g, 'rest')
    expect(g.heroes.every((p) => p.hp === p.max)).toBe(true)
    expire(g)
    const pending = a.pending
    enter(g, 'encounter')
    g.step()
    expect(a.pending).toBe(pending + 1)
    expect(g.realm!.bonus).toMatch(/金钟|灵泉/)
  })

  it.each([1, 4])(
    '%i 人固定种子实战连续通过三层，保留功法与整局统计',
    (n) => {
      const team = n === 1 ? members(1) : mixedParty()
      const result = playToEnd(new Battle('full', team, undefined, 2026))
      expect(result.won).toBe(true)
      expect(result.seconds).toBeGreaterThanOrEqual(15 * 60)
      expect(result.seconds).toBeLessThanOrEqual(21 * 60)
      expect(result.realm?.path.filter((k) => k === 'guardian')).toHaveLength(3)
      expect(result.realm?.path.filter((k) => k === 'trial')).toHaveLength(3)
      const [s] = realmStats([result])
      expect(s).toMatchObject({ wins: 1, trials: 3, sealed: 3, automatic: 0 })
      for (const g of s.guardians) {
        expect(g.cleared).toBe(1)
        expect(g.average).toBeGreaterThan(0)
        expect(g.average).toBeLessThanOrEqual(GUARDIAN_SECONDS)
      }
      for (const p of result.team) {
        expect(p.lv).toBeGreaterThan(30)
        expect(active.filter((k) => p.skills[k])).toHaveLength(4)
      }
    },
    20000
  )
})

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
  it('仅在本人快照确认输入，重复保活沿用首次生效的逻辑步', () => {
    const g = demo(2)
    const [p, other] = g.heroes
    const dir = { x: 1, y: 0, at: 123 }
    g.input(p, dir)
    g.step()
    g.input(p, dir)
    g.step()
    const common = g.shared()
    expect(g.frame(p, common).input).toEqual({ at: 123, tick: 0 })
    expect(g.frame(other, common).input).toBeUndefined()
    expect(common.players[0]).not.toHaveProperty('input')
    g.input(p, { x: 0, y: 0, at: 250 })
    g.step()
    expect(g.frame(p).input).toEqual({ at: 250, tick: 2 })
    for (const at of [-1, 1.5, Infinity, undefined]) {
      g.input(p, { ...dir, at })
      expect(g.frame(p).input).toBeUndefined()
      expect(p.dir).toEqual({ x: 1, y: 0 })
    }
  })
  it('同一步只执行最新序号，消费后才确认，重复包不增加位移或重设起点', () => {
    const g = demo(2)
    const [p, other] = g.heroes
    const x = p.x
    const y = p.y
    g.resetInput(p, 7)
    const turn = { stream: 7, seq: 3, x: 0, y: -10 }
    expect(g.input(p, { stream: 7, seq: 1, x: 1, y: 0 })).toBe(true)
    expect(g.input(p, turn)).toBe(true)
    expect(g.input(p, { ...turn, seq: 2 })).toBe(false)
    expect(g.input(p, { ...turn, y: 1 })).toBe(false)
    expect(g.input(p, { x: 1, y: 0, at: 42 })).toBe(false)
    expect(g.frame(p).input).toBeUndefined()
    g.step()
    expect([p.x, p.y]).toEqual([x, y - 6])
    expect(g.input(p, turn)).toBe(true)
    g.step()
    const common = g.shared()
    expect(common).not.toHaveProperty('stream')
    expect(common.players[0]).not.toHaveProperty('nextMove')
    expect(g.frame(other, common).input).toBeUndefined()
    expect(g.frame(p, common).input).toEqual({ seq: 3, tick: 0 })
    expect(g.input(p, { ...turn, seq: 4, y: 0 })).toBe(true)
    expect(g.input(p, turn)).toBe(false)
    expect(g.frame(p).input?.seq).toBe(3)
    g.step()
    expect(g.frame(p).input).toEqual({ seq: 4, tick: 2 })
    expect([p.x, p.y]).toEqual([x, y - 12])
  })
  it('拒绝无效序号与旧流，换流清空尚未进入模拟的转向', () => {
    const g = demo()
    const p = g.heroes[0]
    const move = { stream: p.stream, seq: 1, x: 1, y: 0 }
    for (const seq of [-1, 0, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(g.input(p, { ...move, seq })).toBe(false)
    }
    expect(g.input(p, { ...move, x: NaN })).toBe(false)
    expect(g.input(p, move)).toBe(true)
    g.resetInput(p, 8)
    expect(g.input(p, { ...move, seq: 99 })).toBe(false)
    g.step()
    expect(p.x).toBe(MID)
    expect(g.frame(p).input).toBeUndefined()
    expect(g.input(p, { ...move, stream: 8 })).toBe(true)
    g.step()
    expect(p.x).toBe(MID + 6)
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
    const team = mixedParty()
    const g = new Battle('mixed', team, random())
    playToEnd(g)
    expect(g.result?.won).toBe(true)
    const links = g.result!.team.flatMap((p) => p.reactions)
    expect(new Set(links.map((r) => r.kind))).toEqual(new Set(reactionKeys))
    expect(links.some((r) => r.assist !== null)).toBe(true)
    for (const [i, p] of g.result!.team.entries()) {
      expect(p.sect).toBe(team[i].sect)
      expect(p.relic).toBe(team[i].relic)
      expect(active.filter((k) => p.skills[k]).length).toBeLessThanOrEqual(4)
      expect(p.reactions.reduce((sum, r) => sum + r.damage, 0)).toBeLessThanOrEqual(p.damage)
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

describe('五行联动', () => {
  // 固定同一站位和非暴击伤害，独立控制每个角色的出招顺序。
  function setup(n = 2) {
    const g = new Battle('reactions', members(n), () => 0.5)
    for (const p of g.heroes) {
      p.x = p.y = MID
      p.skills.sword = 0
    }
    g.enemies = []
    const enemy = (distance: number, hp = 2000) =>
      Object.assign(g.spawn(0, 3), { x: MID + distance, y: MID, hp, max: hp })
    return { g, enemy }
  }

  it.each([
    ['ice', 'sword', 'shatter', 19, 19],
    ['ice', 'guard', 'shatter', 9, 9],
    ['ice', 'thunder', 'conduct', 41, 21],
    ['bloom', 'fire', 'wildfire', 26, 13],
    ['ice', 'yin', 'mire', 14, 7],
    ['fire', 'sword', 'melt', 19, 14],
    ['fire', 'guard', 'melt', 9, 7]
  ] as const)('%s 接 %s 时由后手记伤害，先手记协助', (source, art, kind, base, bonus) => {
    const { g, enemy } = setup()
    const [a, b] = g.heroes
    const e = enemy(75)
    a.skills[source] = b.skills[art] = 1
    g.step()
    expect(a.damage).toBe({ ice: 28, bloom: 22, fire: 26 }[source])
    expect(b.damage).toBe(base + bonus)
    expect(e.max - e.hp).toBe(a.damage + b.damage)
    expect(b.reactions).toEqual([{ kind, assist: a.id, count: 1, damage: bonus }])
    const frame = g.frame(b)
    expect(frame.fx).toContainEqual(expect.objectContaining({ kind, value: bonus }))
    expect(frame.enemies[0]).not.toHaveProperty('marks')
    expect(frame.players[1]).not.toHaveProperty('reactions')
    a.hp = b.hp = 0
    g.step()
    expect(g.result!.team[1].reactions).toEqual(b.reactions)
  })

  it('冰火同时存在优先碎冰，冰消后剑招仍可熔金，灼烧只结算四跳', () => {
    const { g, enemy } = setup(3)
    const [a, b, c] = g.heroes
    const target = enemy(100)
    a.skills.fire = b.skills.ice = c.skills.sword = 1
    g.step()
    expect(c.reactions).toEqual([{ kind: 'shatter', assist: b.id, count: 1, damage: 19 }])
    a.cool.fire = b.cool.ice = c.cool.sword = 10
    while (g.ticks < markSeconds.ice * RATE) g.step()
    c.cool.sword = 0
    g.step()
    expect(c.reactions[1]).toEqual({ kind: 'melt', assist: a.id, count: 1, damage: 14 })
    while (g.ticks < 3 * RATE) g.step()
    expect(target.fire).toBe(false)
    expect(a.damage).toBe(26 + 4 * 7)
  })

  it('泥沼与玄冰只采用更强的减速，先恢复冰速再恢复原速', () => {
    const { g, enemy } = setup(1)
    const [p] = g.heroes
    const target = enemy(120)
    const speed = mobs[target.kind].speed
    p.skills.ice = p.skills.yin = 1
    const stepSpeed = () => {
      const x = target.x
      g.step()
      return (x - target.x) * RATE
    }
    expect(stepSpeed()).toBeCloseTo(speed * MIRE_SPEED)
    expect(g.shared().enemies[0].mired).toBe(true)
    p.cool.ice = p.cool.yin = 10
    while (g.ticks < MIRE_SECONDS * RATE) g.step()
    expect(stepSpeed()).toBeCloseTo(speed * 0.38)
    expect(g.shared().enemies[0].mired).toBeFalsy()
    while (g.ticks < markSeconds.ice * RATE) g.step()
    expect(stepSpeed()).toBeCloseTo(speed)
  })

  it('六剑齐发和队友落雷共用目标冷却，满一秒才能再次触发', () => {
    const { g, enemy } = setup(3)
    const [a, b, c] = g.heroes
    enemy(75)
    a.skills.ice = c.skills.thunder = 1
    b.skills.sword = 6
    b.skills.power = 5
    g.step()
    expect(b.reactions).toEqual([{ kind: 'shatter', assist: a.id, count: 1, damage: REACTION_CAP }])
    expect(c.reactions).toEqual([])
    b.skills.sword = 0
    while (g.ticks < RATE - 1) g.step()
    c.cool.thunder = 0
    g.step()
    expect(c.reactions).toEqual([])
    c.cool.thunder = 0
    g.step()
    expect(c.reactions).toEqual([{ kind: 'conduct', assist: a.id, count: 1, damage: 21 }])
  })

  it('传导只波及最近一只，实际击杀不溢伤、不重复掉落或继续传导', () => {
    const { g, enemy } = setup()
    const [a, b] = g.heroes
    const first = enemy(75)
    const second = enemy(115, 33)
    const third = enemy(155)
    a.skills.ice = b.skills.thunder = 1
    g.step()
    expect(first.hp).toBe(first.max - 28 - 41 - 21)
    expect(second.hp).toBe(0)
    expect(third.hp).toBe(third.max - 28)
    expect(b.reactions).toEqual([{ kind: 'conduct', assist: a.id, count: 1, damage: 21 + 5 }])
    expect(b.damage).toBe(41 + 21 + 5)
    expect(b.kills).toBe(1)
    for (const p of g.heroes) expect(p.loot.map((o) => o.xp)).toEqual([5])
  })

  it('单人飞花接火符只波及近处三只，不给自己记协助', () => {
    const { g, enemy } = setup(1)
    const [p] = g.heroes
    for (const d of [75, 110, 145, 160, 164, 185]) enemy(d)
    p.skills.bloom = 1
    g.step()
    expect(g.shared().enemies[0].seeded).toBe(true)
    p.skills.fire = 1
    g.step()
    const fires = g.fx.filter((f) => f.kind === 'wildfire')
    expect(fires.map((f) => f.value)).toEqual([13, 7, 7, 7])
    expect(p.reactions).toEqual([{ kind: 'wildfire', assist: null, count: 1, damage: 34 }])
  })

  it.each(['ice', 'bloom', 'fire'] as const)('%s 印记到期的当步不能触发', (source) => {
    const { g, enemy } = setup(1)
    const [p] = g.heroes
    enemy(100)
    p.skills[source] = 1
    g.step()
    p.cool[source] = 10
    while (g.ticks < markSeconds[source] * RATE) g.step()
    p.skills[source === 'bloom' ? 'fire' : 'sword'] = 1
    g.step()
    expect(p.reactions).toEqual([])
    const unit = g.shared().enemies[0]
    expect(source === 'bloom' ? unit.seeded : unit[source]).toBeFalsy()
  })

  it('先火后花的灼烧不触发燎原，离队者的飞花也不能被接招', () => {
    const { g, enemy } = setup()
    const [a, b] = g.heroes
    enemy(100)
    a.skills.fire = b.skills.bloom = 1
    g.step()
    const direct = a.damage
    for (let i = 0; i < RATE; i++) g.step()
    expect(a.damage).toBeGreaterThan(direct)
    b.departed = true
    b.online = false
    a.cool.fire = 0
    g.step()
    expect(a.reactions).toEqual([])
  })

  it('同类印记取最后一次命中，重复触发合并计数，更换协助者后分开结算', () => {
    const { g, enemy } = setup(3)
    const [a, b, c] = g.heroes
    enemy(75)
    a.skills.ice = b.skills.ice = c.skills.sword = 1
    for (let i = 0; i < 3; i++) {
      a.cool.ice = c.cool.sword = 0
      b.cool.ice = i === 2 ? 10 : 0
      g.step()
      c.cool.sword = 10
      while (g.ticks < (i + 1) * RATE) g.step()
    }
    expect(c.reactions).toEqual([
      { kind: 'shatter', assist: b.id, count: 2, damage: 38 },
      { kind: 'shatter', assist: a.id, count: 1, damage: 19 }
    ])
  })

  it('传导的波及目标进入同一冷却，不能再接第二道雷', () => {
    const { g, enemy } = setup()
    const [a, b] = g.heroes
    enemy(75)
    const second = enemy(115)
    a.skills.ice = b.skills.thunder = 1
    g.step()
    expect(second.max - second.hp).toBe(28 + 11 + 41)
    expect(b.reactions).toEqual([{ kind: 'conduct', assist: a.id, count: 1, damage: 32 }])
  })
})
