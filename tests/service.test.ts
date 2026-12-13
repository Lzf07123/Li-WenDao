import type { Frame } from '../packages/protocol'
function once<E extends 'welcome' | 'game:snapshot'>(s: Socket, event: E) {
  return new Promise<[E extends 'welcome' ? string : Frame]>((resolve) => {
    s.once(event as string, (value) => resolve([value]))
  })
}
import { randomBytes } from 'node:crypto'
import { io, type Socket } from 'socket.io-client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { service } from '../apps/server/src/service'
import type { Result } from '../packages/protocol'
let api: ReturnType<typeof service>, url: string
const clients: Socket[] = []
const records: Result[] = []
beforeEach(async () => {
  records.length = 0
  api = service(
    {
      ping: async () => {},
      save: async (r) => {
        records.push(r)
      },
      history: async () => records
    },
    350
  )
  url = await api.app.listen({ host: '127.0.0.1', port: 0 })
})
afterEach(async () => {
  clients.splice(0).forEach((s) => s.close())
  await api.close()
})
async function guest(key = randomBytes(24).toString('hex')) {
  const s = io(url, { auth: { key }, forceNew: true, transports: ['websocket'] })
  clients.push(s)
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
})
it('resumes the same character and expires a missing guest', async () => {
  const a = await guest()
  await a.send('room:create', { name: '山', solo: true })
  const room = [...api.rooms.values()][0]
  a.s.disconnect()
  await vi.waitFor(() => expect(room.members[0].online).toBe(false))
  const back = await guest(a.key)
  expect(back.id).toBe(a.id)
  const [frame] = await once(back.s, 'game:snapshot')
  expect(frame.players[0].online).toBe(true)
  back.s.disconnect()
  await vi.waitFor(() => expect(api.rooms.size).toBe(0), { timeout: 1500 })
})
