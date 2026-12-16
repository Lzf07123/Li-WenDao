import assert from 'node:assert/strict'
import { sects, type Sect } from '../packages/game-config'
import { Battle } from '../packages/game-core'
import { members, mixedParty, playToEnd, random } from './fixture'

// 对照不同规则版本时保持队伍、种子和操作一致。败局单独复测，不覆盖首轮结果。
const realm = process.argv.includes('--realm')
const seeds = realm ? [1, 2, 3, 4, 42, 2026] : Array.from({ length: 12 }, (_, i) => i + 1)
const teams = (Object.keys(sects) as Sect[]).map((sect) => ({
  name: sects[sect].name,
  team: [{ ...members(1)[0], sect }]
}))
for (const { name, team } of [...teams, { name: '四人混编', team: mixedParty() }]) {
  let wins = 0,
    triggers = 0,
    assists = 0
  const seconds: number[] = []
  for (const seed of seeds) {
    const run = () => (realm ? new Battle(name, team, undefined, seed) : new Battle(name, team, random(seed)))
    const result = playToEnd(run())
    for (const p of result.team) {
      assert.ok(p.reactions.reduce((sum, r) => sum + r.damage, 0) <= p.damage)
      for (const r of p.reactions) {
        triggers += r.count
        if (r.assist !== null) {
          assert.ok(team.some((h) => h.id === r.assist && h.id !== p.id))
          assists += r.count
        }
      }
    }
    if (result.won) {
      wins++
      seconds.push(result.seconds)
    } else {
      const retry = playToEnd(run(), 'life')
      console.log(`${name} 种子 ${seed} · 第 ${result.seconds} 秒${result.reason}`)
      console.log(`优先长生诀复测 · 第 ${retry.seconds} 秒${retry.reason}`)
    }
  }
  console.log(name, `通关 ${wins}/${seeds.length}`, '联动', triggers, '其中队友协助', assists)
  if (realm && seconds.length) console.log('通关用时（秒）', Math.min(...seconds), '～', Math.max(...seconds))
}
