import { createHash, randomInt, randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { Server, type Socket } from 'socket.io'
import { Battle } from '../../../packages/game-core'
import { defaultLoadout, GRACE, RATE } from '../../../packages/game-config'
import type { Member, Notices, Reply, Requests, Result, Room } from '../../../packages/protocol'

interface Store {
  ping(): Promise<void>
  save(result: Result): Promise<void>
  history(id: string): Promise<Result[]>
}
type Peer = Socket<Requests, Notices>
type Session = Room & { game?: Battle }
type Client = { peer?: Peer; room?: Session; timer?: NodeJS.Timeout; lastInput?: number }
const cleanName = (v: unknown) =>
  typeof v === 'string'
    ? Array.from(v.replace(/[\p{Cc}\p{Cf}]/gu, '').trim())
        .slice(0, 10)
        .join('')
    : ''
export function service(store: Store, graceMs = GRACE * 1000) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', disableRequestLogging: true })
  const io = new Server<Requests, Notices>(app.server, {
    maxHttpBufferSize: 2048,
    pingInterval: 5000,
    pingTimeout: 6000
  })
  const clients = new Map<string, Client>()
  const rooms = new Map<string, Session>()
  const writes = new Set<Promise<void>>()
  app.get('/api/health', async () => {
    await store.ping()
    return { status: 'ok', version: '0.5.0' }
  })

  function broadcast(s: Session) {
    const { code, host, phase, members } = s
    for (const m of members) clients.get(m.id)?.peer?.emit('room:state', { code, host, phase, members })
  }
  function leave(c: Client, id: string) {
    const s = c.room
    if (!s) return
    c.room = undefined
    const p = s.game?.heroes.find((h) => h.id === id)
    if (p) {
      p.online = false
      p.departed = true
    }
    s.members = s.members.filter((m) => m.id !== id)
    if (s.host === id) s.host = s.members.find((m) => m.online)?.id ?? s.members[0]?.id
    if (!s.members.length) rooms.delete(s.code)
    else broadcast(s)
    c.peer?.emit('room:state', null)
  }
  function start(s: Session) {
    s.phase = 'play'
    s.game = new Battle(randomUUID(), s.members)
    broadcast(s)
  }
  function markOnline(s: Session, id: string, value: boolean) {
    const m = s.members.find((m) => m.id === id)!
    m.online = value
    if (!value) m.ready = false
    const hero = s.game?.heroes.find((h) => h.id === id)
    if (hero) {
      hero.online = value
      hero.dir = { x: 0, y: 0 }
    }
    if (!s.members.some((a) => a.id === s.host && a.online))
      s.host = s.members.find((a) => a.online)?.id ?? s.host
    broadcast(s)
  }
  function attach(c: Client, id: string, s: Session, name: string) {
    const slot = [0, 1, 2, 3].find((i) => s.members.every((m) => m.slot !== i))!
    s.members.push({ id, name, slot, ready: id === s.host, online: true, ...defaultLoadout })
    c.room = s
    broadcast(s)
  }
  io.use((sock, next) => {
    const secret = sock.handshake.auth?.key
    if (typeof secret !== 'string' || !/^[a-f0-9]{48}$/.test(secret)) return next(new Error('identity'))
    const id = createHash('sha256').update(secret).digest('hex').slice(0, 24)
    if (clients.get(id)?.peer) return next(new Error('occupied'))
    sock.data.id = id
    next()
  })
  io.on('connection', (sock) => {
    const id: string = sock.data.id
    const c: Client = clients.get(id) ?? {}
    clients.set(id, c)
    clearTimeout(c.timer)
    c.peer = sock
    sock.emit('welcome', id)
    if (c.room) {
      markOnline(c.room, id, true)
      if (c.room.game?.result) sock.emit('game:result', c.room.game.result)
    } else sock.emit('room:state', null)
    // Restrict commands per socket and require a reply callback on mutations.
    let window = Date.now(),
      events = 0
    sock.use(([event, ...args], next) => {
      if (Date.now() - window > 1000) {
        events = 0
        window = Date.now()
      }
      if (++events > 100) return
      const noPayload = ['room:leave', 'game:start', 'game:again', 'history'].includes(event)
      if (args.length !== (event === 'player:input' || noPayload ? 1 : 2)) return
      if (event !== 'player:input' && typeof args.at(-1) !== 'function') return
      next()
    })
    sock.on('room:create', (req, ack) => {
      const name = cleanName(req?.name)
      if (!name || c.room) return ack('请先输入道号并退出已有房间')
      let code: string
      do code = String(randomInt(100000, 1000000))
      while (rooms.has(code))
      const s: Session = { code, phase: 'lobby', host: id, members: [] }
      rooms.set(code, s)
      attach(c, id, s, name)
      if (req.solo === true) start(s)
      ack()
    })
    sock.on('room:join', (req, ack) => {
      const s = rooms.get(req?.code),
        name = cleanName(req?.name)
      if (!name || c.room) return ack('请先输入道号并退出已有房间')
      if (!s) return ack('未找到该房间，请确认房间码')
      if (s.phase !== 'lobby') return ack('对局已开始或正在结算')
      if (s.members.length >= 4) return ack('房间已满')
      attach(c, id, s, name)
      ack()
    })
    sock.on('room:leave', (ack: Reply) => {
      leave(c, id)
      ack()
    })
    sock.on('room:ready', (ready, ack) => {
      if (!c.room || c.room.phase !== 'lobby') return ack('不在准备阶段')
      c.room.members.find((m) => m.id === id)!.ready = ready === true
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
        s.phase = 'lobby'
        for (const m of s.members) m.ready = m.id === s.host
        broadcast(s)
      }
      ack()
    })
    sock.on('player:input', (dir) => {
      const game = c.room?.game,
        p = game?.heroes.find((h) => h.id === id)
      if (game && p && dir && p.online) {
        game.input(p, dir)
        c.lastInput = Date.now()
      }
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
        await Promise.all(writes)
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
  function tick() {
    for (const s of rooms.values()) {
      const g = s.game
      if (s.phase !== 'play' || !g) continue
      for (const p of g.heroes) {
        if (Date.now() - (clients.get(p.id)?.lastInput ?? 0) > 400) p.dir = { x: 0, y: 0 }
      }
      g.step()
      if (g.result) {
        s.phase = 'end'
        const result = g.result
        const write = store
          .save(result)
          .catch((err) => {
            app.log.error(err, 'battle save failed')
            for (const m of s.members) clients.get(m.id)?.peer?.emit('notice', '战绩保存失败')
          })
          .finally(() => writes.delete(write))
        writes.add(write)
        broadcast(s)
        for (const m of s.members) clients.get(m.id)?.peer?.emit('game:result', result)
      } else if (g.ticks % 2 === 0) {
        const shared = g.shared()
        for (const p of g.heroes)
          if (p.online && !p.departed)
            clients.get(p.id)?.peer?.volatile.emit('game:snapshot', g.frame(p, shared))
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
      clearInterval(timer)
      io.close()
      await app.close()
      await Promise.all(writes)
      for (const c of clients.values()) clearTimeout(c.timer)
    }
  }
}
