import type { Pt } from '../../../packages/protocol'

export const stickRadius = 36

export function dragStick(base: Pt, x: number, y: number) {
  const dx = x - base.x
  const dy = y - base.y
  const scale = Math.max(stickRadius, Math.hypot(dx, dy))
  const joy = { x: dx / scale, y: dy / scale }
  // 指尖超出摇杆半径时，底座跟随，回拨距离不再受之前拖了多远影响。
  if (scale > stickRadius) base = { x: x - joy.x * stickRadius, y: y - joy.y * stickRadius }
  return { base, joy }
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
