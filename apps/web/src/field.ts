import Phaser from 'phaser'
import {
  isReaction,
  MID,
  reactions,
  seals,
  SEAL_RADIUS,
  SEAL_SECONDS,
  SIZE,
  tints
} from '../../../packages/game-config'
import type { Body, Frame, Pt, Unit, Effect } from '../../../packages/protocol'
import type { LocalInput } from './commands'
import { Movement } from './movement'
import { sound } from './sound'

type Paint = {
  frame: () => Frame | undefined
  me: () => Body | undefined
  dir: () => LocalInput
  details: () => boolean
  motion: () => boolean
  powerSaving?: boolean
}
type PlayerSprite = Phaser.GameObjects.Image & { gait?: number; phase?: number }
type Animated = Effect & { born: number }
const TAU = Math.PI * 2
const enemyWidths = [45, 65, 56, 91, 166]
const motes = Array.from({ length: 54 }, (_, index) => {
  const i = index + 1
  return { i, x: (i * 509) % SIZE, y: (i * 97) % SIZE }
})
// Pixel cuts in the six-frame painted atlas (x,y,w,h).
const cuts = [
  [16, 35, 507, 427],
  [551, 80, 370, 359],
  [1003, 98, 508, 356],
  [12, 530, 447, 461],
  [469, 492, 507, 503],
  [980, 484, 550, 515]
]
const cap = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))
const lerp = (a: number, b: number, k: number) => a + k * (b - a)
function inView(view: Phaser.Geom.Rectangle, p: Pt, margin: number) {
  return (
    p.x >= view.left - margin &&
    p.x <= view.right + margin &&
    p.y >= view.top - margin &&
    p.y <= view.bottom + margin
  )
}
const point = (c: CanvasRenderingContext2D, p: Pt, r: number, color: string, stroke = false) => {
  c.beginPath()
  c.arc(p.x, p.y, r, 0, TAU)
  if (stroke) {
    c.strokeStyle = color
    c.stroke()
  } else {
    c.fillStyle = color
    c.fill()
  }
}
const line = (c: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, width: number) => {
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function gem(c: CanvasRenderingContext2D, p: Pt) {
  c.fillStyle = '#39ffcd38'
  point(c, p, 8, '#65ffcc25')
  c.beginPath()
  c.moveTo(p.x, p.y - 6)
  c.lineTo(p.x + 4, p.y)
  c.lineTo(p.x, p.y + 6)
  c.lineTo(p.x - 4, p.y)
  c.closePath()
  c.fillStyle = '#4cfbd1'
  c.fill()
  c.strokeStyle = '#cefff1'
  c.lineWidth = 1
  c.stroke()
}
function blade(c: CanvasRenderingContext2D, p: Pt, angle: number, color: string) {
  c.save()
  c.translate(p.x, p.y)
  c.rotate(angle)
  c.fillStyle = color
  c.beginPath()
  c.moveTo(-13, -3)
  c.lineTo(13, -2)
  c.lineTo(20, 0)
  c.lineTo(13, 2)
  c.lineTo(-13, 3)
  c.fill()
  line(c, { x: -13, y: 0 }, { x: 14, y: 0 }, '#ffffff', 1.4)
  line(c, { x: -12, y: 6 }, { x: -12, y: -6 }, '#fab857', 3)
  line(c, { x: -12, y: 0 }, { x: -20, y: 0 }, '#e39941', 3)
  c.restore()
}
function ring(c: CanvasRenderingContext2D, p: Pt, r: number, color: string, t: number) {
  c.save()
  c.translate(p.x, p.y)
  c.rotate(t)
  c.strokeStyle = color
  c.lineWidth = 1.6
  point(c, { x: 0, y: 0 }, r, color, true)
  c.setLineDash([8, 4])
  point(c, { x: 0, y: 0 }, r - 5, color, true)
  c.setLineDash([])
  for (let i = 0; i < 8; i++) {
    c.rotate(TAU / 8)
    c.strokeRect(-r * 0.58, -r * 0.58, r * 1.16, r * 1.16)
  }
  c.restore()
}
function effects(c: CanvasRenderingContext2D, f: Animated, t: number, details: boolean) {
  const k = cap((t - f.born) / 450, 0, 1)
  c.save()
  c.globalAlpha = 1 - k
  const reaction = isReaction(f.kind) ? reactions[f.kind] : undefined
  if (reaction) {
    const { color } = reaction
    if (f.kind === 'conduct' && f.from) {
      const middle = { x: (f.from.x + f.x) / 2 + 8, y: (f.from.y + f.y) / 2 - 12 }
      line(c, f.from, middle, color, 4)
      line(c, middle, f, color, 4)
    }
    if (f.kind === 'shatter') {
      for (let i = 0; i < 8; i++) {
        const a = (TAU * i) / 8 + 0.3
        const shard = (r: number) => ({ x: f.x + r * Math.cos(a), y: f.y + r * Math.sin(a) })
        line(c, shard(k * 45), shard(k * 45 + (i % 2 ? 10 : 18)), color, 3)
      }
    } else {
      const r = !f.from && (f.kind === 'wildfire' || f.kind === 'melt') ? reaction.radius : 32
      c.lineWidth = 3
      point(c, f, 8 + (r - 8) * Math.sqrt(k), color, true)
    }
  } else if (f.kind === 'sword' && f.from) {
    const p = { x: lerp(f.from.x, f.x, Math.min(k * 3.2, 1)), y: lerp(f.from.y, f.y, Math.min(k * 3.2, 1)) }
    line(c, f.from, p, '#56ffe347', 7)
    line(c, f.from, p, '#adfff7', 1.4)
    blade(c, p, Math.atan2(f.y - f.from.y, f.x - f.from.x), '#70eade')
  } else if (f.kind === 'bloom' && f.from) {
    const progress = Math.min(k * 2.7, 1)
    const x = lerp(f.from.x, f.x, progress)
    const y = lerp(f.from.y, f.y, progress) - 32 * Math.sin(progress * Math.PI)
    c.save()
    c.translate(x, y)
    c.rotate(k * TAU)
    for (let i = 0; i < 5; i++) {
      c.rotate(TAU / 5)
      c.beginPath()
      c.ellipse(0, 8 + 12 * k, 4, 8, 0, 0, TAU)
      c.fillStyle = '#ffbcd7'
      c.fill()
    }
    point(c, { x: 0, y: 0 }, 4, '#fff1b3')
    c.restore()
  } else if (f.kind === 'thunder' || f.kind === 'strike') {
    const list = [
      f,
      { x: f.x + 28, y: f.y - 76 },
      { x: f.x - 13, y: f.y - 71 },
      { x: f.x + 23, y: f.y - 265 }
    ]
    for (let i = 0; i < 3; i++) {
      line(c, list[i], list[i + 1], f.kind === 'strike' ? '#ff401e' : '#a37aff', 10)
      line(c, list[i], list[i + 1], '#ffffff', 3)
    }
  } else if (f.kind === 'fire' || f.kind === 'ice' || f.kind === 'heal') {
    const color = f.kind === 'fire' ? '#ff8234' : f.kind === 'ice' ? '#94ecff' : '#8effc2'
    const r = (f.r || 74) * (0.2 + 0.8 * Math.sqrt(k))
    point(c, f, r, color + '55')
    c.lineWidth = 4
    point(c, f, r, color, true)
    if (f.from) line(c, f.from, f, color, 4)
  } else if (f.kind === 'kill') {
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6
      point(c, { x: f.x + Math.sin(a) * k * 33, y: f.y + Math.cos(a) * k * 33 }, 3, '#ffdb82')
    }
  }
  if (details && f.value) {
    c.font = 'bold ' + (f.crit ? 23 : 17) + 'px sans-serif'
    c.textAlign = 'center'
    c.lineWidth = 3
    c.strokeStyle = '#10121f'
    const color =
      f.kind === 'heal' ? '#8effc2' : f.kind === 'hurt' ? '#ff8261' : f.crit ? '#ffdf7b' : '#fff9dd'
    c.fillStyle = reaction?.color ?? color
    const prefix = f.kind === 'heal' ? '+' : f.kind === 'hurt' ? '−' : ''
    const text = reaction && !f.from ? reaction.name + ' ' + f.value : prefix + f.value + (f.crit ? '!' : '')
    const y = f.y - (reaction ? 51 : 27) - k * 51
    c.strokeText(text, f.x, y)
    c.fillText(text, f.x, y)
  }
  c.restore()
}

export function mount(parent: HTMLElement, source: Paint) {
  class Field extends Phaser.Scene {
    units = new Map<string | number, PlayerSprite>()
    visibleArea = new Phaser.Geom.Rectangle()
    spare: PlayerSprite[] = []
    live = new Set<string | number>()
    shadows!: Phaser.GameObjects.Graphics
    movement = new Movement()
    current?: Frame
    eventsFx: Animated[] = []
    now = 0
    delta = 0
    gaitBlend = 0
    preload() {
      this.load.image('tiles', '/art/bamboo.webp')
      this.load.image('actors', '/art/sprites.webp')
    }
    create() {
      this.add.image(MID, MID, 'tiles').setDisplaySize(SIZE, SIZE)
      cuts.forEach(([x, y, w, h], i) => this.textures.get('actors').add(i, 0, x, y, w, h))
      this.shadows = this.add.graphics()
      this.cameras.main.setBounds(0, 0, SIZE, SIZE)
      this.game.events.on('postrender', this.foreground, this)
      this.events.once('shutdown', () => this.game.events.off('postrender', this.foreground, this))
    }
    actor(body: Body | Unit, kind: number, w: number, input?: Pt) {
      const id = body.id
      let img = this.units.get(id)
      this.live.add(id)
      if (!img) {
        img = this.spare.pop() ?? this.add.image(0, 0, 'actors', kind)
        img.setFrame(kind).setPosition(body.x, body.y).setOrigin(0.5, 0.65).setVisible(true).setFlipX(false)
        img.gait = 0
        img.phase = body.x * 0.006
        this.units.set(id, img)
      }
      const local = this.movement.local
      const remote = input
        ? undefined
        : 'online' in body
          ? this.movement.teammate(body, img)
          : this.movement.enemy(body, img)
      const target = remote ?? local ?? body
      const k = remote?.blend ?? 1
      const dx = target.x - img.x,
        dy = target.y - img.y
      // 本机朝向和步态取自输入，避免高刷新率下单帧位移过小或停步校正导致闪动。
      const facing = remote?.resting ? 0 : (input?.x ?? dx)
      if (kind !== 0 && local) img.flipX = local.x < img.x
      else if (Math.abs(facing) > 0.05) img.flipX = facing < 0
      const moving = input
        ? !!(input.x || input.y)
        : !remote?.resting && dx * dx + dy * dy > (kind === 0 ? 0.05 ** 2 : 2)
      img.x += dx * k
      img.y += dy * k
      // 起停只改变步频和幅度，沿用上一帧的相位，避免角色高度突然跳变。
      let wobble = 0
      if (source.motion() && body.hp) {
        img.gait = lerp(img.gait ?? 0, moving ? 1 : 0, this.gaitBlend)
        img.phase = (img.phase ?? 0) + this.delta * lerp(0.005, 0.015, img.gait)
        wobble = Math.sin(img.phase) * lerp(0.022, 0.055, img.gait)
      }
      img.setDisplaySize(w, ((w * cuts[kind][3]) / cuts[kind][2]) * (1 + wobble))
      img.setAngle(body.hp ? 0 : -74)
      img.setAlpha(!body.hp || ('online' in body && !body.online) ? 0.52 : 1)
      img.setDepth(img.y + 1)
      // Canvas 可直接缩放圆弧，避免 fillEllipse 为每个影子每帧生成 32 个顶点。
      this.shadows
        .save()
        .translateCanvas(img.x, img.y + w * 0.22)
        .scaleCanvas(0.74, 0.27)
        .fillCircle(0, 0, w / 2)
        .restore()
      if (kind === 0) {
        this.shadows
          .lineStyle(2, input ? 0x7effd6 : 0xfad77d, 0.75)
          .strokeEllipse(img.x, img.y + 18, w * 0.84, 22)
      }
    }
    update(t: number, delta: number) {
      const f = source.frame()
      if (!f) return
      this.now = t
      this.delta = delta
      this.gaitBlend = 1 - Math.exp(-delta / 80)
      if (this.current !== f) {
        this.current = f
        this.eventsFx.push(...f.fx.map((e) => ({ ...e, born: t })))
        if (f.fx.some((e) => e.value && e.kind !== 'heal')) sound('hit')
      }
      if (this.eventsFx.length) this.eventsFx = this.eventsFx.filter((fx) => t - fx.born < 450)
      this.shadows.clear().fillStyle(0x000d14, 0.43)
      this.live.clear()
      const local = source.me()
      const dir = source.dir()
      this.movement.update(t, f, local, dir)
      for (const p of f.players) this.actor(p, 0, 79, p.id === local?.id ? dir : undefined)
      const cam = this.cameras.main
      const own = this.units.get(local?.id || '')
      cam.setZoom(
        Math.max(
          cam.width / SIZE,
          cam.height / SIZE,
          Math.min(cam.width / 660, cam.height / 530, Math.max(cam.width / 1220, cam.height / 960, 0.72))
        )
      )
      cam.centerOn(own?.x ?? MID, own?.y ?? MID)
      // Phaser 渲染前才更新 worldView。用已限制在地图内的滚动位置计算本帧范围。
      this.visibleArea.setTo(
        cam.scrollX + (cam.width - cam.displayWidth) / 2,
        cam.scrollY + (cam.height - cam.displayHeight) / 2,
        cam.displayWidth,
        cam.displayHeight
      )
      for (const e of f.enemies) {
        // 为精灵、血条和插值留出余量。蛟王突进时始终保留原有插值。
        if (e.kind === 4 || inView(this.visibleArea, e, 120)) this.actor(e, e.kind + 1, enemyWidths[e.kind])
      }
      this.units.forEach((img, id) => {
        if (!this.live.has(id)) {
          this.units.delete(id)
          this.spare.push(img.setVisible(false))
        }
      })
    }
    foreground() {
      const f = this.current
      if (!f) return
      const c = this.game.canvas.getContext('2d')!
      const camera = this.cameras.main
      const view = camera.worldView
      const t = this.now * 0.001
      c.save()
      // worldView 会取整，用镜头的浮点中心让前景与精灵保持对齐。
      c.translate(Math.round(camera.centerX), Math.round(camera.centerY))
      c.scale(camera.zoom, camera.zoom)
      c.translate(-camera.midPoint.x, -camera.midPoint.y)
      c.textAlign = 'center'
      const trial = f.realm?.trial
      if (trial && trial.held < SEAL_SECONDS) {
        for (const [i, seal] of seals.entries()) {
          const color = trial.occupied[i] ? '#74f9db' : '#ffdc86'
          point(c, seal, SEAL_RADIUS, color + '26')
          ring(c, seal, SEAL_RADIUS, color, source.motion() ? t * 0.25 : 0)
          c.beginPath()
          c.arc(seal.x, seal.y, SEAL_RADIUS + 5, -TAU / 4, TAU * (trial.held / SEAL_SECONDS - 0.25))
          c.strokeStyle = '#9cffdd'
          c.lineWidth = 5
          c.stroke()
        }
      }
      for (const z of f.zones) {
        if (z.from) line(c, z.from, z, '#ff342775', z.r * 2)
        point(c, z, z.r, '#ff252557')
        c.lineWidth = 3
        point(c, z, z.r, '#ff907a', true)
        point(c, z, Math.max(0, z.r * (1 - (z.until - f.time) / 1.2)), '#ff432d92')
      }
      for (const d of f.drops) if (inView(view, d, 9)) gem(c, d)
      for (const shot of f.shots) {
        const s = this.movement.shot(shot)
        if (!inView(view, s, 11)) continue
        point(c, s, 10, '#e6593a')
        point(c, s, 6, '#fff29d')
      }
      for (const e of f.enemies) {
        const img = this.units.get(e.id)
        if (!img) continue
        if (e.hp < e.max && e.kind !== 4) {
          const y = img.y - img.displayHeight * 0.68
          c.fillStyle = '#03131a'
          c.fillRect(img.x - 16, y, 32, 4)
          c.fillStyle = e.ice ? '#8ff9fc' : e.fire ? '#ffab56' : '#ef7057'
          c.fillRect(img.x - 16, y, (32 * e.hp) / e.max, 3)
        }
        if (e.fire || e.ice) point(c, img, 5, e.ice ? '#93efff' : '#ff7042')
        if (e.seeded) point(c, { x: img.x + 10, y: img.y }, 4, '#ffbcd7')
        if (e.mired) {
          c.beginPath()
          c.ellipse(img.x, img.y + 12, 23, 8, 0, 0, TAU)
          c.fillStyle = '#896533aa'
          c.fill()
          c.strokeStyle = reactions.mire.color
          c.lineWidth = 2
          c.stroke()
        }
      }
      // 在窄屏上地图会缩小，道号和救援提示仍要能辨认。
      const nameSize = Math.max(14, Math.ceil(11 / camera.zoom))
      for (const p of f.players) {
        const img = this.units.get(p.id)
        if (!img) continue
        const mine = p.id === source.me()?.id
        const guard = p.skills.guard
        if (p.hp) {
          if (p.skills.yin) ring(c, img, 101 + p.skills.yin * 14, '#bdfde072', -t * 0.44)
          if (guard)
            for (let i = 0; i < guard + 2; i++) {
              const a = t * 2.8 + (TAU * i) / (guard + 2)
              blade(
                c,
                { x: img.x + Math.cos(a) * (70 + 6 * guard), y: img.y + Math.sin(a) * (70 + 6 * guard) },
                a + Math.PI / 2,
                '#fed067'
              )
            }
          if (p.safe) {
            c.lineWidth = 2
            point(c, img, 41, '#7efde3', true)
          }
        } else {
          c.lineWidth = 2
          point(c, img, 86, '#f4d27c89', true)
          c.beginPath()
          c.arc(img.x, img.y, 42, -Math.PI / 2, (TAU * p.rescue) / 3 - Math.PI / 2)
          c.strokeStyle = '#9cffdd'
          c.lineWidth = 6
          c.stroke()
        }
        const text = !p.online ? '断线中' : p.hp ? p.name : '靠近救援'
        c.lineWidth = 3
        c.strokeStyle = '#03121d'
        c.fillStyle = tints[p.slot]
        c.font = `bold ${nameSize}px sans-serif`
        c.strokeText(text, img.x, img.y - 56, 150)
        c.fillText(text, img.x, img.y - 56, 150)
        if (!mine) {
          c.fillStyle = '#021820'
          c.fillRect(img.x - 26, img.y - 50, 52, 5)
          c.fillStyle = tints[p.slot]
          c.fillRect(img.x - 26, img.y - 50, (52 * p.hp) / p.max, 4)
        }
      }
      const details = source.details()
      for (const fx of this.eventsFx) {
        // 连线可能穿过视野，雷光则会从目标上方 265 步处劈下。
        if (fx.from || inView(view, fx, Math.max(280, (fx.r ?? 0) + 4))) effects(c, fx, this.now, details)
      }
      // Off-camera threats and downed teammates still need to be discoverable.
      const marker = (p: Pt, name: string, color: string) => {
        if (view.contains(p.x, p.y)) return
        const dx = p.x - view.centerX,
          dy = p.y - view.centerY
        const k = Math.min((view.width * 0.38) / Math.abs(dx), (view.height * 0.31) / Math.abs(dy))
        c.save()
        c.translate(view.centerX + dx * k, view.centerY + dy * k)
        const scale = Math.max(1, 0.72 / camera.zoom)
        c.scale(scale, scale)
        c.font = 'bold 17px sans-serif'
        c.lineWidth = 4
        c.strokeStyle = '#05202d'
        c.fillStyle = color
        c.strokeText(name, 0, 6)
        c.fillText(name, 0, 6)
        c.rotate(Math.atan2(dy, dx))
        c.beginPath()
        c.moveTo(34, 0)
        c.lineTo(20, -8)
        c.lineTo(20, 8)
        c.closePath()
        c.stroke()
        c.fill()
        c.restore()
      }
      for (const e of f.enemies) if (e.kind === 4) marker(e, '蛟王', '#ffab6f')
      if (trial && trial.held < SEAL_SECONDS)
        for (const [i, seal] of seals.entries()) if (!trial.occupied[i]) marker(seal, '阵眼', '#ffdc86')
      for (const p of f.players) if (!p.hp && p.online) marker(p, '救援', tints[p.slot])
      if (source.motion())
        for (const mote of motes) {
          if (!inView(view, mote, 30)) continue
          const { x, y, i } = mote
          point(c, { x: x + Math.sin(t + i) * 12, y: y + Math.sin(t * 0.8 + i * 3) * 27 }, 1.6, '#ffdc78b3')
        }
      c.restore()
    }
  }
  const app = new Phaser.Game({
    type: Phaser.CANVAS,
    parent,
    backgroundColor: '#08202a',
    banner: false,
    scale: { mode: Phaser.Scale.RESIZE, width: parent.clientWidth, height: parent.clientHeight },
    scene: Field,
    audio: { noAudio: true },
    input: { keyboard: false, mouse: false, touch: false },
    fps: { target: 60, limit: source.powerSaving ? 30 : 0 }
  })
  // 旋转屏幕时 Phaser 可能先用旧尺寸刷新，再更新容器缓存，导致画布落后一次旋转。
  const resize = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = parent
    if (!app.canvas || !clientWidth || !clientHeight) return
    if (app.canvas.width === clientWidth && app.canvas.height === clientHeight) return
    app.scale.getParentBounds()
    app.scale.refresh()
  })
  resize.observe(parent)
  return () => {
    resize.disconnect()
    app.destroy(true)
  }
}
