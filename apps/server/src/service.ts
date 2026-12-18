import { createHash, randomInt, randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { Server, type Socket } from 'socket.io'
import { Battle } from '../../../packages/game-core'
import { operations, type OperationsStore, type Settings } from './operations'
import {
  defaultSect,
  GRACE,
  isRelic,
  isSeed,
  isSect,
  RATE,
  relics,
  reportReasons,
  RULESET_VERSION,
  type GameMode,
  type Loadout
} from '../../../packages/game-config'
import type {
  Frame,
  Input,
  Notices,
  PollingInput,
  Preferences,
  Profile,
  Reply,
  Requests,
  Result,
  Room,
  RoomPreview,
  RoomSetup,
  Visibility
} from '../../../packages/protocol'

interface Store extends OperationsStore {
  ping(): Promise<void>
  save(result: Result): Promise<void>
  history(id: string): Promise<Result[]>
  profile(id: string): Promise<Profile>
  bind(id: string, hash: string, preferences?: Preferences): Promise<boolean>
  sync(id: string, preferences: Preferences): Promise<void>
  resolveAccount(hash: string): Promise<string | undefined>
}
type Identity = { id: string; profile: Profile }
type Peer = Socket<Requests, Notices, {}, Identity>
type Session = Room & {
  game?: Battle
  listing?: string
  run?: { started: Date; disconnected: Set<string> }
}
type Client = { peer?: Peer; room?: Session; timer?: NodeJS.Timeout; lastInput?: number; snapshot?: Frame }
const lobbyRequests = new Set([
  'room:create',
  'room:match',
  'room:join',
  'room:preview',
  'room:list',
  'room:loadout',
  'player:report',
  'account:sync'
])
const validKey = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{48}$/.test(v)
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const accountHash = (key: string) => digest('account:' + key)

function loadout({ sect = defaultSect, relic = null }: Partial<Loadout>, profile: Profile): Loadout | string {
  if (!isSect(sect)) return '请选择有效门派'
  if (relic !== null && (!isRelic(relic) || !profile.achievements.includes(relics[relic].requires)))
    return '法宝尚未解锁或无效'
  return { sect, relic }
}

const cleanName = (v: unknown) =>
  typeof v === 'string'
    ? Array.from(v.replace(/[\p{Cc}\p{Cf}]/gu, '').trim())
        .slice(0, 10)
        .join('')
    : ''

function preferences(req: Preferences, profile: Profile): Preferences | string {
  const name = cleanName(req?.name)
  if (!name || req.sect === undefined || req.relic === undefined) return '请确认道号、门派和法宝'
  const choice = loadout(req, profile)
  return typeof choice === 'string' ? choice : { name, ...choice }
}

function preview(s: Session): RoomPreview {
  const { mode, seed, members } = s
  return { mode, seed, hostName: members.find((m) => m.id === s.host)!.name, size: members.length }
}

function available(s: Session) {
  return s.phase === 'lobby' && s.members.length < 4 && s.members.every((m) => m.online)
}

export function service(store: Store, graceMs = GRACE * 1000, settings: Settings = { capacity: 4 }) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
    logController: new Fastify.LogController({ disableRequestLogging: true })
  })
  const io = new Server<Requests, Notices, {}, Identity>(app.server, {
    maxHttpBufferSize: 2048,
    // 怪物密集时快照高度重复。每包独立快速压缩，小包跳过，旧客户端可不协商此扩展。
    perMessageDeflate: {
      threshold: 2048,
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      zlibDeflateOptions: { level: 1 }
    },
    pingInterval: 5000,
    pingTimeout: 6000
  })
  const clients = new Map<string, Client>()
  const pollingInputs = new Map<string, (input: Input) => void>()
  const rooms = new Map<string, Session>()
  const occupied = () => [...rooms.values()].reduce((n, room) => n + room.members.length, 0)
  const full = () => occupied() >= settings.capacity
  const fullMessage = '服务器席位已满，请稍后再试'
  const ops = operations(app, store, settings, () => ({
    online: io.sockets.sockets.size,
    rooms: rooms.size,
    occupied: occupied(),
    active: new Set([...rooms.values()].flatMap((s) => (s.phase === 'play' && s.game ? [s.game.id] : [])))
  }))
  let stopping = false
  function recordRun(s: Session) {
    const { game, run } = s
    if (!game || !run) return
    const result = game.result
    const team = result && result.team.length > 1 ? result.team : []
    ops.track({
      id: game.id,
      started: run.started,
      realm: !!game.realm,
      sects: game.heroes.map((p) => p.sect),
      disconnected: run.disconnected.size,
      outcome: result ? (result.won ? 'won' : 'lost') : s.members.length ? 'playing' : 'abandoned',
      failure: result && !result.won ? result.reason : null,
      saves: team.reduce((n, p) => n + p.saves, 0),
      healing: team.reduce((n, p) => n + p.healing, 0),
      assists: team.flatMap((p) => p.reactions).reduce((n, r) => n + (r.assist ? r.count : 0), 0)
    })
  }
  let nextStream = 0
  // A reconnect must see its own committed binding and achievements. Unrelated rooms need not wait.
  const writes = new Map<string, Promise<void>>()
  function writeFor(ids: string[], commit: () => Promise<void>) {
    const prior = ids.flatMap((id) => writes.get(id) ?? [])
    const pending = (prior.length ? Promise.all(prior).then(commit) : commit()).finally(() => {
      for (const id of ids) if (writes.get(id) === pending) writes.delete(id)
    })
    for (const id of ids) writes.set(id, pending)
  }
  app.get('/api/health', async () => {
    await store.ping()
    return { status: 'ok', version: RULESET_VERSION }
  })
  // 仅补发已有连接的序号输入。HTTP 返回不代表该方向已生效，确认仍以快照为准。
  app.post<{ Body: PollingInput }>('/api/input', { bodyLimit: 2048 }, (req, reply) => {
    const receive = pollingInputs.get(req.body?.token)
    if (!receive) return reply.code(403).send()
    const input = req.body.input
    if (input?.seq === undefined) return reply.code(400).send()
    receive(input)
    return reply.code(204).send()
  })

  function publicRooms(mode: GameMode) {
    return [...rooms.values()]
      .filter((s): s is Session & { listing: string } => s.mode === mode && !!s.listing && available(s))
      .sort((a, b) => b.members.length - a.members.length)
  }
  function invitedRoom(invite: string) {
    if (typeof invite !== 'string' || !invite) return
    return [...rooms.values()].find((s) => s.invite === invite && available(s))
  }
  function broadcast(s: Session) {
    const { code, host, phase, members, mode, seed, visibility } = s
    // 大厅条目只在这一段公开招募期间有效，不能用旧条目加入转私或再战的房间。
    if (visibility === 'public' && available(s)) s.listing ??= randomUUID()
    else s.listing = undefined
    const state = { code, host, phase, members, mode, seed, visibility }
    for (const m of members) {
      const own = m.id === host && s.invite ? { ...state, invite: s.invite } : state
      clients.get(m.id)?.peer?.emit('room:state', own)
    }
  }
  function ensureHost(s: Session) {
    const host =
      s.members.find((m) => m.id === s.host && m.online) ?? s.members.find((m) => m.online) ?? s.members[0]
    if (!host) return
    if (s.host !== host.id || !host.online) {
      s.invite = undefined
      s.listing = undefined
    }
    s.host = host.id
    if (host.online && s.phase === 'lobby') host.ready = true
  }
  function leave(c: Client, id: string) {
    const s = c.room
    if (!s) return
    c.room = undefined
    c.snapshot = undefined
    const p = s.game?.heroes.find((h) => h.id === id)
    if (p) {
      s.game?.realm?.disconnect(id)
      p.online = false
      p.departed = true
    }
    s.members = s.members.filter((m) => m.id !== id)
    ensureHost(s)
    if (!s.members.length) {
      if (s.phase === 'play') recordRun(s)
      rooms.delete(s.code)
    } else broadcast(s)
    c.peer?.emit('room:state', null)
  }
  function resetPartyInputs(game: Battle) {
    for (const p of game.heroes) {
      if (p.departed) continue
      game.resetInput(p, ++nextStream)
      const c = clients.get(p.id)!
      c.lastInput = undefined
      c.snapshot = undefined
    }
  }
  function start(s: Session) {
    s.invite = undefined
    s.phase = 'play'
    const seed = s.mode === 'realm' ? (s.seed ?? randomInt(0x100000000)) : undefined
    s.game = new Battle(randomUUID(), s.members, undefined, seed)
    s.run = { started: new Date(), disconnected: new Set() }
    recordRun(s)
    resetPartyInputs(s.game)
    app.log.info(
      { battleId: s.game.id, version: RULESET_VERSION, players: s.members.length, mode: s.mode, seed },
      'battle started'
    )
    broadcast(s)
  }
  function markOnline(s: Session, id: string, value: boolean) {
    const m = s.members.find((m) => m.id === id)!
    m.online = value
    if (!value) m.ready = false
    if (!value && !stopping && s.phase === 'play' && s.run && !s.run.disconnected.has(id)) {
      s.run.disconnected.add(id)
      recordRun(s)
    }
    const hero = s.game?.heroes.find((h) => h.id === id)
    if (hero && s.game) {
      if (!value) s.game.realm?.disconnect(id)
      hero.online = value
      s.game.resetInput(hero, ++nextStream)
      clients.get(id)!.lastInput = undefined
    }
    ensureHost(s)
    broadcast(s)
  }
  io.use(async (sock, next) => {
    const { key, account } = sock.handshake.auth ?? {}
    try {
      let id: string | undefined
      if (account !== undefined) {
        if (!validKey(account) || key !== undefined) return next(new Error('account'))
        id = await store.resolveAccount(accountHash(account))
        if (!id) return next(new Error('account'))
      } else {
        if (!validKey(key)) return next(new Error('identity'))
        id = digest(key).slice(0, 24)
      }
      const active = clients.get(id)?.peer
      if (active) return next(new Error(active.data.profile.bound && !account ? 'bound' : 'occupied'))
      await writes.get(id)
      const profile = await store.profile(id)
      if (profile.bound && !account) return next(new Error('bound'))
      // Another connection may have claimed the same character while storage was busy.
      if (clients.get(id)?.peer) return next(new Error('occupied'))
      sock.data = { id, profile }
      next()
    } catch {
      next(new Error('unavailable'))
    }
  })
  io.on('connection', (sock) => {
    const { id } = sock.data
    const c: Client = clients.get(id) ?? {}
    clients.set(id, c)
    clearTimeout(c.timer)
    c.peer = sock
    let window = Date.now(),
      events = 0,
      lobbyEvents = 0
    function takeEvent() {
      if (Date.now() - window > 1000) {
        events = 0
        lobbyEvents = 0
        window = Date.now()
      }
      return ++events <= 100
    }
    function receiveInput(dir: Input) {
      const game = c.room?.game,
        p = game?.heroes.find((h) => h.id === id)
      if (c.peer === sock && game && !game.result && p?.online && dir && game.input(p, dir)) {
        // 已停步的序号继续用于拒绝旧包，直到下次起步或离开本局。
        c.lastInput = dir.seq !== undefined && !dir.x && !dir.y ? undefined : performance.now()
      }
    }
    const transport = sock.conn.transport
    if (transport.name === 'polling') {
      const token = randomUUID()
      pollingInputs.set(token, (input) => {
        if (takeEvent()) receiveInput(input)
      })
      // 新 GET 可写时，在 Engine.IO 刷出心跳或回调前附带最新快照，避免再空等一次往返。
      const flush = () => {
        const frame = c.snapshot
        c.snapshot = undefined
        if (frame && c.room?.phase === 'play') sock.volatile.emit('game:snapshot', frame)
      }
      const clear = () => {
        pollingInputs.delete(token)
        transport.off('ready', flush)
        sock.conn.off('upgrade', clear)
        sock.off('disconnect', clear)
        c.snapshot = undefined
      }
      transport.prependListener('ready', flush)
      sock.conn.once('upgrade', clear)
      sock.once('disconnect', clear)
      sock.emit('welcome', id, token)
    } else sock.emit('welcome', id)
    sock.emit('profile', sock.data.profile)
    if (c.room) {
      markOnline(c.room, id, true)
      if (c.room.game?.result) sock.emit('game:result', c.room.game.result)
    } else sock.emit('room:state', null)
    // Restrict commands per socket and require a reply callback on mutations.
    sock.use(([event, ...args], next) => {
      if (!takeEvent()) return
      const noPayload = ['room:leave', 'game:start', 'game:again', 'history'].includes(event)
      if (args.length !== (event === 'player:input' || noPayload ? 1 : 2)) return
      const ack = args.at(-1)
      if (event !== 'player:input' && typeof ack !== 'function') return
      if (lobbyRequests.has(event) && ++lobbyEvents > 10) {
        if (event === 'room:list') ack([])
        else if (event === 'room:preview') ack(null)
        else ack('操作过于频繁，请稍后再试')
        return
      }
      next()
    })
    let binding = false
    sock.on('account:bind', (req, ack) => {
      if (c.room || binding) return ack('请返回主菜单后再绑定')
      if (!validKey(req?.key)) return ack('账号密钥格式无效')
      const initial =
        req.preferences === undefined ? undefined : preferences(req.preferences, sock.data.profile)
      if (typeof initial === 'string') return ack(initial)
      binding = true
      writeFor([id], async () => {
        try {
          if (!(await store.bind(id, accountHash(req.key), initial)))
            return ack('账号已绑定，无法更换密钥')
          if (!sock.data.profile.bound) {
            sock.data.profile.bound = true
            if (initial) sock.data.profile.preferences = initial
          }
          sock.emit('profile', sock.data.profile)
          ack()
        } catch {
          ack('账号绑定失败，请重试')
        } finally {
          binding = false
        }
      })
    })
    function sync({ name, sect, relic }: Preferences, ack?: Reply) {
      if (!sock.data.profile.bound) return
      const value = { name, sect, relic }
      writeFor([id], async () => {
        const saved = sock.data.profile.preferences
        if (saved?.name === name && saved.sect === sect && saved.relic === relic) return ack?.()
        try {
          await store.sync(id, value)
          sock.data.profile.preferences = value
          sock.emit('profile', sock.data.profile)
          ack?.()
        } catch {
          const message = '道号和配装同步失败，请在修行账号中重试'
          if (ack) ack(message)
          else sock.emit('notice', message)
        }
      })
    }
    sock.on('account:sync', (req, ack) => {
      if (c.room || binding || !sock.data.profile.bound) return ack('请在主菜单登录账号后再同步')
      const next = preferences(req, sock.data.profile)
      if (typeof next === 'string') return ack(next)
      sync(next, ack)
    })
    function attach(s: Session, name: string, choice: Loadout) {
      const slot = [0, 1, 2, 3].find((i) => s.members.every((m) => m.slot !== i))!
      s.members.push({ id, name, slot, ready: id === s.host, online: true, ...choice })
      c.room = s
      broadcast(s)
      sync({ name, ...choice })
    }
    function createOrMatch(req: RoomSetup, action: Visibility | 'solo' | 'match', ack: Reply) {
      const name = cleanName(req?.name)
      if (!name || c.room || binding) return ack('请先输入道号并退出已有房间')
      const { mode = 'quick', seed } = req
      if (mode !== 'quick' && mode !== 'realm') return ack('请选择有效模式')
      if (seed !== undefined && (mode !== 'realm' || !isSeed(seed))) return ack('秘境种子无效')
      const choice = loadout(req, sock.data.profile)
      if (typeof choice === 'string') return ack(choice)
      if (full()) return ack(fullMessage)
      if (action === 'match') {
        const target = publicRooms(mode).find((s) => s.seed === seed)
        if (target) {
          attach(target, name, choice)
          return ack()
        }
      }
      let code: string
      do code = String(randomInt(100000, 1000000))
      while (rooms.has(code))
      const visibility = action === 'match' || action === 'public' ? 'public' : 'private'
      const s: Session = { code, phase: 'lobby', host: id, members: [], mode, seed, visibility }
      rooms.set(code, s)
      attach(s, name, choice)
      if (action === 'solo') start(s)
      ack()
    }
    sock.on('room:create', (req, ack) => {
      const { visibility = 'private', solo = false } = req ?? {}
      if (visibility !== 'private' && visibility !== 'public') return ack('请选择房间可见范围')
      if (typeof solo !== 'boolean' || (solo && visibility !== 'private'))
        return ack('单人修炼仅限私人房间')
      createOrMatch(req, solo ? 'solo' : visibility, ack)
    })
    sock.on('room:match', (req, ack) => createOrMatch(req, 'match', ack))
    sock.on('room:list', (mode, ack) => {
      if (c.room || (mode !== 'quick' && mode !== 'realm')) return ack([])
      ack(publicRooms(mode).map((s) => ({ ...preview(s), listing: s.listing })))
    })
    sock.on('room:visibility', (visibility, ack) => {
      const s = c.room
      if (!s || s.phase !== 'lobby' || s.host !== id) return ack('仅房主可在准备阶段切换房间')
      if (visibility !== 'public' && visibility !== 'private') return ack('请选择房间可见范围')
      s.visibility = visibility
      broadcast(s)
      ack()
    })
    sock.on('room:invite', (enabled, ack) => {
      const s = c.room
      if (!s || s.phase !== 'lobby' || s.host !== id) return ack('仅房主可在准备阶段管理邀请')
      if (typeof enabled !== 'boolean') return ack('邀请设置无效')
      if (enabled && !available(s)) return ack('房间已满或有道友正在重连')
      s.invite = enabled ? randomUUID() : undefined
      broadcast(s)
      ack()
    })
    sock.on('room:preview', (invite, ack) => {
      const s = invitedRoom(invite)
      ack(s ? preview(s) : null)
    })
    sock.on('room:join', (req, ack) => {
      const name = cleanName(req?.name)
      if (!name || c.room || binding) return ack('请先输入道号并退出已有房间')
      if (['code', 'invite', 'listing'].filter((key) => Object.hasOwn(req, key)).length !== 1)
        return ack('请选择一种入房方式')
      let s: Session | undefined
      if ('listing' in req) {
        s = [...rooms.values()].find((r) => r.listing && r.listing === req.listing && available(r))
        if (!s) return ack('房间已停止招募，请刷新大厅')
      } else if ('invite' in req) {
        s = invitedRoom(req.invite)
        if (!s) return ack('邀请已失效或房间暂不可加入')
      } else {
        s = rooms.get(req.code)
        if (!s) return ack('未找到该房间，请确认房间码')
      }
      if (s.phase !== 'lobby') return ack('对局已开始或正在结算')
      if (s.members.length >= 4) return ack('房间已满')
      if (full()) return ack(fullMessage)
      const choice = loadout(req, sock.data.profile)
      if (typeof choice === 'string') return ack(choice)
      attach(s, name, choice)
      ack()
    })
    sock.on('room:loadout', (req, ack) => {
      const s = c.room
      if (!s || s.phase !== 'lobby') return ack('仅准备阶段可以更换门派和法宝')
      if (!req || req.sect === undefined || req.relic === undefined) return ack('请确认门派和法宝')
      const choice = loadout(req, sock.data.profile)
      if (typeof choice === 'string') return ack(choice)
      const m = s.members.find((m) => m.id === id)!
      if (m.sect !== choice.sect || m.relic !== choice.relic) {
        Object.assign(m, choice)
        m.ready = s.host === id
        broadcast(s)
        sync(m)
      }
      ack()
    })
    sock.on('room:leave', (ack: Reply) => {
      leave(c, id)
      ack()
    })
    sock.on('room:ready', (ready, ack) => {
      if (!c.room || c.room.phase !== 'lobby') return ack('不在准备阶段')
      c.room.members.find((m) => m.id === id)!.ready = c.room.host === id || ready === true
      broadcast(c.room)
      ack()
    })
    sock.on('game:start', (ack) => {
      const s = c.room
      if (!s || s.phase !== 'lobby' || s.host !== id) return ack('仅房主可开始')
      if (s.members.some((m) => !m.ready || !m.online)) return ack('请等待全员准备')
      start(s)
      ack()
    })
    sock.on('game:again', (ack) => {
      const s = c.room
      if (!s || s.phase !== 'end' || s.host !== id) return ack('请等待房主重新组队')
      if (s.members.length === 1) start(s)
      else {
        s.game = undefined
        s.run = undefined
        s.phase = 'lobby'
        for (const m of s.members) m.ready = m.id === s.host
        broadcast(s)
      }
      ack()
    })
    sock.on('player:input', receiveInput)
    let reporting = false
    sock.on('player:report', async (req, ack) => {
      if (
        typeof req?.battle !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(req.battle) ||
        typeof req.target !== 'string' ||
        !/^[a-f0-9]{24}$/.test(req.target) ||
        req.target === id ||
        typeof req.reason !== 'string' ||
        !Object.hasOwn(reportReasons, req.reason)
      ) return ack('请选择同局道友和有效的举报原因')
      if (reporting) return ack('举报正在提交')
      reporting = true
      try {
        await writes.get(id)
        const status = await store.report(id, req)
        if (status === 'invalid') return ack('仅能举报已保存战绩中的同局道友')
        if (status === 'duplicate') return ack('本局已举报过该道友')
        ack()
      } catch {
        ops.storageError('report')
        ack('举报未保存，请稍后重试')
      } finally {
        reporting = false
      }
    })
    sock.on('route:vote', (req, ack) => {
      const game = c.room?.game
      const p = game?.heroes.find((h) => h.id === id)
      if (!game || !p || !game.vote(p, req)) return ack('投票已结束、已投票或路线无效')
      ack()
    })
    sock.on('skill:choose', (req, ack) => {
      const game = c.room?.game,
        p = game?.heroes.find((h) => h.id === id)
      if (!game || !p || game.result || !req || !game.select(p, req.art, req.ticket))
        return ack('此功法暂不可选')
      ack()
    })
    sock.on('history', async (ack) => {
      try {
        await writes.get(id)
        ack(await store.history(id))
      } catch (e) {
        app.log.error(e)
        sock.emit('notice', '战绩暂时无法读取')
        ack([])
      }
    })
    sock.on('disconnect', () => {
      if (c.peer !== sock) return
      c.peer = undefined
      if (c.room) markOnline(c.room, id, false)
      c.timer = setTimeout(() => {
        leave(c, id)
        clients.delete(id)
      }, graceMs)
      c.timer.unref()
    })
  })
  async function refreshProfile(id: string) {
    const peer = clients.get(id)?.peer
    if (!peer) return
    try {
      const { achievements } = await store.profile(id)
      if (clients.get(id)?.peer !== peer) return
      peer.data.profile.achievements = achievements
      peer.emit('profile', peer.data.profile)
    } catch (err) {
      app.log.error(err, 'profile refresh failed')
      peer.emit('notice', '战绩已保存，成就将在重连后更新')
    }
  }
  function tick() {
    const now = performance.now()
    for (const s of rooms.values()) {
      const g = s.game
      if (s.phase !== 'play' || !g) continue
      for (const p of g.heroes) {
        if (!p.online || p.departed) continue
        const c = clients.get(p.id)
        if (c?.lastInput !== undefined && now - c.lastInput > 400) {
          // 换流后，断流期间积压的移动包不能重新启动角色。
          g.resetInput(p, ++nextStream)
          c.lastInput = undefined
          c.snapshot = undefined
        }
      }
      const previous = g.realm?.node
      g.step(s.host)
      // 换场后旧方向和长轮询缓存都应失效，防止投票结束时继续移动。
      if (previous && !g.realm?.node) resetPartyInputs(g)
      if (g.result) {
        s.phase = 'end'
        const result = g.result
        recordRun(s)
        app.log.info(
          {
            battleId: result.id,
            version: RULESET_VERSION,
            won: result.won,
            seconds: result.seconds,
            ...(result.realm && { sects: result.team.map((p) => p.sect), floors: result.realm.floors })
          },
          'battle ended'
        )
        writeFor(
          result.team.map((p) => p.id),
          async () => {
            try {
              await store.save(result)
            } catch {
              ops.storageError('battle')
              for (const m of s.members) clients.get(m.id)?.peer?.emit('notice', '战绩保存失败')
              return
            }
            await Promise.all(result.team.filter((p) => !p.left).map((p) => refreshProfile(p.id)))
          }
        )
        broadcast(s)
        for (const m of s.members) clients.get(m.id)?.peer?.emit('game:result', result)
      } else if (g.ticks % 2 === 0) {
        const shared = g.shared()
        for (const p of g.heroes) {
          if (!p.online || p.departed) continue
          const c = clients.get(p.id)
          if (!c?.peer) continue
          const transport = c.peer.conn.transport
          if (transport.writable) c.peer.volatile.emit('game:snapshot', g.frame(p, shared))
          else if (transport.name === 'polling') {
            // 等待下一次 GET 时，下一逻辑步可能向原数组追加预警和候选项。
            const frame = g.frame(p, shared)
            c.snapshot = { ...frame, zones: frame.zones.slice(), options: frame.options.slice() }
          }
        }
      }
    }
  }
  let next = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    for (let i = 0; i < 4 && now >= next; i++) {
      tick()
      next += 1000 / RATE
    }
    if (next < now - 150) next = now
  }, 10)
  return {
    app,
    rooms,
    tick,
    async close() {
      stopping = true
      clearInterval(timer)
      io.close()
      await app.close()
      await Promise.all(writes.values())
      await ops.close()
      for (const c of clients.values()) clearTimeout(c.timer)
    }
  }
}
