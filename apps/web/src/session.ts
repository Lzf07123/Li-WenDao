import { io, type Socket } from 'socket.io-client'
import { computed, ref, shallowRef } from 'vue'
import type {
  Frame,
  Input,
  Notices,
  PollingInput,
  Profile,
  Requests,
  Room,
  Result
} from '../../../packages/protocol'
import {
  defaultLoadout,
  isRelic,
  isSect,
  relics,
  type Achievement,
  type GameMode,
  type Loadout
} from '../../../packages/game-config'
import { identity } from './identity'
import { sound } from './sound'
const credentials = identity(localStorage, sessionStorage)
const socket: Socket<Notices, Requests> = io({
  auth: (done) => done(credentials.auth()),
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
  autoConnect: false
})
export const room = ref<Room | null>(null),
  self = ref(''),
  online = ref(false),
  message = ref(''),
  busy = ref(false)
export const frame = shallowRef<Frame>(),
  result = shallowRef<Result>(),
  history = ref<Result[]>([])
export const profile = shallowRef<Profile>(),
  nickname = ref('云中客'),
  unlocked = ref<Achievement[]>([]),
  selection = ref<Loadout>({ ...defaultLoadout }),
  temporary = ref(credentials.temporary)
export const me = computed(() => frame.value?.players.find((p) => p.id === self.value))
export const host = computed(() => room.value?.host === self.value)
export const member = computed(() => room.value?.members.find((p) => p.id === self.value))
let timeout: number
export function toast(s: string) {
  message.value = s
  clearTimeout(timeout)
  timeout = window.setTimeout(() => (message.value = ''), 3200)
}
socket.on('connect_error', (e) => {
  if (e.message === 'unavailable') {
    toast('修行记录暂时无法读取，正在重试')
    window.setTimeout(() => socket.connect(), 2000)
  } else if (['occupied', 'identity', 'account', 'bound'].includes(e.message)) {
    toast(credentials.recover(e.message))
    socket.connect()
  }
})
let pendingMove: Input | undefined
let heldMove: Input | undefined
let inputToken: string | undefined
let sentAt = -Infinity
const posting = new Set<AbortController>()
function clearMoves() {
  pendingMove = undefined
  heldMove = undefined
  sentAt = -Infinity
  for (const request of posting) request.abort()
  posting.clear()
}
async function supplementMove(input: Input, reliable: boolean) {
  if (!inputToken || input.seq === undefined) return
  // 长轮询的 POST 可能比输入超时还慢。为转向和松手留一个并发名额，不排队补发旧方向。
  if (!reliable && (posting.size >= 2 || performance.now() - sentAt < 180)) return
  if (posting.size >= 3) {
    const oldest = posting.values().next().value!
    oldest.abort()
    posting.delete(oldest)
  }
  sentAt = performance.now()
  const request = new AbortController()
  posting.add(request)
  const timeout = window.setTimeout(() => request.abort(), 1500)
  try {
    await fetch('/api/input', {
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: inputToken, input } satisfies PollingInput),
      signal: request.signal
    })
  } catch {
    // 原有 Socket.IO 通道仍会发送，补发失败时无需另建重试队列。
  } finally {
    clearTimeout(timeout)
    posting.delete(request)
  }
}
function flushMove(dir = pendingMove) {
  pendingMove = undefined
  if (dir && frame.value && dir.stream === frame.value.stream && socket.connected) {
    sentAt = performance.now()
    socket.emit('player:input', dir)
  }
}
socket.on('connect', () => {
  const engine = socket.io.engine
  if (engine.transport.name !== 'polling') return
  // 长轮询一次只能发一个 POST。空闲时立即续发，心跳应答排队时随它一起发。
  const keepAlive = () => flushMove(pendingMove ?? heldMove)
  const clear = () => {
    engine.off('drain', flushMove)
    engine.off('ping', keepAlive)
    engine.off('upgrade', clear)
    socket.off('disconnect', clear)
    inputToken = undefined
    clearMoves()
  }
  engine.on('drain', flushMove)
  engine.on('ping', keepAlive)
  engine.once('upgrade', clear)
  socket.once('disconnect', clear)
})
socket.on('disconnect', () => {
  online.value = false
  busy.value = false
  frame.value = undefined
})
socket.on('welcome', (id, token) => {
  inputToken = token
  if (id !== self.value) {
    profile.value = undefined
    history.value = []
    selection.value = { ...defaultLoadout }
  }
  credentials.acceptLogin()
  temporary.value = credentials.temporary
  self.value = id
  online.value = true
})
socket.on('profile', (next) => {
  if (next.bound) credentials.confirmBinding()
  const previous = profile.value
  if (previous && result.value)
    unlocked.value = next.achievements.filter((key) => !previous.achievements.includes(key))
  profile.value = next
  if (!previous) {
    const storage = temporary.value ? sessionStorage : localStorage
    const saved = next.preferences
    const legacy = next.bound ? null : storage.getItem('wdName')
    nickname.value = saved?.name ?? storage.getItem('wdName.' + self.value) ?? legacy ?? '云中客'
    if (saved) {
      remember(saved)
      return
    }
    const sect = storage.getItem('wdSect.' + self.value)
    const relic = storage.getItem('wdRelic.' + self.value)
    selection.value = {
      sect: isSect(sect) ? sect : defaultLoadout.sect,
      relic: isRelic(relic) && next.achievements.includes(relics[relic].requires) ? relic : null
    }
  }
})
socket.on('room:state', (r) => {
  if (r?.phase !== 'play') {
    frame.value = undefined
    clearMoves()
  }
  if (r?.phase !== 'end') {
    result.value = undefined
    unlocked.value = []
  }
  const entering = r && !room.value
  room.value = r
  const own = member.value
  if (entering && own) {
    nickname.value = own.name
    const storage = temporary.value ? sessionStorage : localStorage
    storage.setItem('wdName.' + self.value, own.name)
  }
  if (own && (own.sect !== selection.value.sect || own.relic !== selection.value.relic)) remember(own)
})
socket.on('game:snapshot', (f) => {
  if (room.value?.phase !== 'play' || (frame.value && f.time <= frame.value.time)) return
  if (f.stream !== frame.value?.stream) clearMoves()
  const p = f.players.find((a) => a.id === self.value)
  if (p && me.value && p.lv > me.value.lv) sound('level')
  if (
    f.realm
      ? f.realm.node === 'guardian' && frame.value?.realm?.node !== 'guardian'
      : f.time >= 240 && (frame.value?.time ?? 0) < 240
  )
    sound('boss')
  frame.value = f
})
socket.on('game:result', (r) => {
  result.value = r
  sound(r.won ? 'won' : 'lost')
})
socket.on('notice', toast)
socket.connect()
export function accountKey() {
  return credentials.account
}
export function bindAccount() {
  if (!online.value || busy.value || room.value || profile.value?.bound) return
  const name = nickname.value.trim()
  if (!name) return toast('请先写下道号')
  send('account:bind', { key: credentials.beginBinding(), preferences: { name, ...selection.value } })
}
export function login(key: string) {
  if (!online.value || busy.value || room.value) return
  const value = key.replace(/[-\s]/g, '').toLowerCase()
  if (!/^[a-f0-9]{48}$/.test(value)) return toast('请输入完整的 48 位账号密钥')
  credentials.login(value)
  socket.disconnect().connect()
}
export function logout() {
  if (!online.value || busy.value || room.value) return
  credentials.logout()
  socket.disconnect().connect()
}
function remember({ sect, relic }: Loadout) {
  selection.value = { sect, relic }
  const storage = temporary.value ? sessionStorage : localStorage
  storage.setItem('wdSect.' + self.value, sect)
  storage.setItem('wdRelic.' + self.value, relic ?? '')
}
export function equip(choice: Loadout) {
  if (!room.value) remember(choice)
  else send('room:loadout', choice)
}
export function listRooms(mode: GameMode) {
  return socket.timeout(4000).emitWithAck('room:list', mode)
}
export function previewInvite(invite: string) {
  return socket.timeout(4000).emitWithAck('room:preview', invite)
}
export function reportPlayer(report: Parameters<Requests['player:report']>[0]) {
  return new Promise<string | undefined>((resolve, reject) => {
    socket.timeout(4000).emit('player:report', report, (err, reason) => {
      if (err) reject(err)
      else resolve(reason)
    })
  })
}
export function send(
  ...args:
    | ['account:bind', Parameters<Requests['account:bind']>[0]]
    | ['account:sync', Parameters<Requests['account:sync']>[0]]
    | ['room:create', Parameters<Requests['room:create']>[0]]
    | ['room:join', Parameters<Requests['room:join']>[0]]
    | ['room:match', Parameters<Requests['room:match']>[0]]
    | ['room:visibility', Parameters<Requests['room:visibility']>[0]]
    | ['room:invite', boolean]
    | ['room:loadout', Loadout]
    | ['room:leave' | 'game:start' | 'game:again']
    | ['room:ready', boolean]
    | ['skill:choose', Parameters<Requests['skill:choose']>[0]]
    | ['route:vote', Parameters<Requests['route:vote']>[0]]
) {
  if (!online.value) return toast('正在连接服务器，请稍候')
  if (busy.value) return
  busy.value = true
  const [action, ...payload] = args
  const done = (err: Error | null, reason?: string) => {
    busy.value = false
    if (err || reason) toast(reason || '连接超时，请重试')
    else if (action === 'account:sync') toast('道号和配装已同步')
  }
  // A variadic tuple keeps callers checked while sharing the timeout path.
  const api = socket.timeout(4000)
  ;(api.emit as Function)(action, ...payload, done)
}
export function loadHistory() {
  history.value = []
  socket.timeout(4000).emit('history', (err, rows) => {
    if (err) toast('战绩读取超时')
    else history.value = rows
  })
}
export function move(dir: Input, reliable: boolean) {
  if (!online.value || !socket.connected) return
  const transport = socket.io.engine.transport
  if (transport.name === 'polling') {
    heldMove = dir.x || dir.y ? dir : undefined
    if (transport.writable) sentAt = performance.now()
    else void supplementMove(dir, reliable)
    if (!reliable && !transport.writable) {
      pendingMove = dir
      return
    }
  }
  pendingMove = undefined
  // 起步、键盘转向、急转和松手用普通通道。连续微调和保活只需最新状态。
  const channel = reliable ? socket : socket.volatile
  channel.emit('player:input', dir)
}
