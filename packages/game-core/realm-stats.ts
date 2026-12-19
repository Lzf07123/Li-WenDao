import { realmFloors, realmNodes, type RealmNode } from '../game-config'
import type { FloorReport, RealmGroup, Result } from '../protocol'

const branches = (Object.keys(realmNodes) as RealmNode[]).filter((k) => k !== 'guardian')
export type RealmSample = { key: RealmGroup['key']; floors: FloorReport[]; won: boolean }

export function realmStats(results: Result[]) {
  const samples: RealmSample[] = []
  for (const result of results) {
    if (!result.realm?.floors) continue
    const key = result.team.length === 1 ? result.team[0].sect : 'party'
    samples.push({ key, floors: result.realm.floors, won: result.won })
  }
  return summarizeRealms(samples)
}

// 每份结算只算一次。多人守关耗时属于整队，不能重复归到各个门派。
export function summarizeRealms(samples: RealmSample[]): RealmGroup[] {
  const groups = new Map<RealmGroup['key'], RealmSample[]>()
  for (const sample of samples) {
    const group = groups.get(sample.key) ?? []
    group.push(sample)
    groups.set(sample.key, group)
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
