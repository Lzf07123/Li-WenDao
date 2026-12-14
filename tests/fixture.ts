import { Battle } from '../packages/game-core'
import { defaultLoadout } from '../packages/game-config'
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
