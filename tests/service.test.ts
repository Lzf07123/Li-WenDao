import { randomBytes } from 'node:crypto'
import { io, type Socket } from 'socket.io-client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { service } from '../apps/server/src/service'
import { RATE } from '../packages/game-config'
import type { Notices, Profile, Result } from '../packages/protocol'
function once<E extends keyof Notices>(s: Socket, event: E) {
  return new Promise<Parameters<Notices[E]>>((resolve) => {
    s.once(event as string, (...args) => resolve(args as Parameters<Notices[E]>))
  })
}
let api: ReturnType<typeof service>, url: string
const clients: Socket[] = []
const records: Result[] = []
const profiles = new Map<string, Profile>()
const accounts = new Map<string, string>()
const beforeBind = vi.fn(async () => {})
const beforeSync = vi.fn(async () => {})
beforeEach(async () => {
  records.length = 0
  profiles.clear()
  accounts.clear()
  beforeBind.mockReset()
  beforeSync.mockReset()
  api = service(
    {
      ping: async () => {},
      save: async (r) => {
        records.push(r)
      },
      history: async (id) => records.filter((r) => r.team.some((p) => p.id === id)),
      profile: async (id) => structuredClone(profiles.get(id) ?? { bound: false, achievements: [] }),
      resolveAccount: async (hash) => accounts.get(hash),
      bind: async (id, hash, preferences) => {
        await beforeBind()
        if (accounts.has(hash)) return accounts.get(hash) === id
        if (profiles.get(id)?.bound) return false
        accounts.set(hash, id)
        profiles.set(id, { bound: true, achievements: profiles.get(id)?.achievements ?? [], preferences })
        return true
      },
      sync: async (id, preferences) => {
        await beforeSync()
        profiles.get(id)!.preferences = structuredClone(preferences)
      }
    },
    350
  )
  url = await api.app.listen({ host: '127.0.0.1', port: 0 })
})
afterEach(async () => {
  clients.splice(0).forEach((s) => s.close())
  await api.close()
})
function connect(auth: Record<string, string>) {
  const s = io(url, { auth, forceNew: true, transports: ['websocket'] })
  clients.push(s)
  return s
}
async function guest(key = randomBytes(24).toString('hex')) {
  const s = connect({ key })
  const [id] = await once(s, 'welcome')
  return {
    s,
    id,
    key,
    send: (event: string, ...payload: unknown[]) => s.timeout(2000).emitWithAck(event, ...payload)
  }
}
it('isolates rooms, enforces capacity, ownership, readiness and in-game restrictions', async () => {
  const [a, b, c, d, e, f] = await Promise.all(Array.from({ length: 6 }, () => guest()))
  await a.send('room:create', { name: '云' })
  const room = [...api.rooms.values()][0]
  const req = { name: '竹', code: room.code }
  expect(room.code).toMatch(/^\d{6}$/)
  await b.send('room:join', req)
  expect(await a.send('game:start')).toBeTruthy()
  for (const peer of [c, d]) await peer.send('room:join', req)
  expect(await e.send('room:join', req)).toBeTruthy()
  for (const peer of [b, c, d]) await peer.send('room:ready', true)
  expect(await b.send('game:start')).toBeTruthy()
  expect(await a.send('game:start')).toBeUndefined()
  expect(await f.send('room:join', req)).toBeTruthy()
  await e.send('room:create', { name: '风', solo: true })
  expect(api.rooms.size).toBe(2)
  const [frame] = await once(e.s, 'game:snapshot')
  expect(frame.players.map((p: { id: string }) => p.id)).toEqual([e.id])
  for (const p of room.game!.heroes) p.hp = 0
  api.tick()
  api.tick()
  expect(records).toHaveLength(1)
  expect((await a.send('history'))[0].team).toHaveLength(4)
  await a.send('game:again')
  expect(room.phase).toBe('lobby')
  expect(room.members.filter((m) => m.ready)).toHaveLength(1)
  await a.send('room:leave')
  expect(room.host).toBe(b.id)
  expect(room.members[0].ready).toBe(true)
})
it('默认私房，公开摘要不含房间码或成员标识，撤下招募后旧条目不能再加入', async () => {
  const [host, visitor, other] = await Promise.all([guest(), guest(), guest()])
  expect(await host.send('room:create', { name: '云', visibility: 'friends' })).toBeTruthy()
  expect(await host.send('room:create', { name: '云', solo: true, visibility: 'public' })).toBeTruthy()
  await host.send('room:create', { name: '云' })
  const room = [...api.rooms.values()][0]
  expect(room.visibility).toBe('private')
  expect(await visitor.send('room:list', 'quick')).toEqual([])
  expect(await visitor.send('room:join', { name: '风', listing: null })).toBeTruthy()
  await host.send('room:visibility', 'public')
  const [entry] = await visitor.send('room:list', 'quick')
  expect(entry).toEqual({ hostName: '云', size: 1, mode: 'quick', listing: expect.any(String) })
  expect(await visitor.send('room:list', 'realm')).toEqual([])
  const join = { name: '风', listing: entry.listing }
  expect(await visitor.send('room:join', { ...join, code: room.code })).toBeTruthy()
  await host.send('room:visibility', 'private')
  expect(await visitor.send('room:join', join)).toBeTruthy()
  await host.send('room:visibility', 'public')
  expect(await visitor.send('room:join', join)).toBeTruthy()
  const [current] = await visitor.send('room:list', 'quick')
  expect(await visitor.send('room:join', { ...join, listing: current.listing })).toBeUndefined()
  expect(await visitor.send('room:visibility', 'private')).toBeTruthy()
  expect(await visitor.send('room:invite', true)).toBeTruthy()
  expect(await host.send('game:start')).toBeTruthy()
  await visitor.send('room:ready', true)
  await host.send('game:start')
  expect(await other.send('room:list', 'quick')).toEqual([])
  expect(await host.send('room:visibility', 'private')).toBeTruthy()
  room.game!.heroes.forEach((p) => (p.hp = 0))
  api.tick()
  expect(await other.send('room:list', 'quick')).toEqual([])
  await host.send('game:again')
  expect(await other.send('room:join', { ...join, listing: current.listing })).toBeTruthy()
  expect(await other.send('room:list', 'quick')).toMatchObject([{ size: 2 }])
})

it('匹配按模式和种子补齐人数最多的公开房间，同时争抢最后一席不会超员', async () => {
  const [a, b, c, d, e, f, g, h] = await Promise.all(Array.from({ length: 8 }, () => guest()))
  const setup = { name: '云', mode: 'realm', seed: 0, sect: 'longhu' }
  await a.send('room:create', setup)
  await b.send('room:create', { ...setup, visibility: 'public' })
  await c.send('room:create', { ...setup, visibility: 'public' })
  const [privateRoom, first, second] = [...api.rooms.values()]
  await d.send('room:join', { name: '风', code: second.code })
  expect(await e.send('room:match', { ...setup, relic: 'jade' })).toBeTruthy()
  expect(await e.send('room:match', { ...setup, mode: 'quick' })).toBeTruthy()
  expect(await e.send('room:match', setup)).toBeUndefined()
  expect(second.members[2]).toMatchObject({ id: e.id, sect: 'longhu', ready: false })
  expect(await e.send('room:match', setup)).toBeTruthy()
  await Promise.all([f.send('room:match', setup), g.send('room:match', setup)])
  expect(privateRoom.members).toHaveLength(1)
  expect(second.members).toHaveLength(4)
  expect(first.members).toHaveLength(2)
  expect(await h.send('room:list', 'realm')).toMatchObject([{ size: 2, seed: 0 }])
  expect(await h.send('room:match', { mode: 'realm', name: '月' })).toBeUndefined()
  const random = [...api.rooms.values()][3]
  expect(random).toMatchObject({ host: h.id, visibility: 'public', mode: 'realm', phase: 'lobby' })
  expect(random.seed).toBeUndefined()
})

it('好友邀请仅房主可见，预览不占位，撤销、房主掉线和开局会使链接失效', async () => {
  const [a, b, c] = await Promise.all([guest(), guest(), guest()])
  await a.send('room:create', { name: '月', mode: 'realm', seed: 7 })
  const room = [...api.rooms.values()][0]
  expect(await c.send('room:preview', null)).toBeNull()
  expect(await c.send('room:join', { name: '云', invite: '' })).toBeTruthy()
  const created = once(a.s, 'room:state')
  await a.send('room:invite', true)
  const invite = (await created)[0]!.invite!
  expect(await b.send('room:preview', invite)).toEqual({ hostName: '月', mode: 'realm', seed: 7, size: 1 })
  expect(room.members).toHaveLength(1)
  await a.send('room:invite', false)
  expect(await b.send('room:join', { name: '云', invite })).toBeTruthy()
  await a.send('room:invite', true)
  const fresh = room.invite
  const joining = once(b.s, 'room:state')
  expect(await b.send('room:join', { name: '云', invite: fresh, relic: 'jade' })).toBeTruthy()
  expect(await b.send('room:join', { name: '云', invite: fresh })).toBeUndefined()
  expect((await joining)[0]).not.toHaveProperty('invite')
  await a.send('room:visibility', 'public')
  a.s.close()
  await vi.waitFor(() => expect(room.host).toBe(b.id))
  expect(await c.send('room:list', 'realm')).toEqual([])
  const back = await guest(a.key)
  expect(await c.send('room:preview', fresh)).toBeNull()
  expect(await c.send('room:list', 'realm')).toMatchObject([{ hostName: '云', size: 2 }])
  await b.send('room:invite', true)
  const last = room.invite
  await back.send('room:ready', true)
  await b.send('game:start')
  expect(room.invite).toBeUndefined()
  expect(await c.send('room:join', { name: '星', invite: last })).toBeTruthy()
})

it('秘境校验模式和种子，房主掉线撤票并移交裁决，重连和再战隔离旧票', async () => {
  const [a, b, c, other] = await Promise.all([guest(), guest(), guest(), guest()])
  for (const seed of [-1, 1.5, '1', null, 4294967296])
    expect(await a.send('room:create', { name: '云', mode: 'realm', seed })).toBeTruthy()
  expect(await a.send('room:create', { name: '云', mode: 'invalid' })).toBeTruthy()
  expect(await a.send('room:create', { name: '云', seed: 0 })).toBeTruthy()
  const created = once(a.s, 'room:state')
  await a.send('room:create', { name: '云', mode: 'realm', seed: 2026 })
  const [state] = await created
  expect(state).toMatchObject({ mode: 'realm', seed: 2026 })
  const room = api.rooms.get(state!.code)!
  for (const peer of [b, c]) {
    await peer.send('room:join', { code: room.code, name: '竹' })
    await peer.send('room:ready', true)
  }
  await a.send('game:start')
  const g = room.game!
  const [frame] = await once(a.s, 'game:snapshot')
  const vote = { battle: g.id, round: 1, choice: 'trial' }
  expect(frame.realm?.ballot).toMatchObject({ battle: g.id, round: 1, seed: 2026 })
  expect(await other.send('route:vote', vote)).toBeTruthy()
  expect(await b.send('route:vote', null)).toBeTruthy()
  expect(await b.send('route:vote', { ...vote, choice: 'guardian' })).toBeTruthy()
  expect(await a.send('route:vote', vote)).toBeUndefined()
  expect(await a.send('route:vote', vote)).toBeTruthy()
  a.s.disconnect()
  await vi.waitFor(() => expect(room.host).toBe(b.id))
  const back = await guest(a.key)
  const [resumed] = await once(back.s, 'game:snapshot')
  expect(resumed.realm?.ballot?.votes).toEqual({})
  await b.send('route:vote', { ...vote, choice: 'merchant' })
  await c.send('route:vote', vote)
  await back.send('room:leave')
  api.tick()
  expect(g.realm!.node).toBe('merchant')
  const initialStream = g.heroes[1].stream
  g.ticks = g.realm!.deadline - 1
  api.tick()
  expect(g.heroes[1].stream).not.toBe(initialStream)
  expect(await b.send('route:vote', vote)).toBeTruthy()
  g.heroes.forEach((p) => (p.hp = 0))
  const settled = once(b.s, 'game:result')
  api.tick()
  const [result] = await settled
  expect(result.realm).toEqual({
    seed: 2026,
    path: ['merchant'],
    floors: [{ routes: [{ choice: 'merchant', other: 'trial', automatic: false }] }]
  })
  expect((await b.send('history'))[0].realm).toEqual(result.realm)
  await b.send('game:again')
  await c.send('room:ready', true)
  await b.send('game:start')
  expect(room.game!.realm!.seed).toBe(2026)
  expect(await b.send('route:vote', vote)).toBeTruthy()
  expect(room.game!.realm!.path).toHaveLength(0)
})

it('resumes the same character and expires a missing guest', async () => {
  const a = await guest()
  await a.send('room:create', { name: '山', solo: true })
  const room = [...api.rooms.values()][0]
  a.s.emit('player:input', { x: 1, y: 0, at: 100 })
  await vi.waitFor(() => expect(room.game!.heroes[0].input?.at).toBe(100))
  a.s.disconnect()
  await vi.waitFor(() => expect(room.members[0].online).toBe(false))
  const back = await guest(a.key)
  expect(back.id).toBe(a.id)
  const [frame] = await once(back.s, 'game:snapshot')
  expect(frame.players[0].online).toBe(true)
  expect(frame.input).toBeUndefined()
  back.s.disconnect()
  await vi.waitFor(() => expect(api.rooms.size).toBe(0), { timeout: 1500 })
})

it('移动确认只发给本人，兼容旧输入，超时后停止并清空确认', async () => {
  const [a, b] = await Promise.all([guest(), guest()])
  await a.send('room:create', { name: '甲' })
  const room = [...api.rooms.values()][0]
  await b.send('room:join', { name: '乙', code: room.code })
  await b.send('room:ready', true)
  await a.send('game:start')
  const [p, other] = room.game!.heroes
  a.s.emit('player:input', { x: 2, y: 0, at: 120 })
  b.s.emit('player:input', { x: 0, y: 1 })
  await vi.waitFor(() => {
    expect(p.dir).toEqual({ x: 1, y: 0 })
    expect(other.dir).toEqual({ x: 0, y: 1 })
  })
  const [[own], [peer]] = await Promise.all([once(a.s, 'game:snapshot'), once(b.s, 'game:snapshot')])
  expect(own.input).toEqual({ at: 120, tick: expect.any(Number) })
  expect(peer.input).toBeUndefined()
  expect(peer.players[0]).not.toHaveProperty('input')
  await vi.waitFor(() => expect(p.dir).toEqual({ x: 0, y: 0 }))
  expect((await once(a.s, 'game:snapshot'))[0].input).toBeUndefined()
})

it('长轮询等待期间只保留最新快照，与排队的开局回调一同送达', async () => {
  // 手动发起 Engine.IO 4 轮询，在两次 GET 之间确定性地推进多个快照。
  const endpoint = url + '/socket.io/?EIO=4&transport=polling'
  const open = await (await fetch(endpoint)).text()
  const poll = endpoint + '&sid=' + JSON.parse(open.slice(1)).sid
  const post = (body: string) => fetch(poll, { method: 'POST', body })
  const read = async () => (await (await fetch(poll)).text()).split('\x1e')
  await post('40' + JSON.stringify({ key: randomBytes(24).toString('hex') }))
  await read()
  await post('420["room:create",{"name":"云","solo":true}]')
  await vi.waitFor(() => expect(api.rooms.size).toBe(1))
  const game = [...api.rooms.values()][0].game!
  for (let i = 0; i < 6; i++) api.tick()
  const latest = game.ticks - (game.ticks % 2)
  const packets = await read()
  expect(packets).toContain('430[]')
  const frames = packets.filter((packet) => packet.startsWith('42["game:snapshot"'))
  expect(frames).toHaveLength(1)
  const frame = JSON.parse(frames[0].slice(2))[1]
  expect(Math.round(frame.time * RATE)).toBeGreaterThanOrEqual(latest)
  expect(frame.stream).toBe(game.heroes[0].stream)
  await post('41')
})

it('长轮询可以并行补发移动，临时凭证只对当前连接有效，迟到的方向不能覆盖松手', async () => {
  const key = randomBytes(24).toString('hex')
  const s = io(url, { auth: { key }, transports: ['polling'], forceNew: true })
  clients.push(s)
  const [id, token] = await once(s, 'welcome')
  expect(token).toBeTruthy()
  expect(token).not.toBe(key)
  expect(token).not.toBe(id)
  await s.emitWithAck('room:create', { name: '云', solo: true })
  const game = [...api.rooms.values()][0].game!
  const p = game.heroes[0]
  const dir = { stream: p.stream, seq: 1, x: 1, y: 0 }
  const post = (input: object, credential = token) =>
    api.app.inject({
      method: 'POST',
      url: '/api/input',
      payload: { token: credential, input }
    })
  expect((await post(dir, id)).statusCode).toBe(403)
  expect((await post({ x: 1, y: 0 })).statusCode).toBe(400)
  expect((await post({ ...dir, padding: 'x'.repeat(2048) })).statusCode).toBe(413)
  expect(p.nextMove).toBeUndefined()
  expect((await post(dir)).statusCode).toBe(204)
  api.tick()
  expect(p.input?.seq).toBe(1)
  expect(p.dir.x).toBe(1)
  await post({ ...dir, seq: 3, x: 0 })
  await post({ ...dir, seq: 4, stream: dir.stream + 1 })
  s.emit('player:input', { ...dir, seq: 2, x: -1 })
  await s.emitWithAck('history')
  api.tick()
  expect(p.input?.seq).toBe(3)
  expect(p.dir.x).toBe(0)
  s.disconnect()
  await vi.waitFor(() => expect(p.online).toBe(false))
  const back = await guest(key)
  expect(back.id).toBe(id)
  expect((await post({ ...dir, stream: p.stream })).statusCode).toBe(403)
  expect(p.nextMove).toBeUndefined()
})

it('协商压缩和不支持压缩的 WebSocket 客户端都能读取大快照', async () => {
  const a = await guest()
  const b = io(url, {
    auth: { key: randomBytes(24).toString('hex') },
    transports: ['websocket'],
    perMessageDeflate: false,
    forceNew: true
  })
  clients.push(b)
  await once(b, 'welcome')
  await a.send('room:create', { name: '云' })
  const room = [...api.rooms.values()][0]
  await b.emitWithAck('room:join', { name: '月', code: room.code })
  await b.emitWithAck('room:ready', true)
  await a.send('game:start')
  const game = room.game!
  while (game.enemies.length < 150) game.spawn(0, 1)
  const [[left], [right]] = await Promise.all([once(a.s, 'game:snapshot'), once(b, 'game:snapshot')])
  for (const frame of [left, right]) {
    expect(frame.enemies.length).toBeGreaterThan(100)
    expect(frame.players).toHaveLength(2)
  }
  expect(left.stream).not.toBe(right.stream)
})

it('过期、重连和再战都换流，旧包不能重新启动角色', async () => {
  const a = await guest()
  await a.send('room:create', { name: '云', solo: true })
  const room = [...api.rooms.values()][0]
  const p = room.game!.heroes[0]
  const [first] = await once(a.s, 'game:snapshot')
  const move = { stream: first.stream, seq: 7, x: 1, y: 0 }
  a.s.emit('player:input', move)
  await vi.waitFor(() => expect(p.input?.seq).toBe(7))
  // 持续发旧序号、冲突重传和非法方向，都不应延长有效期。
  const spam = setInterval(() => {
    a.s.emit('player:input', { ...move, seq: 6 })
    a.s.emit('player:input', { ...move, x: -1 })
    a.s.emit('player:input', { ...move, seq: 8, y: null })
  }, 60)
  try {
    await vi.waitFor(() => expect(p.stream).not.toBe(first.stream))
  } finally {
    clearInterval(spam)
  }
  const [expired] = await once(a.s, 'game:snapshot')
  expect(expired.input).toBeUndefined()
  expect(p.dir).toEqual({ x: 0, y: 0 })
  a.s.emit('player:input', { ...move, seq: 99 })
  a.s.emit('player:input', { ...move, stream: expired.stream, seq: 1, x: -1 })
  await vi.waitFor(() => expect(p.input?.seq).toBe(1))
  a.s.disconnect()
  await vi.waitFor(() => expect(p.online).toBe(false))
  const back = await guest(a.key)
  const [resumed] = await once(back.s, 'game:snapshot')
  expect(resumed.stream).not.toBe(expired.stream)
  expect(resumed.input).toBeUndefined()
  back.s.emit('player:input', { ...move, stream: expired.stream })
  expect((await once(back.s, 'game:snapshot'))[0].input).toBeUndefined()
  p.hp = 0
  api.tick()
  await once(back.s, 'game:result')
  await back.send('game:again')
  const [again] = await once(back.s, 'game:snapshot')
  expect(again.stream).not.toBe(resumed.stream)
  back.s.emit('player:input', { ...move, stream: resumed.stream })
  expect((await once(back.s, 'game:snapshot'))[0].input).toBeUndefined()
})

it('sends public reaction effects and settles the same contributions for both players', async () => {
  const [a, b] = await Promise.all([guest(), guest()])
  await a.send('room:create', { name: '甲' })
  const room = [...api.rooms.values()][0]
  await b.send('room:join', { name: '乙', code: room.code })
  await b.send('room:ready', true)
  await a.send('game:start')
  const g = room.game!
  const [source, trigger] = g.heroes
  source.skills.sword = 0
  source.skills.ice = 1
  trigger.cool.sword = 0
  g.enemies = []
  Object.assign(g.spawn(0, 3), { x: source.x, y: source.y })
  const snapshot = once(b.s, 'game:snapshot')
  api.tick()
  if (g.ticks % 2) api.tick()
  const [frame] = await snapshot
  expect(frame.fx).toContainEqual(expect.objectContaining({ kind: 'shatter' }))
  expect(frame.players[1]).not.toHaveProperty('reactions')
  const results = Promise.all([once(a.s, 'game:result'), once(b.s, 'game:result')])
  source.hp = trigger.hp = 0
  api.tick()
  const [[left], [right]] = await results
  expect(left).toEqual(right)
  expect(left.team[1].reactions[0]).toMatchObject({ kind: 'shatter', assist: a.id, count: 1 })
  expect(await a.send('history')).toEqual([left])
  expect(await b.send('history')).toEqual([right])
})

it('validates choices on every entry path and locks each loadout at start through reconnect and rematch', async () => {
  const a = await guest(),
    b = await guest()
  for (const sect of ['constructor', '__proto__', 'fake', null, ['longhu']])
    expect(await a.send('room:create', { name: '甲', sect })).toBeTruthy()
  expect(await a.send('room:create', { name: '甲', relic: 'jade', achievements: ['study'] })).toBeTruthy()
  expect(api.rooms.size).toBe(0)
  await a.send('room:create', { name: '甲', sect: 'longhu' })
  const room = [...api.rooms.values()][0]
  const join = { name: '乙', code: room.code }
  expect(await b.send('room:join', { ...join, relic: 'mirror' })).toBeTruthy()
  await b.send('room:join', join)
  expect(room.members[1].sect).toBe('shushan')
  await b.send('room:ready', true)
  expect(await b.send('room:loadout', { sect: 'baihua', relic: ['jade', 'mirror'] })).toBeTruthy()
  expect(room.members[1].ready).toBe(true)
  const choice = { sect: 'baihua', relic: null }
  expect(await b.send('room:loadout', { ...choice, id: a.id, skills: { sword: 6 } })).toBeUndefined()
  expect(room.members[1]).toMatchObject({ ...choice, ready: false, id: b.id })
  expect(await a.send('game:start')).toBeTruthy()
  await b.send('room:ready', true)
  await a.send('game:start')
  expect(await a.send('room:loadout', choice)).toBeTruthy()
  expect(await a.send('account:bind', { key: a.key })).toBeTruthy()
  b.s.disconnect()
  await vi.waitFor(() => expect(room.members[1].online).toBe(false))
  const back = await guest(b.key)
  const [frame] = await once(back.s, 'game:snapshot')
  expect(frame.players[0]).toMatchObject({ sect: 'longhu', skills: { thunder: 1, sword: 0 } })
  expect(frame.players[1]).toMatchObject({ ...choice, skills: { bloom: 1, sword: 0 } })
  room.game!.heroes.forEach((p) => (p.hp = 0))
  api.tick()
  expect((await back.send('history'))[0].team[1]).toMatchObject(choice)
  await a.send('game:again')
  expect(room.members[1]).toMatchObject({ ...choice, ready: false })
})

it('grants personal relics only after a save and binds the same history without leaking a secret', async () => {
  const a = await guest()
  await a.send('room:create', { name: '雷', solo: true })
  const room = [...api.rooms.values()][0]
  profiles.set(a.id, { bound: false, achievements: ['study'] })
  const refreshed = once(a.s, 'profile')
  room.game!.heroes[0].hp = 0
  api.tick()
  expect((await refreshed)[0].achievements).toEqual(['study'])
  await a.send('room:leave')
  const key = randomBytes(24).toString('hex')
  expect(await a.send('account:bind', { key: 'bad' })).toBeTruthy()
  expect(await a.send('account:bind', { key })).toBeUndefined()
  expect(await a.send('account:bind', { key })).toBeUndefined()
  expect(await a.send('account:bind', { key: '1'.repeat(48) })).toBeTruthy()
  expect(accounts.size).toBe(1)
  expect(accounts.has(key)).toBe(false)
  function rejected(auth: Record<string, string>) {
    return new Promise<string>((resolve) => connect(auth).once('connect_error', (e) => resolve(e.message)))
  }
  expect(await rejected({ account: key })).toBe('occupied')
  expect(await rejected({ account: '0'.repeat(48) })).toBe('account')
  expect(await rejected({ key: a.key })).toBe('bound')
  a.s.close()
  const back = connect({ account: key })
  const [[id], [profile]] = await Promise.all([once(back, 'welcome'), once(back, 'profile')])
  expect(id).toBe(a.id)
  expect(profile).toEqual({ bound: true, achievements: ['study'] })
  expect(await back.emitWithAck('history')).toEqual(records)
  const next = once(back, 'room:state')
  expect(await back.emitWithAck('room:create', { name: '雷', relic: 'jade' })).toBeUndefined()
  const [state] = await next
  expect(state!.members[0].relic).toBe('jade')
  expect(JSON.stringify(state)).not.toContain(key)
  expect(JSON.stringify(state)).not.toContain('achievements')
  expect(await back.emitWithAck('room:loadout', { sect: 'shushan', relic: 'compass' })).toBeTruthy()
})

it('仅同步本人的合法道号和配装，保存失败可重试，换设备登录等待在途写入', async () => {
  const [a, b] = await Promise.all([guest(), guest()])
  const key = randomBytes(24).toString('hex')
  const initial = { name: '云客', sect: 'baihua', relic: null }
  expect(await a.send('account:sync', initial)).toBeTruthy()
  expect(await a.send('account:bind', { key, preferences: { ...initial, relic: 'jade' } })).toBeTruthy()
  expect(await a.send('account:bind', { key, preferences: initial })).toBeUndefined()
  expect(profiles.get(a.id)?.preferences).toEqual(initial)
  const next = { ...initial, name: ' 竹\u0000林 ', sect: 'longhu', id: b.id, achievements: ['study'] }
  expect(await a.send('account:sync', { ...next, relic: 'jade' })).toBeTruthy()
  beforeSync.mockRejectedValueOnce(new Error('write failed'))
  expect(await a.send('account:sync', next)).toContain('重试')
  expect(profiles.get(a.id)?.preferences).toEqual(initial)
  expect(await a.send('account:sync', next)).toBeUndefined()
  expect(profiles.get(a.id)?.preferences).toEqual({ name: '竹林', sect: 'longhu', relic: null })
  expect(profiles.has(b.id)).toBe(false)
  await a.send('room:match', { ...initial, name: '山' })
  expect(await a.send('account:sync', next)).toBeTruthy()
  await a.send('history')
  expect(profiles.get(a.id)?.preferences).toEqual({ ...initial, name: '山' })
  let release!: () => void
  beforeSync.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
  try {
    await a.send('room:loadout', { sect: 'shushan', relic: null })
    a.s.close()
    await vi.waitFor(() => expect([...api.rooms.values()][0].members[0].online).toBe(false))
    const back = connect({ account: key })
    const restored = once(back, 'profile')
    expect(await b.send('history')).toEqual([])
    release()
    expect((await restored)[0]).toEqual({
      bound: true,
      achievements: [],
      preferences: { name: '山', sect: 'shushan', relic: null }
    })
  } finally {
    release()
  }
})

it('waits for a disconnected guest’s binding before authenticating its old key, without blocking others', async () => {
  const a = await guest()
  const key = randomBytes(24).toString('hex')
  let commit!: () => void
  beforeBind.mockReturnValueOnce(new Promise<void>((resolve) => (commit = resolve)))
  a.s.emit('account:bind', { key }, () => {})
  try {
    await vi.waitFor(() => expect(beforeBind).toHaveBeenCalled())
    a.s.close()
    const stale = connect({ key: a.key })
    const response = new Promise<string>((resolve) => {
      stale.once('welcome', () => resolve('accepted'))
      stale.once('connect_error', (e) => resolve(e.message))
    })
    const other = await guest()
    expect(await other.send('history')).toEqual([])
    commit()
    expect(await response).toBe('bound')
    const [id] = await once(connect({ account: key }), 'welcome')
    expect(id).toBe(a.id)
  } finally {
    commit()
  }
})

it('allows a failed binding to be retried with the same credential', async () => {
  const a = await guest()
  const key = randomBytes(24).toString('hex')
  beforeBind.mockRejectedValueOnce(new Error('write failed'))
  expect(await a.send('account:bind', { key })).toContain('重试')
  expect(accounts.size).toBe(0)
  expect(await a.send('account:bind', { key })).toBeUndefined()
  expect([...accounts.values()]).toEqual([a.id])
})
