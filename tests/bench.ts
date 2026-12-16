import { performance } from 'node:perf_hooks'
import { demo, members } from './fixture'
import { Battle } from '../packages/game-core'
import { RATE, reactionKeys } from '../packages/game-config'

const realm = process.argv.includes('--realm')
const g = realm ? new Battle('bench', members(4), undefined, 2026) : demo(4)
if (realm) {
  for (const p of g.heroes) g.vote(p, { battle: g.id, round: 1, choice: 'trial' })
  g.step()
  if (g.realm?.node !== 'trial') throw Error('未进入阵眼试炼')
}
const combos = process.argv.includes('--reactions')
const samples: number[] = []
let bytes = 0
for (const [j, p] of g.heroes.entries()) {
  if (!combos) Object.assign(p.skills, { sword: 4, fire: 2, guard: 2, thunder: 3 })
  else if (j % 2) Object.assign(p.skills, { sword: 4, fire: 2, thunder: 3, ice: 1 })
  else Object.assign(p.skills, { sword: 0, ice: 2, bloom: 2, fire: 2, [j ? 'guard' : 'yin']: 2 })
}
for (let i = 0; i < RATE * 45; i++) {
  while (g.enemies.length < 150) g.spawn(g.ticks % 4, g.ticks % 4, 490)
  for (const [j, p] of g.heroes.entries()) {
    p.hp = p.max
    g.input(p, { x: Math.cos(g.time + j), y: Math.sin(g.time + j), stream: p.stream, seq: i + 1 })
  }
  const t = performance.now()
  g.step()
  if (i % 2) {
    const common = g.shared()
    for (const p of g.heroes) bytes += Buffer.byteLength(JSON.stringify(g.frame(p, common)))
  }
  samples.push(performance.now() - t)
}
samples.sort((a, b) => a - b)
console.log('4 players / 150 enemies / 45 simulated seconds (including JSON snapshots)')
console.log(
  'tick ms (p50, p95, p99, max)',
  [0.5, 0.95, 0.99, 1].map((q) => samples[Math.ceil(samples.length * q) - 1].toFixed(2))
)
console.log('mean JSON KiB/s per player', Math.round(bytes / 45 / 4 / 1024))
if (combos) {
  const records = g.heroes.flatMap((p) => p.reactions)
  for (const kind of reactionKeys)
    console.log(
      kind,
      records.filter((r) => r.kind === kind).reduce((sum, r) => sum + r.count, 0)
    )
}
