import {
  active,
  BLOOM_RANGE,
  DURATION,
  EDGE,
  evolved,
  evolutions,
  keys,
  markSeconds,
  MID,
  MIRE_SECONDS,
  MIRE_SPEED,
  mobs,
  NODE_SECONDS,
  pace,
  RATE,
  realmFloors,
  REACTION_CAP,
  REACTION_COOLDOWN,
  recipes,
  relics,
  sects,
  SIZE,
  type Art,
  type Evo,
  type Mark
} from '../game-config'
import { Expedition, seeded } from './realm'
import type {
  Body,
  Effect,
  Frame,
  Input,
  Levels,
  Member,
  Orb,
  Pt,
  Result,
  RouteVote,
  Stats,
  Unit,
  Zone
} from '../protocol'

const dt = 1 / RATE
function range(k: Art, lv: number) {
  if (k === 'ice') return 128 + lv * 21
  if (k === 'guard') return 77 + lv * 6
  if (k === 'yin') return 101 + lv * 14
  if (k === 'bloom') return BLOOM_RANGE
  if (k === 'sword') return 198 + 16 * lv
  return 355
}
export const clamp = (x: number) => Math.max(EDGE, Math.min(SIZE - EDGE, x))
const pos = ({ x, y }: Pt) => ({ x, y })
const rounded = ({ x, y }: Pt) => ({ x: Math.round(x), y: Math.round(y) })
const precise = ({ x, y }: Pt) => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 })
const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)
const zero = () => ({ x: 0, y: 0 })
function towards(p: Pt, q: Pt, s: number) {
  const k = Math.min(1, s / (dist(p, q) || 1))
  p.x += (q.x - p.x) * k
  p.y += (q.y - p.y) * k
}
type Hero = Body & {
  reactions: Stats['reactions']
  dir: Pt
  stream: number
  nextMove?: Pt & { seq: number }
  input?: Frame['input']
  inv: number
  loot: (Orb & { xp: number })[]
  cool: Levels
  nextHeal: number
  options: Art[]
  ticket: number
  departed: boolean
}
type Enemy = Unit & {
  cool: number
  marks: Partial<Record<Mark, { owner: Hero; until: number }>>
  nextReaction: number
  mireUntil: number
  nextBurn: number
}
type Missile = Orb & { dir: Pt; expire: number }
const levels = () => Object.fromEntries(keys.map((k) => [k, 0])) as Levels
function startingPoint(slot: number, n: number) {
  const angle = (slot * Math.PI) / 2,
    radius = n > 1 ? 50 : 0
  return { x: MID + radius * Math.cos(angle), y: MID + radius * Math.sin(angle) }
}
export function hero(m: Member, n: number): Hero {
  return {
    id: m.id,
    name: m.name,
    slot: m.slot,
    sect: m.sect,
    relic: m.relic,
    online: true,
    ...startingPoint(m.slot, n),
    dir: zero(),
    stream: 0,
    hp: 120,
    max: 120,
    lv: 1,
    need: 3,
    xp: 0,
    inv: 0,
    safe: false,
    loot: [],
    rescue: 0,
    departed: false,
    damage: 0,
    taken: 0,
    saves: 0,
    healing: 0,
    reactions: [],
    kills: 0,
    skills: { ...levels(), [sects[m.sect].start]: 1 },
    cool: levels(),
    nextHeal: 0,
    options: [],
    ticket: 0,
    pending: 0
  }
}
function stats(p: Hero) {
  const { id, name, slot, sect, relic, lv, skills, kills, damage, taken, saves, healing } = p
  return { id, name, slot, sect, relic, lv, skills: { ...skills }, kills, damage, taken, saves, healing }
}
function publicBody(p: Hero): Body {
  const { hp, max, online, xp, need, pending, rescue, safe } = p
  // 轻推摇杆时每个快照可能只走零点几像素，取整会让队友反复误判为停步。
  return { ...stats(p), ...precise(p), hp, max, online, xp, need, pending, rescue, safe }
}
export function offer(p: Hero, random: () => number) {
  if (!p.pending || p.options.length) return
  p.ticket++
  const count = active.filter((k) => p.skills[k]).length
  const pool = keys.filter((k) => p.skills[k] < 5 && (!active.includes(k) || count < 4 || p.skills[k]))
  for (const k of evolved) {
    if (p.skills[k] === 5 && p.skills[evolutions[k][1]] >= 3) p.options.push(k)
  }
  // A relic replaces the first random active offer. It never grants a free skill or a fourth card.
  if (p.ticket === 1 && p.relic && !p.options.length) {
    const index = pool.indexOf(relics[p.relic].art)
    if (index >= 0) p.options.push(...pool.splice(index, 1))
  }
  if (p.lv <= 3 && !p.options.length) {
    const a = pool.filter((k) => active.includes(k))
    if (a.length) p.options.push(...pool.splice(pool.indexOf(a[Math.floor(random() * a.length)]), 1))
  }
  while (pool.length && p.options.length < 3)
    p.options.push(...pool.splice(Math.floor(random() * pool.length), 1))
  if (!p.options.length) {
    p.pending = 0
    p.hp = Math.min(p.hp + 30, p.max)
  }
}
export function choose(p: Hero, art: Art, ticket: number, random: () => number) {
  if (!p.online || !p.hp || !p.pending || p.ticket !== ticket || !p.options.includes(art)) return false
  p.skills[art]++
  if (art === 'life') {
    p.max += 25
    p.hp = Math.min(p.max, p.hp + 40)
  }
  p.pending--
  p.options = []
  offer(p, random)
  return true
}
export class Battle {
  readonly realm?: Expedition
  private readonly random: () => number
  heroes: Hero[]
  enemies: Enemy[] = []
  shots: Missile[] = []
  zones: Zone[] = []
  fx: Effect[] = []
  result?: Result
  private serial = 0
  private spawnIn = 0
  private boss?: Enemy
  private pattern = 0
  ticks = 0
  get time() {
    return this.ticks / RATE
  }
  private get stage() {
    const r = this.realm
    if (!r) return Math.floor(this.time / 60)
    const elapsed = (r.step - 1) * NODE_SECONDS + (this.ticks - r.started) / RATE
    return (r.floor - 1) * 3 + Math.min(4, Math.floor(elapsed / 60))
  }
  constructor(
    public id: string,
    members: Member[],
    random?: () => number,
    realmSeed?: number
  ) {
    this.heroes = members.map((m) => hero(m, members.length))
    this.random = random ?? (realmSeed === undefined ? Math.random : seeded(realmSeed ^ 0x9e3779b9))
    if (realmSeed !== undefined) {
      this.realm = new Expedition(id, realmSeed)
      return
    }
    this.opening()
  }
  private opening() {
    const n = this.heroes.length
    for (let i = 0; i < 4 * n; i++) this.spawn(i % n, 0, 105 + this.random() * 172)
  }
  resetInput(p: Hero, stream: number) {
    p.stream = stream
    p.dir = zero()
    p.nextMove = undefined
    p.input = undefined
  }
  input(p: Hero, { x, y, stream, seq, at }: Input) {
    if (this.realm && !this.realm.node) return false
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    const len = Math.max(1, Math.hypot(x, y))
    const dir = { x: x / len, y: y / len }
    const latest = p.nextMove?.seq ?? p.input?.seq
    if (seq !== undefined) {
      if (stream !== p.stream || !Number.isSafeInteger(seq) || seq <= 0 || at !== undefined) return false
      if (latest !== undefined && seq <= latest) {
        // 只允许相同序号和方向保活，不能用旧包续期或覆盖待执行的停步。
        const current = p.nextMove ?? p.dir
        return seq === latest && current.x === dir.x && current.y === dir.y
      }
      p.nextMove = { ...dir, seq }
      return true
    }
    // 旧网页仍可使用时间标记。同一输入流一旦采用序号，就不再接受无序号的方向。
    if (stream !== undefined || latest !== undefined) return false
    p.dir = dir
    if (at === undefined || !Number.isSafeInteger(at) || at < 0) p.input = undefined
    else if (p.input?.at !== at) p.input = { at, tick: this.ticks }
    return true
  }
  select(p: Hero, k: Art, ticket: number) {
    if (this.realm && !this.realm.node) return false
    return choose(p, k, ticket, this.random)
  }
  vote(p: Hero, req: RouteVote) {
    return !this.result && !!this.realm?.vote(p, req)
  }
  spawn(index: number, kind: number, distance = 435) {
    const p = this.heroes[index]
    let x = 0,
      y = 0
    for (let i = 0; i < 20; i++) {
      const angle = this.random() * Math.PI * 2
      x = clamp(p.x + Math.cos(angle) * distance)
      y = clamp(p.y + Math.sin(angle) * distance)
      if (this.heroes.every((h) => !h.hp || dist({ x, y }, h) > Math.min(distance * 0.8, 225))) break
    }
    const n = this.heroes.length
    const bossScale = 1 + ((this.realm?.floor ?? 1) - 1) * 2.5
    const max = Math.round(
      mobs[kind].hp *
        (kind === 4 ? (1 + (n - 1) * 1.3) * bossScale : (1 + 0.17 * (n - 1)) * (1 + this.stage * 0.38))
    )
    const e: Enemy = {
      id: ++this.serial,
      x,
      y,
      kind,
      hp: max,
      max,
      ice: false,
      fire: false,
      cool: 1,
      marks: {},
      nextReaction: 0,
      mireUntil: 0,
      nextBurn: 0
    }
    this.enemies.push(e)
    return e
  }
  private hurt(p: Hero, amount: number) {
    if (p.inv > 0 || p.hp <= 0) return
    p.inv = 0.62
    p.taken += Math.min(p.hp, amount)
    p.hp = Math.max(0, p.hp - amount)
    this.fx.push({ ...pos(p), kind: 'hurt', value: amount })
  }
  private hit(p: Hero, e: Enemy, base: number, kind?: Art) {
    if (e.hp <= 0) return
    const crit = this.random() < 0.04 + 0.08 * p.skills.crit
    const amount = Math.min(e.hp, Math.round(base * (1 + 0.15 * p.skills.power) * (crit ? 2 : 1)))
    if (kind === 'sword' || kind === 'thunder' || kind === 'bloom')
      this.fx.push({ kind, ...pos(e), from: pos(p), value: amount, crit })
    this.damage(p, e, amount)
    // 灼烧没有直接命中的功法标签。击杀和持续伤害都不再施加或触发印记。
    if (!kind || !e.hp) return
    if (kind === 'ice' || kind === 'bloom' || kind === 'fire') {
      e.marks[kind] = { owner: p, until: this.ticks + Math.round(markSeconds[kind] * RATE) }
      if (kind === 'fire') e.nextBurn = this.ticks + RATE / 2
    }
    if (this.ticks < e.nextReaction) return
    for (const rule of recipes) {
      if (!rule.finishers.includes(kind)) continue
      const mark = e.marks[rule.source]
      if (!mark || this.ticks >= mark.until || mark.owner.departed) continue
      this.react(p, e, rule, amount, mark.owner === p ? null : mark.owner.id)
      break
    }
  }
  private react(p: Hero, e: Enemy, rule: (typeof recipes)[number], amount: number, assist: string | null) {
    const { kind } = rule
    if (kind === 'mire') e.mireUntil = this.ticks + MIRE_SECONDS * RATE
    let record = p.reactions.find((r) => r.kind === kind && r.assist === assist)
    if (!record) {
      record = { kind, assist, count: 0, damage: 0 }
      p.reactions.push(record)
    }
    record.count++
    const bonus = Math.min(REACTION_CAP, Math.round(amount * rule.scale))
    const targets = [e]
    if (rule.spread) {
      const nearby = this.enemies.filter(
        (q) => q !== e && q.hp && this.ticks >= q.nextReaction && dist(q, e) <= rule.radius
      )
      nearby.sort((a, b) => dist(a, e) - dist(b, e))
      targets.push(...nearby.slice(0, rule.spread))
    }
    for (const target of targets) {
      target.nextReaction = this.ticks + REACTION_COOLDOWN * RATE
      const value = Math.min(target.hp, target === e ? bonus : Math.round(bonus / 2))
      record.damage += value
      this.fx.push({ kind, ...pos(target), value, from: target === e ? undefined : pos(e) })
      // 直接结算扣血和掉落，联动伤害不再暴击、挂印或触发下一次联动。
      this.damage(p, target, value)
    }
  }
  private damage(p: Hero, e: Enemy, amount: number) {
    p.damage += amount
    e.hp -= amount
    if (e.hp > 0) return
    p.kills++
    this.fx.push({ kind: 'kill', ...pos(e) })
    if (e.kind === 4) return
    for (const h of this.heroes) {
      if (h.departed) continue
      // Drops are private. Coalesce crowded piles and bound long unattended trails.
      let orb = h.loot.find((o) => dist(o, e) < 24)
      if (!orb) {
        orb = { ...pos(e), id: ++this.serial, xp: 0 }
        if (h.loot.length >= 110) orb.xp = h.loot.shift()!.xp
        h.loot.push(orb)
      }
      orb.xp += e.kind === 3 ? 5 : 1
    }
  }
  private heal(p: Hero, level: number) {
    if (this.ticks < p.nextHeal) return
    let target: Hero | undefined
    for (const h of this.heroes) {
      if (!h.online || h.departed || !h.hp || h.hp >= h.max || dist(p, h) > BLOOM_RANGE) continue
      if (!target || h.hp / h.max < target.hp / target.max) target = h
    }
    if (!target) return
    const value = Math.min(target.max - target.hp, 4 + level * 2)
    target.hp += value
    p.healing += value
    p.nextHeal = this.ticks + 3 * RATE
    this.fx.push({ kind: 'heal', ...pos(target), from: pos(p), value })
  }
  private cast(p: Hero) {
    const l = p.skills
    if (l.bloom) this.heal(p, l.bloom)
    for (const k of active) {
      const lv = l[k]
      if (!lv) continue
      p.cool[k] -= dt * (1 + 0.12 * l.haste)
      if (p.cool[k] > 0) continue
      const r = range(k, lv)
      const targets = this.enemies.filter((e) => e.hp > 0 && dist(e, p) <= r + mobs[e.kind].r)
      if (!targets.length) {
        p.cool[k] = 0.08
        continue
      }
      targets.sort((a, b) => dist(p, a) - dist(p, b))
      const first = targets[0]
      if (k === 'sword') {
        p.cool[k] = 0.47
        const count = lv === 6 ? 6 : Math.ceil(lv / 2)
        for (let i = 0; i < count; i++) {
          const e = targets[i % targets.length]
          this.hit(p, e, 14 + lv * 5, 'sword')
        }
      } else if (k === 'thunder') {
        p.cool[k] = 1.45
        for (const e of targets.slice(0, lv === 6 ? 9 : lv + 1))
          this.hit(p, e, lv === 6 ? 162 : 31 + lv * 10, k)
      } else if (k === 'bloom') {
        p.cool[k] = 0.68
        for (const e of targets.slice(0, Math.ceil(lv / 2))) this.hit(p, e, 16 + lv * 6, k)
      } else if (k === 'fire') {
        p.cool[k] = 1.65
        const size = lv === 6 ? 210 : 82 + 12 * lv
        this.fx.push({ kind: k, ...pos(first), r: size, from: pos(p) })
        for (const e of this.enemies) if (e.hp && dist(e, first) <= size) this.hit(p, e, 19 + lv * 7, k)
      } else {
        p.cool[k] = k === 'guard' ? 0.36 : k === 'yin' ? 0.7 : 2.3
        this.fx.push({ kind: k, ...pos(p), r })
        for (const e of targets)
          this.hit(p, e, k === 'guard' ? 6 + lv * 3 : k === 'ice' ? 19 + lv * 9 : 9 + lv * 5, k)
      }
    }
  }
  private updateHero(p: Hero) {
    p.inv = Math.max(0, p.inv - dt)
    p.safe = p.inv > 0
    if (!p.online) return
    if (p.nextMove) {
      // 同一步内只消费最新意图。快照只能确认已经进入逻辑步的输入。
      const { x, y, seq } = p.nextMove
      p.dir = { x, y }
      p.input = { seq, tick: this.ticks - 1 }
      p.nextMove = undefined
    }
    if (!p.hp) {
      const helper = this.heroes.find((h) => h.online && h.hp > 0 && dist(h, p) < 87)
      p.rescue = helper ? p.rescue + dt : 0
      if (helper && p.rescue >= 3 - 1e-8) {
        p.hp = Math.ceil(p.max * 0.4)
        p.inv = 2
        p.rescue = 0
        helper.saves++
        this.fx.push({ kind: 'heal', ...pos(p) })
      }
      return
    }
    const d = dt * pace(p.skills.speed)
    p.x = clamp(p.x + d * p.dir.x)
    p.y = clamp(p.y + d * p.dir.y)
    p.loot = p.loot.filter((o) => {
      if (dist(o, p) > 113 + p.skills.magnet * 40) return true
      towards(o, p, dt * 500)
      if (dist(o, p) > 16) return true
      p.xp += o.xp
      return false
    })
    while (p.xp >= p.need) {
      p.xp -= p.need
      p.lv++
      // 三层共用一套功法，后段拉开突破间隔，为第三层保留选牌空间。
      const extra = this.realm ? Math.max(0, p.lv - 22) ** 2 : 0
      p.need = 2 + Math.ceil((p.lv + extra) * (1 + 0.65 * (this.heroes.length - 1)))
      p.pending++
      p.hp = Math.min(p.max, p.hp + 4)
    }
    offer(p, this.random)
    this.cast(p)
  }
  private shoot(e: Enemy, p: Hero, offset: number) {
    const a = Math.atan2(p.y - e.y, p.x - e.x) + offset
    this.shots.push({
      id: ++this.serial,
      ...pos(e),
      dir: { x: Math.cos(a) * 156, y: Math.sin(a) * 156 },
      expire: this.time + 4
    })
  }
  private bossAttack(e: Enemy, p: Hero, alive: Hero[]) {
    e.cool = e.hp > e.max / 2 ? 2.5 : 1.85
    const until = this.time + 1.2
    switch (this.pattern++ % 4) {
      case 0:
        for (const h of alive) this.zones.push({ kind: 'bolt', ...pos(h), r: 82, until })
        break
      case 1:
        for (let i = -3; i <= 3; i++) this.shoot(e, p, 0.24 * i)
        break
      case 2:
        this.zones.push({ kind: 'dash', ...pos(p), from: pos(e), r: 57, until })
        break
      case 3:
        for (let i = 0; i < 4 + alive.length; i++) this.spawn(this.heroes.indexOf(p), 1, 270)
    }
  }
  private updateEnemies(alive: Hero[]) {
    const grid = new Map<number, Enemy[]>()
    for (const e of this.enemies) {
      if (!e.hp) continue
      e.ice = (e.marks.ice?.until ?? 0) > this.ticks
      e.mired = e.mireUntil > this.ticks
      e.seeded = !!e.marks.bloom && !e.marks.bloom.owner.departed && e.marks.bloom.until > this.ticks
      const burn = e.marks.fire
      e.fire = !!burn && burn.until > this.ticks
      // 两秒整仍结算最后一跳灼烧，但印记在这一刻已不能接招。
      if (burn && this.ticks <= burn.until && this.ticks >= e.nextBurn) {
        e.nextBurn += RATE / 2
        const l = burn.owner.skills.fire
        this.hit(burn.owner, e, l === 6 ? 30 : 5 + 2 * l)
        if (!e.hp) continue
      }
      const spec = mobs[e.kind]
      const target = alive.reduce((a, b) => (dist(e, a) < dist(e, b) ? a : b))
      const d = dist(e, target)
      e.cool -= dt
      const rooting = e.kind === 4 && this.zones.some((z) => z.kind === 'dash')
      if (!rooting && d > (e.kind === 2 ? 230 : spec.r + 6))
        towards(e, target, dt * spec.speed * (e.mired ? MIRE_SPEED : e.ice ? 0.38 : 1))
      if (d < spec.r + 14) this.hurt(target, spec.hit)
      if (e.kind === 2 && e.cool <= 0 && d < 340) {
        e.cool = 3
        this.shoot(e, target, 0)
      }
      if (e.kind === 4 && e.cool <= 0) this.bossAttack(e, target, alive)
      // Avoid a quadratic mob separation pass when hordes converge.
      const cell = Math.floor(e.x / 64) + Math.floor(e.y / 64) * 64
      if (e.kind !== 4) {
        for (const offset of [-65, -64, -63, -1, 0, 1, 63, 64, 65]) {
          const group = grid.get(cell + offset)
          if (group)
            for (const q of group) {
              const length = dist(e, q)
              if (length > 32) continue
              const force = ((32 - length) * 0.14) / (length || 1)
              e.x += (e.x - q.x || 0.02) * force
              e.y += (e.y - q.y) * force
            }
        }
        e.x = clamp(e.x)
        e.y = clamp(e.y)
      }
      if (!grid.has(cell)) grid.set(cell, [])
      grid.get(cell)!.push(e)
    }
    this.enemies = this.enemies.filter((e) => e.hp)
    this.shots = this.shots.filter((s) => {
      s.x += s.dir.x * dt
      s.y += s.dir.y * dt
      const victim = alive.find((p) => dist(p, s) < 21)
      if (victim) this.hurt(victim, 12)
      return !victim && s.expire > this.time
    })
    this.zones = this.zones.filter((z) => {
      if (z.until > this.time) return true
      if (z.from && this.boss) Object.assign(this.boss, pos(z))
      for (const h of alive) {
        let closest: Pt = z
        if (z.from) {
          const dx = z.x - z.from.x,
            dy = z.y - z.from.y
          const t = Math.max(
            0,
            Math.min(1, ((h.x - z.from.x) * dx + (h.y - z.from.y) * dy) / (dx * dx + dy * dy || 1))
          )
          closest = { x: z.from.x + dx * t, y: z.from.y + dy * t }
        }
        if (dist(h, closest) < z.r + 10) this.hurt(h, 28)
      }
      this.fx.push({ kind: 'strike', ...pos(z), r: z.r })
      return false
    })
  }
  private end(won: boolean, reason: string) {
    this.result = {
      id: this.id,
      won,
      reason,
      at: new Date().toISOString(),
      seconds: Math.floor(this.time),
      ...(this.realm && { realm: { seed: this.realm.seed, path: [...this.realm.path] } }),
      team: this.heroes.map((p) => ({
        ...stats(p),
        reactions: p.reactions.map((r) => ({ ...r })),
        ...(p.departed && { left: true })
      }))
    }
  }
  private advanceRealm(r: Expedition) {
    this.enemies = []
    this.shots = []
    this.zones = []
    this.fx = []
    this.boss = undefined
    this.pattern = 0
    this.spawnIn = 0
    r.advance(this.ticks)
    if (r.node === 'guardian') return
    for (const p of this.heroes) {
      Object.assign(p, startingPoint(p.slot, this.heroes.length))
      p.loot = []
      p.rescue = 0
      this.resetInput(p, p.stream)
    }
  }
  private finishRealmStep(r: Expedition) {
    if (this.boss && !this.boss.hp && r.floor === realmFloors.length)
      return this.end(true, '斩灭青鳞蛟王，踏遍三层秘境')
    if (!this.heroes.some((h) => h.hp && !h.departed)) return this.end(false, '全队倒下')
    if (this.boss && !this.boss.hp) return this.advanceRealm(r)
    if (r.node === 'trial' && !r.sealed) {
      r.capture(this.heroes)
      if (r.sealed) for (const p of this.heroes) if (!p.departed) p.pending++
    }
    if (this.ticks < r.deadline) return
    if (r.node === 'guardian') return this.end(false, '守关时限已至')
    if (r.node === 'trial' && !r.sealed) return this.end(false, '未能同时点亮阵眼')
    this.advanceRealm(r)
  }
  step(host = this.heroes[0].id) {
    if (this.result) return
    if (this.ticks % 2 === 0) this.fx = []
    this.ticks++
    const r = this.realm
    if (r && !r.node) {
      if (!this.heroes.some((h) => h.hp && !h.departed)) return this.end(false, '全队倒下')
      const choice = r.resolve(this.ticks, this.heroes, host)
      if (choice) {
        r.enter(choice, this.ticks)
        r.grant(this.heroes)
        if (r.path.length === 1) this.opening()
        r.capture(this.heroes)
      }
      return
    }
    for (const p of this.heroes) this.updateHero(p)
    const alive = this.heroes.filter((h) => h.hp && h.online)
    if (alive.length) {
      this.spawnIn -= dt
      const stage = this.stage
      const n = this.heroes.length
      const pick = () => this.heroes.indexOf(alive[Math.floor(this.random() * alive.length)])
      if ((r ? r.node === 'guardian' : this.time >= 240) && !this.boss) this.boss = this.spawn(pick(), 4, 310)
      if (r?.node === 'elite' && (this.ticks - r.started - 1) % (20 * RATE) === 0) this.spawn(pick(), 3, 320)
      if (this.spawnIn <= 0 && this.enemies.length < 150) {
        const a = this.random()
        const k = stage >= 3 && a < 0.11 ? 3 : stage >= 2 && a < 0.23 ? 2 : stage >= 1 && a < 0.61 ? 1 : 0
        this.spawn(pick(), k)
        this.spawnIn =
          1 / ((1.95 + 0.85 * Math.min(3, stage)) * (1 + 0.52 * (n - 1)) * (this.boss ? 0.45 : 1))
      }
      this.updateEnemies(alive)
    }
    if (r) return this.finishRealmStep(r)
    if (this.boss && !this.boss.hp) this.end(true, '斩灭青鳞蛟王')
    else if (!this.heroes.some((h) => h.hp && !h.departed)) this.end(false, '全队倒下')
    else if (this.ticks >= DURATION * RATE) this.end(false, '天劫降临，时限已至')
  }
  shared() {
    return {
      time: this.time,
      ...(this.realm && { realm: this.realm.frame(this.ticks) }),
      players: this.heroes.map(publicBody),
      fx: this.fx,
      zones: this.zones,
      shots: this.shots.map((s) => ({ id: s.id, ...precise(s), velocity: precise(s.dir) })),
      enemies: this.enemies.map((e) => ({
        id: e.id,
        ...rounded(e),
        kind: e.kind,
        hp: e.hp,
        max: e.max,
        ice: e.ice,
        seeded: e.seeded || undefined,
        mired: e.mired || undefined,
        fire: e.fire
      }))
    }
  }
  frame(p: Hero, common = this.shared()): Frame {
    return {
      ...common,
      stream: p.stream,
      input: p.input,
      drops: p.loot.map((o) => ({ id: o.id, ...rounded(o) })),
      options: p.options,
      ticket: p.ticket
    }
  }
}
