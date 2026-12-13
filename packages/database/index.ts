import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import type { Result, Stats } from '../protocol'

export function database(url: string) {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  return {
    async ping() {
      await client.$queryRaw`SELECT 1`
    },
    async save(r: Result) {
      await client.$transaction(async (tx) => {
        for (const p of r.team)
          await tx.cultivator.upsert({
            where: { id: p.id },
            create: { id: p.id, name: p.name },
            update: { name: p.name }
          })
        await tx.battle.upsert({
          where: { id: r.id },
          update: {},
          create: {
            id: r.id,
            at: new Date(r.at),
            won: r.won,
            reason: r.reason,
            seconds: r.seconds,
            records: { create: r.team.map((p) => ({ playerId: p.id, stats: { ...p } })) }
          }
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
      return rows.map(({ records, at, ...r }) => ({
        ...r,
        at: at.toISOString(),
        team: records.map((o) => o.stats as unknown as Stats)
      }))
    },
    close: () => client.$disconnect()
  }
}
