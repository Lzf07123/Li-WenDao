import { realmFloors, realmNodes, type RealmNode, type Sect } from '../game-config'
import type { FloorReport, Result } from '../protocol'

const branches = (Object.keys(realmNodes) as RealmNode[]).filter((k) => k !== 'guardian')

// 每份结算只算一次。多人守关耗时属于整队，不能重复归到各个门派。
export function realmStats(results: Result[]) {
  const groups = new Map<Sect | 'party', { floors: FloorReport[]; won: boolean }[]>()
  for (const result of results) {
    if (!result.realm?.floors) continue
    const key = result.team.length === 1 ? result.team[0].sect : 'party'
    const group = groups.get(key) ?? []
    group.push({ floors: result.realm.floors, won: result.won })
    groups.set(key, group)
  }
  return Array.from(groups, ([key, runs]) => {
    const floors = runs.flatMap((r) => r.floors)
    const trials = floors.filter((f) => f.sealed !== undefined)
    const routes = floors.flatMap((f) => f.routes)
    const votes = routes.filter((r) => !r.automatic)
    const choices = branches.map((node) => ({
      node,
      chosen: votes.filter((r) => r.choice === node).length,
      offered: votes.filter((r) => r.choice === node || r.other === node).length
    }))
    const guardians = realmFloors.map((name, i) => {
      const attempts = runs.flatMap((r) => r.floors[i]?.guardian ?? [])
      const cleared = attempts.filter((a) => a.cleared)
      return {
        name,
        attempts: attempts.length,
        cleared: cleared.length,
        average: cleared.length ? cleared.reduce((sum, a) => sum + a.seconds, 0) / cleared.length : null
      }
    })
    return {
      key,
      runs: runs.length,
      wins: runs.filter((r) => r.won).length,
      trials: trials.length,
      sealed: trials.filter((f) => f.sealed).length,
      automatic: routes.length - votes.length,
      choices,
      guardians
    }
  })
}
