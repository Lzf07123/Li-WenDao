import {
  GUARDIAN_SECONDS,
  NODE_SECONDS,
  RATE,
  SEAL_RADIUS,
  SEAL_SECONDS,
  realmFloors,
  seals,
  VOTE_SECONDS,
  type Branch,
  type RealmNode
} from '../game-config'
import type { Body, FloorReport, Journey, RealmFrame, RouteDecision, RouteVote } from '../protocol'

// 路线和战斗各用一条随机序列，击杀、抽牌和投票耗时都不会改变下一层的岔路。
export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function draw(pool: Branch[], random: () => number) {
  return pool.splice(Math.floor(random() * pool.length), 1)[0]
}

function floorPlan(random: () => number) {
  const fights: Branch[] = ['normal', 'elite', 'trial']
  const supplies: Branch[] = ['merchant', 'encounter', 'rest']
  const forks = Array.from({ length: 3 }, () => {
    const pair = [draw(fights, random), draw(supplies, random)]
    return random() < 0.5 ? pair : pair.reverse()
  })
  return { forks, blessing: random() < 0.5 ? 'shield' : 'heal' }
}

export function realmPlans(seed: number) {
  // 打散相邻的小种子，避免手填 1、2、3 等数字总是从同一类节点起步。
  const random = seeded(Math.imul(seed, 0x9e3779b9))
  return realmFloors.map(() => floorPlan(random))
}

export class Expedition {
  readonly path: RealmNode[] = []
  private readonly floors: FloorReport[] = []
  private readonly votes = new Map<string, Branch>()
  private readonly plans: ReturnType<typeof realmPlans>
  floor = 1
  step = 1
  stones = 1
  node?: RealmNode
  bonus?: string
  started = 0
  deadline = VOTE_SECONDS * RATE
  private held = 0
  private occupied = [false, false]
  private required = 1

  constructor(
    readonly battle: string,
    readonly seed: number
  ) {
    this.plans = realmPlans(seed)
  }
  get plan() {
    return this.plans[this.floor - 1]
  }
  get round() {
    return this.path.length + 1
  }
  get choices() {
    return this.plan.forks[this.step - 1]
  }
  get sealed() {
    return this.held >= RATE * SEAL_SECONDS
  }
  vote(p: Body, req: RouteVote) {
    if (
      this.node ||
      !p.online ||
      this.votes.has(p.id) ||
      req?.battle !== this.battle ||
      req.round !== this.round ||
      !this.choices.includes(req.choice)
    )
      return false
    this.votes.set(p.id, req.choice)
    return true
  }
  disconnect(id: string) {
    this.votes.delete(id)
  }
  resolve(tick: number, heroes: Body[], host: string) {
    const online = heroes.filter((p) => p.online)
    const ballots = online.map((p) => this.votes.get(p.id))
    if (tick < this.deadline && (!online.length || ballots.includes(undefined))) return
    const [left, right] = this.choices
    const diff = ballots.reduce((n, b) => n + (b === left ? 1 : b === right ? -1 : 0), 0)
    const castingVote = ballots[online.findIndex((p) => p.id === host)]
    const choice = diff ? (diff > 0 ? left : right) : (castingVote ?? left)
    return { choice, other: choice === left ? right : left, automatic: !diff && !castingVote }
  }
  enter(decision: RouteDecision | 'guardian', tick: number) {
    const node = decision === 'guardian' ? decision : decision.choice
    if (decision !== 'guardian') {
      if (this.step === 1) this.floors.push({ routes: [] })
      this.floors[this.floor - 1].routes.push(decision)
    }
    this.node = node
    this.path.push(node)
    this.votes.clear()
    this.started = tick
    this.deadline = tick + (node === 'guardian' ? GUARDIAN_SECONDS : NODE_SECONDS) * RATE
    this.bonus = undefined
    this.held = 0
    this.occupied = [false, false]
  }
  grant(heroes: (Body & { inv: number; departed: boolean })[]) {
    const party = heroes.filter((p) => !p.departed)
    if (this.node === 'merchant') {
      const cost = Math.min(3, this.stones)
      this.stones -= cost
      for (const p of party) p.pending += cost
      this.bonus = `花费 ${cost} 灵石 · 每人突破 ×${cost}`
    } else if (this.node === 'rest') {
      for (const p of party) {
        p.hp = p.max
        p.rescue = 0
      }
      this.bonus = '全队复起 · 气血回满'
    } else if (this.node === 'encounter') {
      const shield = this.plan.blessing === 'shield'
      for (const p of party) {
        p.pending++
        if (!p.hp) continue
        if (shield) p.inv = 15
        else p.hp = Math.min(p.max, p.hp + 60)
      }
      this.bonus = shield ? '金钟护身 15 秒 · 突破一次' : '灵泉恢复 60 气血 · 突破一次'
    }
  }
  // 换场前和整局结算时各结清当前节点。投票中团灭不重复计算上一层守关。
  private finishNode(tick: number, cleared: boolean) {
    if (!this.node) return
    const floor = this.floors[this.floor - 1]
    if (this.node === 'trial') floor.sealed = this.sealed
    if (this.node === 'guardian') floor.guardian = { seconds: (tick - this.started) / RATE, cleared }
  }
  journey(tick: number, won: boolean): Journey {
    this.finishNode(tick, won)
    return { seed: this.seed, path: [...this.path], floors: structuredClone(this.floors) }
  }
  advance(tick: number) {
    this.finishNode(tick, true)
    if (this.node === 'normal') this.stones++
    if (this.node === 'elite') this.stones += 2
    if (this.node === 'guardian') {
      this.floor++
      this.step = 1
      this.stones++
    } else this.step++
    this.node = undefined
    this.bonus = undefined
    this.deadline = tick + VOTE_SECONDS * RATE
    if (this.step === 4) this.enter('guardian', tick)
  }
  capture(heroes: Body[]) {
    if (this.node !== 'trial' || this.sealed) return
    const alive = heroes.filter((p) => p.online && p.hp > 0)
    this.required = alive.length >= 2 ? 2 : 1
    this.occupied = seals.map((s) => alive.some((p) => Math.hypot(p.x - s.x, p.y - s.y) <= SEAL_RADIUS))
    this.held = this.occupied.filter(Boolean).length >= this.required ? this.held + 1 : 0
  }
  frame(tick: number): RealmFrame {
    return {
      floor: this.floor,
      step: this.step,
      remaining: Math.ceil((this.deadline - tick) / RATE),
      stones: this.stones,
      node: this.node,
      bonus: this.bonus,
      ballot: this.node
        ? undefined
        : {
            battle: this.battle,
            seed: this.seed,
            round: this.round,
            forks: this.plan.forks,
            taken: this.path.slice((this.floor - 1) * 4),
            votes: Object.fromEntries(this.votes)
          },
      trial:
        this.node === 'trial'
          ? { required: this.required, occupied: this.occupied, held: this.held / RATE }
          : undefined
    }
  }
}
