import { performance } from 'node:perf_hooks'
import { demo } from './fixture'
import { RATE } from '../packages/game-config'

const g = demo(4)
const samples: number[] = []
let bytes = 0
for (let i = 0; i < RATE * 45; i++) {
  while (g.enemies.length < 150) g.spawn(g.ticks % 4, g.ticks % 4, 490)
  for (const [j, p] of g.heroes.entries()) {
    p.hp = p.max
    p.skills = { ...p.skills, sword: 4, fire: 2, guard: 2, thunder: 3 }
    g.input(p, { x: Math.cos(g.time + j), y: Math.sin(g.time + j) })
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
