import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { database } from '../packages/database'
import type { Result } from '../packages/protocol'
import { demo } from './fixture'

// Exercise the migration and the production Prisma adapter against an isolated, in-memory PostgreSQL.
const memory = new PGlite()
const server = new PGLiteSocketServer({ db: memory, host: '127.0.0.1', port: 0 })
let db: ReturnType<typeof database>
async function migrate(name: string) {
  await memory.exec(await readFile(`packages/database/prisma/migrations/${name}/migration.sql`, 'utf8'))
}
beforeAll(async () => {
  await migrate('20261213000000_init')
  await memory.exec(`
    INSERT INTO "Cultivator" ("id","name") VALUES ('legacy','故人');
    INSERT INTO "Battle" VALUES ('old', '2025-01-01', true, '渡劫', 275);
    INSERT INTO "Record" VALUES ('old','legacy',
      '{"id":"legacy","name":"故人","slot":0,"lv":22,"kills":123,"saves":0,"taken":78,"damage":30000,"skills":{"sword":5}}');
  `)
  await migrate('20261214000000_account')
  await memory.exec(`
    INSERT INTO "Cultivator" ("id","name") VALUES ('bound','旧道友');
    INSERT INTO "Account" ("playerId","keyHash") VALUES ('bound','existing');
  `)
  await migrate('20261218000000_account_preferences')
  await migrate('20261218010000_operations')
  await server.start()
  db = database(`postgresql://postgres@${server.getServerConn()}/postgres`)
  await db.ping()
}, 20000)
afterAll(async () => {
  await db?.close()
  await server.stop()
  await memory.close()
})

it('binds a legacy guest in place and retries without reissuing achievements or changing identity', async () => {
  const before = await db.history('legacy')
  expect(before[0].team[0]).toMatchObject({
    sect: 'shushan',
    relic: null,
    healing: 0,
    reactions: [],
    skills: { sword: 5, bloom: 0 }
  })
  const achievements = ['study', 'hunt', 'victory']
  expect(await db.profile('legacy')).toEqual({ bound: false, achievements })
  expect(await db.bind('legacy', 'first')).toBe(true)
  expect(await db.bind('legacy', 'first')).toBe(true)
  expect(await db.bind('legacy', 'other')).toBe(false)
  expect(await db.bind('different', 'first')).toBe(false)
  expect(await db.resolveAccount('first')).toBe('legacy')
  expect(await db.resolveAccount('other')).toBeUndefined()
  expect(await db.profile('legacy')).toEqual({ bound: true, achievements })
  expect(await db.history('legacy')).toEqual(before)
  expect(await db.history('different')).toEqual([])
})

it('旧账号可新增配装，新账号重试绑定不覆盖已同步内容，战绩仍独立保存', async () => {
  expect(await db.profile('bound')).toEqual({ bound: true, achievements: [] })
  const preferences = { name: '鹤', sect: 'baihua', relic: null } as const
  await db.sync('bound', preferences)
  expect(await db.resolveAccount('existing')).toBe('bound')
  expect((await db.profile('bound')).preferences).toEqual(preferences)
  expect(await db.bind('new', 'new-key', preferences)).toBe(true)
  expect((await db.profile('new')).preferences).toEqual(preferences)
  const changed = { name: '雷', sect: 'longhu', relic: null } as const
  await db.sync('new', changed)
  expect(await db.bind('new', 'new-key', preferences)).toBe(true)
  expect((await db.profile('new')).preferences).toEqual(changed)
  expect((await db.profile('bound')).preferences).toEqual(preferences)
  await expect(db.sync('guest', changed)).rejects.toMatchObject({ code: 'P2025' })
  expect(await db.history('new')).toEqual([])
})

it('preserves reaction damage and teammate credit on replayed saves and both history pages', async () => {
  const g = demo(2)
  const [a, b] = g.heroes
  a.id = 'ice-caster'
  b.id = 'sword-caster'
  a.skills.sword = 0
  a.skills.ice = 1
  g.enemies = []
  Object.assign(g.spawn(0, 3), { x: a.x, y: a.y })
  g.step()
  a.hp = b.hp = 0
  g.step()
  const result = { ...g.result!, id: 'paired' }
  expect(result.team[1].reactions).toEqual([
    { kind: 'shatter', assist: a.id, count: 1, damage: expect.any(Number) }
  ])
  await db.save(result)
  await db.save(result)
  for (const p of [a, b]) expect(await db.history(p.id)).toEqual([result])
})

it('秘境种子与路径随整局幂等保存，两名成员回读一致', async () => {
  const g = demo(2)
  for (const p of g.heroes) {
    p.id = 'realm-' + p.slot
    p.hp = 0
  }
  g.step()
  const result: Result = { ...g.result!, id: 'realm', realm: { seed: 0, path: ['normal', 'trial'] } }
  await db.save(result)
  await db.save({ ...result, realm: { seed: 20, path: ['elite'] } })
  for (const p of g.heroes) expect(await db.history(p.id)).toEqual([result])
  const detailed: Result = {
    ...result,
    id: 'realm-detailed',
    at: new Date(Date.parse(result.at) + 1000).toISOString(),
    realm: {
      seed: 2026,
      path: ['trial', 'rest', 'normal', 'guardian'],
      floors: [
        {
          routes: [
            { choice: 'trial', other: 'merchant', automatic: false },
            { choice: 'rest', other: 'elite', automatic: true },
            { choice: 'normal', other: 'encounter', automatic: false }
          ],
          sealed: true,
          guardian: { seconds: 14.5, cleared: false }
        }
      ]
    }
  }
  await db.save(detailed)
  await db.save({ ...detailed, realm: result.realm })
  for (const p of g.heroes) expect(await db.history(p.id)).toEqual([detailed, result])
  const journeys = await db.realmJourneys([result.id, detailed.id, 'missing'])
  expect([...journeys]).toEqual([[detailed.id, detailed.realm]])
  expect(await db.realmJourneys([result.id])).toEqual(new Map())
})

it('counts only committed personal results, once per battle, even beyond the 20 most recent', async () => {
  const g = demo(3)
  const [healer, ally, leaver] = g.heroes
  healer.healing = 60
  ally.saves = 1
  leaver.kills = 100
  leaver.departed = true
  for (const p of g.heroes) p.hp = 0
  g.step()
  const result = g.result!
  await db.save(result)
  await db.save({ ...result, won: true })
  expect(await db.history(healer.id)).toEqual([result])
  expect(await db.profile(healer.id)).toEqual({ bound: false, achievements: ['aid'] })
  expect((await db.profile(ally.id)).achievements).toEqual(['aid'])
  expect((await db.profile(leaver.id)).achievements).toEqual([])
  for (let i = 1; i <= 20; i++) {
    const next: Result = {
      ...result,
      id: 'later-' + i,
      at: new Date(Date.parse(result.at) + i * 1000).toISOString(),
      team: [{ ...result.team[0], healing: 0 }]
    }
    await db.save(next)
  }
  const rows = await db.history(healer.id)
  expect(rows).toHaveLength(20)
  expect(rows[0].id).toBe('later-20')
  expect(rows.some((r) => r.id === result.id)).toBe(false)
  expect((await db.profile(healer.id)).achievements).toEqual(['aid'])
})

it('rolls back a partial settlement and allows the original battle ID to be retried', async () => {
  const g = demo()
  g.heroes[0].hp = 0
  g.step()
  const player = { ...g.result!.team[0], id: 'retry-player', lv: 5, kills: 100, healing: 59 }
  const result = { ...g.result!, id: 'retry-battle', team: [player] }
  await expect(db.save({ ...result, team: [player, player] })).rejects.toMatchObject({ code: 'P2002' })
  expect(await db.history(player.id)).toEqual([])
  expect((await db.profile(player.id)).achievements).toEqual([])
  await db.save(result)
  expect(await db.history(player.id)).toEqual([result])
  expect((await db.profile(player.id)).achievements).toEqual(['study', 'hunt'])
})

it('同局举报验证双方战绩，防止重复提交和覆盖审核结论', async () => {
  const g = demo(2)
  for (const p of g.heroes) p.hp = 0
  g.step()
  const result = { ...g.result!, id: 'reported' }
  await db.save(result)
  const [a, b] = result.team
  const report = { battle: result.id, target: b.id, reason: 'idle' } as const
  expect(await db.report(b.id, report)).toBe('invalid')
  expect(await db.report('legacy', report)).toBe('invalid')
  expect(await db.report(a.id, { ...report, target: 'legacy' })).toBe('invalid')
  expect(await db.report(a.id, { ...report, battle: 'old' })).toBe('invalid')
  expect(await db.report(a.id, report)).toBe('created')
  expect(await db.report(a.id, { ...report, reason: 'cheat' })).toBe('duplicate')
  expect(await db.pendingReports()).toBe(1)
  const [item] = await db.reports()
  expect(item).toMatchObject({ ...report, name: b.name, slot: b.slot, decision: null, reviewed: null })
  expect(item).not.toHaveProperty('reporterId')
  expect(await db.review(item.id, 'dismissed')).toBe(true)
  expect(await db.review(item.id, 'confirmed')).toBe(false)
  expect(await db.report(a.id, report)).toBe('duplicate')
  expect(await db.pendingReports()).toBe(0)
  expect(await db.reports()).toEqual([{ ...item, decision: 'dismissed', reviewed: expect.any(String) }])
})

it('运营统计按开局时间筛选，一局从开场、掉线到结算只保留一份', async () => {
  const run = {
    id: 'sample',
    started: new Date('2026-12-18T00:00:00Z'),
    realm: true,
    sects: ['baihua', 'longhu'],
    outcome: 'playing',
    disconnected: 0,
    failure: null,
    saves: 0,
    healing: 0,
    assists: 0
  }
  await db.track({ ...run, id: 'earlier', started: new Date(run.started.getTime() - 1) })
  await db.track(run)
  await db.track({ ...run, disconnected: 1 })
  const settled = { ...run, outcome: 'lost', failure: '全队倒下', disconnected: 1, assists: 2 }
  await db.track(settled)
  expect(await db.runs(run.started)).toEqual([settled])
})
