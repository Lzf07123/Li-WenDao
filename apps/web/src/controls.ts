import type { Pt } from '../../../packages/protocol'

export const stickRadius = 36
const deadZone = 3

export function stickOrigin(x: number, y: number, bounds: Pt & { width: number; height: number }) {
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  const radius = Math.min(bounds.width, bounds.height) / 2
  // 按在摇杆内可直接推向目标方向，空白处则从落指点开始拖动。
  return Math.hypot(x - center.x, y - center.y) <= radius ? center : { x, y }
}

export function dragStick(base: Readonly<Pt>, x: number, y: number): Pt {
  const dx = x - base.x
  const dy = y - base.y
  const distance = Math.hypot(dx, dy)
  // 只限制内圈行程。拖出外圈后仍以同一个中心计算方向。
  if (distance <= deadZone) return { x: 0, y: 0 }
  const strength = Math.min((distance - deadZone) / (stickRadius - 2 * deadZone), distance / stickRadius, 1)
  return { x: (dx / distance) * strength, y: (dy / distance) * strength }
}

export function direction(down: Set<string>, joy: Pt) {
  let x = 0
  let y = 0
  // Set 保留按下顺序。同轴以最后按下的键为准，松开它后恢复仍按住的键。
  for (const key of down) {
    if (key === 'KeyD' || key === 'ArrowRight') x = 1
    if (key === 'KeyA' || key === 'ArrowLeft') x = -1
    if (key === 'KeyS' || key === 'ArrowDown') y = 1
    if (key === 'KeyW' || key === 'ArrowUp') y = -1
  }
  x += joy.x
  y += joy.y
  const n = Math.max(1, Math.hypot(x, y))
  return { x: x / n, y: y / n }
}
