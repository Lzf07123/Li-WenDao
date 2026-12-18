import assert from 'node:assert/strict'
import { realmNodes, sects, type Sect } from '../packages/game-config'
import { Battle } from '../packages/game-core'
import { realmStats } from '../packages/game-core/realm-stats'
import type { Member, Result } from '../packages/protocol'
import { members, mixedParty, playToEnd, random } from './fixture'

function reportRealm(results: Result[]) {
  const [s] = realmStats(results)
  assert.equal(s.runs, results.length)
  console.log(s.trials ? `点亮阵眼 ${s.sealed}/${s.trials}` : '未进入试炼')
  console.log('选中/候选', s.choices.map((c) => `${realmNodes[c.node]} ${c.chosen}/${c.offered}`).join(' · '))
  for (const g of s.guardians) {
    const time = g.average === null ? '未击败' : `均时 ${g.average.toFixed(1)} 秒`
    console.log(g.name, `守关 ${g.cleared}/${g.attempts}`, time)
  }
}

// 对照不同规则版本时保持队伍、种子和操作一致。败局单独复测，不覆盖首轮结果。
const realm = process.argv.includes('--realm')
const seeds = realm ? [1, 2, 3, 4, 42, 2026] : Array.from({ length: 12 }, (_, i) => i + 1)
const teams = (Object.keys(sects) as Sect[]).map((sect) => ({
  name: sects[sect].name,
  team: [{ ...members(1)[0], sect }]
}))
function compareLonghu() {
  const team: Member[] = [{ ...members(1)[0], sect: 'longhu' }]
  for (const route of ['trial', 'supply'] as const) {
    for (const art of [undefined, 'life'] as const) {
      const results: Result[] = []
      console.log('龙虎山', route === 'trial' ? '试炼优先' : '补给优先', art ? '优先长生诀' : '首张功法')
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 42, 2026]) {
        const result = playToEnd(new Battle('longhu', team, undefined, seed), art, route)
        results.push(result)
        if (!result.won) {
          const floor = result.realm?.floors?.length
          console.log(`种子 ${seed} · 第 ${floor} 层 · 第 ${result.seconds} 秒${result.reason}`)
        }
      }
      console.log(`通关 ${results.filter((r) => r.won).length}/${results.length}`)
      reportRealm(results)
    }
  }
}
function compare(name: string, team: Member[]) {
  let wins = 0,
    triggers = 0,
    assists = 0
  const seconds: number[] = []
  const results: Result[] = []
  for (const seed of seeds) {
    const run = () => (realm ? new Battle(name, team, undefined, seed) : new Battle(name, team, random(seed)))
    const result = playToEnd(run())
    if (realm) results.push(result)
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
  if (realm) reportRealm(results)
}

if (process.argv.includes('--longhu')) compareLonghu()
else {
  for (const { name, team } of [...teams, { name: '四人混编', team: mixedParty() }]) compare(name, team)
}
