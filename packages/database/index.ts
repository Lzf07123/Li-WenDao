import { PrismaClient, type Run } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import {
  defaultLoadout,
  earnedAchievements,
  isRelic,
  isSect,
  relics,
  type PersonalBest
} from '../game-config'
import type {
  Decision,
  Journey,
  PlayerReport,
  Preferences,
  Profile,
  ReportItem,
  Result,
  Stats
} from '../protocol'

type ProfileRow = PersonalBest & { bound: boolean; preferences: Preferences | null }

function readStats(row: unknown) {
  // 旧战绩读取时补齐新字段，保留原始 JSON。
  const { realm, ...p } = row as Stats & { realm?: Journey }
  const player: Stats = {
    ...p,
    sect: p.sect ?? defaultLoadout.sect,
    relic: p.relic ?? null,
    healing: p.healing ?? 0,
    reactions: p.reactions ?? [],
    skills: { ...p.skills, bloom: p.skills.bloom ?? 0 }
  }
  return { player, realm }
}

export function database(url: string) {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  return {
    async ping() {
      await client.$queryRaw`SELECT 1`
    },
    async track(run: Run) {
      await client.run.upsert({ where: { id: run.id }, create: run, update: run })
    },
    runs(since: Date) {
      return client.run.findMany({ where: { started: { gte: since } } })
    },
    async realmJourneys(ids: string[]) {
      // 一局的分层记录在每名队员的战绩中相同，只取一份，不加载个人数据。
      const rows = await client.$queryRaw<{ id: string; realm: Journey }[]>`
        SELECT DISTINCT ON ("battleId") "battleId" AS id, stats->'realm' AS realm
        FROM "Record"
        WHERE "battleId" = ANY(${ids}::text[]) AND jsonb_typeof(stats->'realm'->'floors') = 'array'
        ORDER BY "battleId", "playerId"`
      return new Map(rows.map(({ id, realm }) => [id, realm]))
    },
    async report(
      reporterId: string,
      { battle: battleId, target: targetId, reason }: PlayerReport
    ): Promise<'created' | 'duplicate' | 'invalid'> {
      if (reporterId === targetId) return 'invalid'
      const count = await client.record.count({
        where: { battleId, playerId: { in: [reporterId, targetId] } }
      })
      if (count !== 2) return 'invalid'
      const inserted = await client.report.createMany({
        data: { battleId, reporterId, targetId, reason },
        skipDuplicates: true
      })
      return inserted.count ? 'created' : 'duplicate'
    },
    pendingReports() {
      return client.report.count({ where: { decision: null } })
    },
    async reports(): Promise<ReportItem[]> {
      const include = { target: { select: { stats: true } } }
      const [open, recent] = await client.$transaction([
        client.report.findMany({ where: { decision: null }, orderBy: { created: 'asc' }, take: 30, include }),
        client.report.findMany({
          where: { decision: { not: null } },
          orderBy: { reviewed: 'desc' },
          take: 10,
          include
        })
      ])
      return [...open, ...recent].map((row) => {
        const { name, slot, kills, saves, left } = readStats(row.target.stats).player
        return {
          id: row.id,
          battle: row.battleId,
          target: row.targetId,
          reason: row.reason as PlayerReport['reason'],
          created: row.created.toISOString(),
          decision: row.decision as Decision | null,
          reviewed: row.reviewed?.toISOString() ?? null,
          name,
          slot,
          kills,
          saves,
          left: !!left
        }
      })
    },
    async review(id: string, decision: Decision) {
      const changed = await client.report.updateMany({
        where: { id, decision: null },
        data: { decision, reviewed: new Date() }
      })
      return changed.count === 1
    },
    async bind(playerId: string, keyHash: string, preferences?: Preferences) {
      // Promote the existing player in place. Neither a retry nor a competing key can move records.
      return client.$transaction(async (tx) => {
        await tx.cultivator.createMany({ data: { id: playerId, name: '云中客' }, skipDuplicates: true })
        await tx.account.createMany({ data: { playerId, keyHash, preferences }, skipDuplicates: true })
        const account = await tx.account.findUnique({ where: { playerId } })
        return account?.keyHash === keyHash
      })
    },
    async sync(playerId: string, preferences: Preferences) {
      await client.account.update({ where: { playerId }, data: { preferences }, select: { playerId: true } })
    },
    async resolveAccount(keyHash: string) {
      const account = await client.account.findUnique({ where: { keyHash }, select: { playerId: true } })
      return account?.playerId
    },
    async profile(id: string): Promise<Profile> {
      // Achievements are permanent facts over all committed records, independent of the history page size.
      const [best] = await client.$queryRaw<ProfileRow[]>`
        SELECT EXISTS(SELECT 1 FROM "Account" WHERE "playerId" = ${id}) AS bound,
          (SELECT preferences FROM "Account" WHERE "playerId" = ${id}) AS preferences,
          COALESCE(MAX((r.stats->>'lv')::int), 0) AS lv,
          COALESCE(MAX((r.stats->>'kills')::int), 0) AS kills,
          COALESCE(MAX((r.stats->>'saves')::int), 0) AS saves,
          COALESCE(MAX((r.stats->>'healing')::int), 0) AS healing,
          COALESCE(BOOL_OR(b.won), false) AS won
        FROM "Record" r JOIN "Battle" b ON b.id = r."battleId"
        WHERE r."playerId" = ${id} AND (r.stats->>'left') IS DISTINCT FROM 'true'`
      const profile: Profile = { bound: best.bound, achievements: earnedAchievements(best) }
      if (best.preferences) {
        const { name, sect, relic } = best.preferences
        if (typeof name === 'string' && name && isSect(sect))
          profile.preferences = {
            name,
            sect,
            relic: isRelic(relic) && profile.achievements.includes(relics[relic].requires) ? relic : null
          }
      }
      return profile
    },
    async save(r: Result) {
      await client.$transaction(async (tx) => {
        const { team, at, realm, ...battle } = r
        const inserted = await tx.battle.createMany({
          data: { ...battle, at: new Date(at) },
          skipDuplicates: true
        })
        if (!inserted.count) return
        for (const p of r.team)
          await tx.cultivator.upsert({
            where: { id: p.id },
            create: { id: p.id, name: p.name },
            update: { name: p.name }
          })
        await tx.record.createMany({
          data: team.map((p) => ({
            battleId: r.id,
            playerId: p.id,
            stats: { ...p, ...(realm && { realm }) }
          }))
        })
      })
    },
    async history(id: string): Promise<Result[]> {
      const rows = await client.battle.findMany({
        where: { records: { some: { playerId: id } } },
        include: { records: true },
        orderBy: { at: 'desc' },
        take: 20
      })
      return rows.map(({ records, at, ...r }) => {
        const entries = records.map((o) => readStats(o.stats))
        const realm = entries[0]?.realm
        return {
          ...r,
          at: at.toISOString(),
          ...(realm && { realm }),
          team: entries.map((o) => o.player).sort((a, b) => a.slot - b.slot)
        }
      })
    },
    close: () => client.$disconnect()
  }
}
