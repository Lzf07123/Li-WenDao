import { Battle } from '../packages/game-core'
import { defaultLoadout, DURATION, RATE, type Art } from '../packages/game-config'
import type { Member } from '../packages/protocol'
export function random(seed = 1) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export const members = (n: number): Member[] =>
  Array.from({ length: n }, (_, slot) => ({
    ...defaultLoadout,
    id: String(slot),
    name: '修士' + slot,
    slot,
    ready: true,
    online: true
  }))
export const demo = (n = 1, seed = 1) => new Battle('test', members(n), random(seed))

export function mixedParty() {
  const team = members(4)
  team[1].sect = 'longhu'
  team[1].relic = 'jade'
  team[2].sect = 'baihua'
  team[3].relic = 'compass'
  return team
}

export function playToEnd(g: Battle, prefer?: Art) {
  for (let i = 0; i < DURATION * RATE && !g.result; i++) {
    const boss = g.enemies.find((e) => e.kind === 4)
    const downed = g.heroes.find((p) => !p.hp)
    for (const p of g.heroes) {
      if (!p.hp) continue
      if (p.options.length) {
        const art = prefer && p.options.includes(prefer) ? prefer : p.options[0]
        g.select(p, art, p.ticket)
      }
      const a = g.time * 0.49 + (p.slot * Math.PI) / 2
      const target = downed ?? (boss && Math.hypot(p.x - boss.x, p.y - boss.y) > 170 ? boss : null)
      g.input(p, target ? { x: target.x - p.x, y: target.y - p.y } : { x: Math.cos(a), y: Math.sin(a) })
    }
    g.step()
  }
  if (!g.result) throw new Error('超过对局时限仍未结算')
  return g.result
}
