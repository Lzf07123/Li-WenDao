import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Run } from '@prisma/client'
import { isSect, RULESET_VERSION } from '../../../packages/game-config'
import { summarizeRealms, type RealmSample } from '../../../packages/game-core/realm-stats'
import type {
  Dashboard,
  Decision,
  Journey,
  Metrics,
  PlayerReport,
  RealmComparison,
  ReportItem
} from '../../../packages/protocol'

export interface OperationsStore {
  track(run: Run): Promise<void>
  runs(since: Date): Promise<Run[]>
  realmJourneys(ids: string[]): Promise<Map<string, Journey>>
  report(id: string, report: PlayerReport): Promise<'invalid' | 'duplicate' | 'created'>
  pendingReports(): Promise<number>
  reports(): Promise<ReportItem[]>
  review(id: string, decision: Decision): Promise<boolean>
}

export type Settings = { capacity: number; token?: string }
type Live = Pick<Dashboard, 'online' | 'rooms' | 'occupied'> & { active: Set<string> }

function emptyMetrics(): Metrics {
  return {
    started: 0,
    playing: 0,
    settled: 0,
    won: 0,
    abandoned: 0,
    interrupted: 0,
    players: 0,
    disconnected: 0,
    sects: { shushan: 0, longhu: 0, baihua: 0 },
    saves: 0,
    healing: 0,
    assists: 0,
    failures: {}
  }
}

function summarize(runs: Run[], active: Set<string>) {
  const metrics = { all: emptyMetrics(), quick: emptyMetrics(), realm: emptyMetrics() }
  for (const run of runs) {
    for (const m of [metrics.all, run.realm ? metrics.realm : metrics.quick]) {
      m.started++
      m.players += run.sects.length
      m.disconnected += run.disconnected
      for (const sect of run.sects) if (isSect(sect)) m.sects[sect]++
      if (run.outcome === 'playing') {
        // 单进程重启后，未收到终局写入的旧局不再处于进行中。
        if (active.has(run.id)) m.playing++
        else m.interrupted++
      } else if (run.outcome === 'abandoned') m.abandoned++
      else {
        m.settled++
        if (run.outcome === 'won') m.won++
        if (run.failure) m.failures[run.failure] = (m.failures[run.failure] ?? 0) + 1
        m.saves += run.saves
        m.healing += run.healing
        m.assists += run.assists
      }
    }
  }
  return metrics
}

async function compareRealms(store: OperationsStore, runs: Run[]): Promise<RealmComparison> {
  const settled = runs.filter((r) => r.realm && (r.outcome === 'won' || r.outcome === 'lost'))
  const seed7 = { runs: 0, cleared: 0, fellBefore: 0, fellDuring: 0 }
  const seed42 = { runs: 0, timeouts: 0 }
  const samples: RealmSample[] = []
  if (!settled.length) return { groups: [], longhu: { seed7, seed42 } }
  const journeys = await store.realmJourneys(settled.map((r) => r.id))
  for (const run of settled) {
    const realm = journeys.get(run.id)
    if (!realm?.floors || !run.sects.length || !run.sects.every(isSect)) continue
    const key = run.sects.length === 1 ? run.sects[0] : 'party'
    samples.push({ key, floors: realm.floors, won: run.outcome === 'won' })
    if (key !== 'longhu') continue
    if (realm.seed === 7) {
      seed7.runs++
      const first = realm.floors[0]?.guardian
      if (first?.cleared) seed7.cleared++
      else if (run.failure === '全队倒下') {
        if (first) seed7.fellDuring++
        else seed7.fellBefore++
      }
    } else if (realm.seed === 42) {
      seed42.runs++
      if (run.failure === '守关时限已至') seed42.timeouts++
    }
  }
  return { groups: summarizeRealms(samples), longhu: { seed7, seed42 } }
}

const hash = (value: string) => createHash('sha256').update(value).digest()

export function operations(
  app: FastifyInstance,
  store: OperationsStore,
  { capacity, token }: Settings,
  live: () => Live
) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw Error('MAX_PLAYERS 必须是正整数')
  const expected = token && /^[!-~]{32,128}$/.test(token) ? hash('Bearer ' + token) : null
  if (token && !expected) app.log.warn('管理凭据格式无效，后台已锁定')
  const writes = new Map<string, Promise<void>>()
  let lastError = -Infinity
  function storageError(action: string) {
    lastError = Date.now()
    app.log.error({ action }, '运营告警 · 数据写入失败')
  }
  function track(run: Run) {
    // 每局按事件顺序落库。运营写入不阻塞战斗或战绩事务。
    const pending = (writes.get(run.id) ?? Promise.resolve())
      .then(() => store.track(run))
      .catch(() => storageError('run'))
      .finally(() => {
        if (writes.get(run.id) === pending) writes.delete(run.id)
      })
    writes.set(run.id, pending)
  }

  async function overview() {
    const now = Date.now()
    const { active, ...state } = live()
    // 查询期间房间可能结算或销毁。仍在写入的终局暂按进行中展示。
    for (const id of writes.keys()) active.add(id)
    const [runs, pending] = await Promise.all([
      store.runs(new Date(now - 86400000)),
      store.pendingReports()
    ])
    for (const id of live().active) active.add(id)
    const metrics = summarize(runs, active)
    const alerts: string[] = []
    if (state.occupied >= capacity * 0.8) alerts.push('席位使用率已达 80%，请留意剩余容量')
    if (pending >= 5) alerts.push('至少 5 条举报待处理')
    if (now - lastError < 600000) alerts.push('近 10 分钟发生数据写入失败，请检查数据库')
    for (const mode of ['quick', 'realm'] as const) {
      const m = metrics[mode]
      const closed = m.started - m.playing
      const label = mode === 'quick' ? '快速渡劫' : '秘境寻仙'
      if (closed >= 10 && m.settled < closed * 0.8) alerts.push(label + '完局率低于 80%')
      if (m.players >= 10 && m.disconnected >= m.players * 0.2) alerts.push(label + '掉线率已达 20%')
      if (m.interrupted) alerts.push(label + '存在中断或终局未记录的对局')
    }
    const summary = {
      ...state,
      capacity,
      metrics,
      pending,
      alerts,
      at: new Date(now).toISOString(),
      version: RULESET_VERSION
    }
    return { summary, runs }
  }

  // 即使无人打开后台也输出告警，持续故障仅在状态变化时记录。
  let previous: string[] = []
  let checking: Promise<void> | undefined
  async function monitor() {
    let alerts: string[]
    try {
      alerts = (await overview()).summary.alerts
    } catch {
      alerts = [...new Set([...previous, '运营统计读取失败，请检查数据库'])]
    }
    for (const alert of alerts) if (!previous.includes(alert)) app.log.warn({ alert }, '运营告警')
    for (const alert of previous) if (!alerts.includes(alert)) app.log.info({ alert }, '告警解除')
    previous = alerts
  }
  const timer = setInterval(() => {
    checking ??= monitor().finally(() => (checking = undefined))
  }, 30000)
  timer.unref()

  app.register(async (admin) => {
    admin.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      if (!expected) return reply.code(503).send({ error: '后台未启用' })
      if (!timingSafeEqual(expected, hash(req.headers.authorization ?? '')))
        return reply.code(401).send({ error: '管理凭据无效' })
    })
    admin.get('/api/admin/overview', async (_, reply) => {
      try {
        const [{ summary, runs }, reports] = await Promise.all([overview(), store.reports()])
        const realmStats = await compareRealms(store, runs)
        return { ...summary, reports, realmStats } satisfies Dashboard
      } catch {
        return reply.code(503).send({ error: '运营数据暂不可用，请检查数据库' })
      }
    })
    admin.post<{ Params: { id: string }; Body: { decision: Decision } }>(
      '/api/admin/reports/:id',
      { bodyLimit: 512 },
      async (req, reply) => {
        const { id } = req.params
        const decision = req.body?.decision
        if (!/^[a-f0-9-]{36}$/.test(id) || (decision !== 'confirmed' && decision !== 'dismissed'))
          return reply.code(400).send({ error: '处理参数无效' })
        try {
          if (!(await store.review(id, decision)))
            return reply.code(409).send({ error: '举报不存在或已处理，请刷新' })
          app.log.info({ reportId: id, decision }, '举报已处理')
          return reply.code(204).send()
        } catch {
          storageError('review')
          return reply.code(503).send({ error: '处理失败，请稍后重试' })
        }
      }
    )
  })
  return {
    track,
    storageError,
    async close() {
      clearInterval(timer)
      await Promise.all([checking, ...writes.values()])
    }
  }
}
