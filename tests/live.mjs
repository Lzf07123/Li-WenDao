// Real-clock LAN smoke test. No admin interface or shortened game timers.
import { io } from 'socket.io-client'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const clients = []
const sequenced = new Set()
const sects = ['shushan', 'longhu', 'baihua', 'shushan']
const send = async (s, ...args) => assert.equal(await s.timeout(5000).emitWithAck(...args), undefined)
const deadline = setTimeout(() => {
  console.error('Match timed out')
  process.exit(1)
}, 330000)
try {
  let code, host
  for (let i = 0; i < 4; i++) {
    const s = io(process.env.BASE_URL ?? 'http://127.0.0.1:3000', {
      auth: { key: randomBytes(24).toString('hex') }
    })
    clients.push(s)
    const [id] = await once(s, 'welcome')
    let ticket = 0,
      seq = 0,
      second = -1
    const player = { name: '试炼' + i, sect: sects[i] }
    if (i === 0) {
      host = s
      s.on('room:state', (r) => {
        if (r) code = r.code
      })
      await send(s, 'room:create', player)
    } else {
      await send(s, 'room:join', { ...player, code })
      await send(s, 'room:ready', true)
    }
    s.on('game:snapshot', (f) => {
      const p = f.players.find((p) => p.id === id)
      const a = f.time * 0.49 + (Math.PI * i) / 2
      const boss = f.enemies.find((e) => e.kind === 4)
      const target = f.players.find((h) => !h.hp && h.online)
      let x = Math.cos(a),
        y = Math.sin(a)
      if (target || (boss && Math.hypot(p.x - boss.x, p.y - boss.y) > 170)) {
        const to = target ?? boss
        x = to.x - p.x
        y = to.y - p.y
      }
      // 保留一个旧版客户端，验证同局混用两种移动协议。
      if (i === 3) s.emit('player:input', { x, y })
      else {
        if (f.input?.seq > 0 && f.input.seq <= seq) sequenced.add(id)
        s.emit('player:input', { x, y, stream: f.stream, seq: ++seq })
      }
      if (p.hp && f.options.length && ticket !== f.ticket) {
        ticket = f.ticket
        s.emit('skill:choose', { art: f.options[0], ticket }, (err) => {
          if (err) ticket = 0
        })
      }
      if (!i && second !== Math.floor(f.time / 30)) {
        second = Math.floor(f.time / 30)
        console.log(
          Math.floor(f.time) + 's',
          f.players.map((h) => 'lv' + h.lv + '/hp' + h.hp),
          f.enemies.length + ' enemies',
          boss?.hp ?? ''
        )
      }
    })
  }
  const results = Promise.all(clients.map((s) => once(s, 'game:result')))
  const refreshed = new Set()
  for (const s of clients) s.on('profile', () => refreshed.add(s))
  await send(host, 'game:start')
  const all = await results
  const r = all[0][0]
  assert.equal(sequenced.size, 3, 'Missing movement acknowledgements')
  assert.equal(r.team.length, 4)
  assert.deepEqual(
    r.team.map((p) => p.sect),
    sects
  )
  assert.ok(r.team.every((p) => Number.isInteger(p.healing) && p.healing >= 0))
  for (const p of r.team) {
    assert.ok(p.reactions.reduce((sum, link) => sum + link.damage, 0) <= p.damage)
    for (const link of p.reactions) {
      assert.ok(link.count > 0 && link.damage > 0)
      assert.ok(link.assist === null || r.team.some((h) => h.id === link.assist && h.id !== p.id))
    }
  }
  console.log(
    'Reactions per player',
    r.team.map((p) => p.reactions.reduce((n, link) => n + link.count, 0))
  )
  for (const [a] of all) assert.deepEqual(a, r)
  console.log('Settlement', r.won, r.seconds, r.reason)
  for (const s of clients) {
    const history = await s.timeout(5000).emitWithAck('history')
    assert.equal(history[0].id, r.id)
    assert.deepEqual(history[0].team, r.team)
  }
  assert.equal(refreshed.size, clients.length, 'All teammates should receive their updated profile')
  await send(host, 'game:again')
  for (const s of clients.slice(1)) await send(s, 'room:ready', true)
  await send(host, 'game:start')
  console.log('Persistence and rematch OK')
  for (const s of clients) await send(s, 'room:leave')
} finally {
  clearTimeout(deadline)
  clients.forEach((s) => s.disconnect())
}
