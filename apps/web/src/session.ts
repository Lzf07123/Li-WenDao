import { io, type Socket } from 'socket.io-client'
import { computed, ref, shallowRef } from 'vue'
import type { Frame, Notices, Requests, Room, Result } from '../../../packages/protocol'
import { sound } from './sound'
const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, '0')).join('')
const identity = localStorage.wdKey || (localStorage.wdKey = randomKey())
const socket: Socket<Notices, Requests> = io({
  auth: { key: sessionStorage.wdTemporary || identity },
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
  if (e.message === 'occupied' || e.message === 'identity') {
    sessionStorage.wdTemporary = randomKey()
    socket.auth = { key: sessionStorage.wdTemporary }
    socket.connect()
  }
})
socket.on('disconnect', () => {
  online.value = false
  busy.value = false
})
socket.on('welcome', (id) => {
  self.value = id
  online.value = true
})
socket.on('room:state', (r) => {
  if (r?.phase !== 'play') frame.value = undefined
  if (r?.phase !== 'end') result.value = undefined
  room.value = r
})
socket.on('game:snapshot', (f) => {
  const p = f.players.find((a) => a.id === self.value)
  if (p && me.value && p.lv > me.value.lv) sound('level')
  if (f.time >= 240 && (frame.value?.time ?? 0) < 240) sound('boss')
  frame.value = f
})
socket.on('game:result', (r) => {
  result.value = r
  sound(r.won ? 'won' : 'lost')
})
socket.on('notice', toast)
socket.connect()
export function send(
  ...args:
    | ['room:create', { name: string; solo?: boolean }]
    | ['room:join', { code: string; name: string }]
    | ['room:leave' | 'game:start' | 'game:again']
    | ['room:ready', boolean]
    | ['skill:choose', Parameters<Requests['skill:choose']>[0]]
) {
  if (!online.value) return toast('正在连接服务器，请稍候')
  if (busy.value) return
  busy.value = true
  const [action, ...payload] = args
  const done = (err: Error | null, reason?: string) => {
    busy.value = false
    if (err || reason) toast(reason || '连接超时，请重试')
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
export function move(x: number, y: number) {
  if (online.value) socket.volatile.emit('player:input', { x, y })
}
