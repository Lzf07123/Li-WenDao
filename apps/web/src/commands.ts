import { RATE } from '../../../packages/game-config'
import type { Input, InputAck, Pt } from '../../../packages/protocol'

type Command = Pt & { seq: number; at: number }
export type LocalInput = Pt & { at?: number; commands?: readonly Command[] }
type Dispatch = { packet?: Input; reliable?: boolean; delay?: number }
const retry = 50
const keepAlive = 100
const stopTimeout = 400
const historyLimit = 32

// 每个输入流独立编号。历史按真正发出的方向变化记录，与 Phaser 刷新率无关。
export class InputStream {
  private commands: Command[] = []
  private confirmed = 0
  private sentAt = -Infinity

  constructor(readonly stream?: number) {}

  acknowledge(ack?: InputAck) {
    const seq = ack?.seq
    if (seq === undefined || seq <= this.confirmed || seq > (this.commands.at(-1)?.seq ?? 0)) return
    this.confirmed = seq
    // 保留已确认方向作为回放起点。快照可能一次跳过多个序号。
    while (this.commands[0].seq < seq) this.commands.shift()
  }

  read(dir: Pt): LocalInput {
    const at = this.commands.at(-1)?.at
    return this.stream === undefined ? { ...dir, at } : { ...dir, at, commands: this.commands }
  }

  poll({ x, y }: Pt, now: number, dragging = false): Dispatch {
    const last = this.commands.at(-1)
    const changed = x !== (last?.x ?? 0) || y !== (last?.y ?? 0)
    const smooth = dragging && last && x * last.x + y * last.y > 0
    const legacy = this.stream === undefined
    const confirmed = !legacy && this.confirmed === last?.seq
    // 停步也会补发，收到确认或超时后完全静默。
    if (!changed && !x && !y && (!last || legacy || confirmed || now - last.at >= stopTimeout)) return {}
    const period = changed ? (smooth ? 1000 / RATE : 0) : confirmed ? keepAlive : retry
    const wait = this.sentAt + period - now
    if (wait > 1e-6) return { delay: Math.ceil(wait) }

    if (changed) {
      const at = legacy ? Math.max((last?.at ?? -1) + 1, Math.round(now)) : now
      this.commands.push({ x, y, at, seq: (last?.seq ?? 0) + 1 })
      if (this.commands.length > historyLimit) this.commands.shift()
    }
    const command = this.commands.at(-1)!
    this.sentAt = now
    return {
      packet: legacy ? { x, y, at: command.at } : { x, y, stream: this.stream, seq: command.seq },
      reliable: changed && (legacy || !smooth),
      delay: legacy && !x && !y ? undefined : !changed && confirmed ? keepAlive : retry
    }
  }
}
