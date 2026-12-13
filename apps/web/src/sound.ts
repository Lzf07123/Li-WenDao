// Small pentatonic plucked-string synth. Audio is only started by a user gesture.
let ctx: AudioContext | undefined,
  bus: GainNode,
  beat = 0,
  last = 0
const melody = [
  0, 7, 12, 14, 16, -1, 14, 12, 9, -1, 7, 4, 2, -1, -1, -1, 4, 7, 9, 14, 12, -1, 7, 4, 2, 4, 7, 2, 0, -1, -1,
  -1
]
function pluck(hz: number, d: number, volume: number, delay = 0) {
  if (!ctx || ctx.state !== 'running') return
  const t = ctx.currentTime + delay
  for (const [harmonic, gain] of [
    [1, 1],
    [2, 0.25],
    [3, 0.07]
  ]) {
    const oscillator = ctx.createOscillator(),
      env = ctx.createGain()
    oscillator.frequency.value = hz * harmonic
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(volume * gain, t + 0.018)
    env.gain.exponentialRampToValueAtTime(0.0001, t + d / harmonic)
    oscillator.connect(env).connect(bus)
    oscillator.start(t)
    oscillator.stop(t + d)
  }
}
export function audio(volume: number) {
  if (!window.AudioContext) return
  if (!ctx) {
    ctx = new AudioContext()
    bus = ctx.createGain()
    bus.connect(ctx.destination)
    setInterval(() => {
      if (document.hidden || !bus.gain.value) return
      const n = melody[beat % melody.length]
      if (n >= 0) pluck(196 * 2 ** (n / 12), 2, 0.095)
      if (beat % 8 === 0) pluck([98, 73.42, 82.4, 98][(beat / 8) % 4], 3.8, 0.1)
      beat++
    }, 520)
  }
  ctx.resume().catch(() => {})
  bus.gain.value = volume / 100
}
export function sound(event: string) {
  if (event === 'level' || event === 'won') {
    ;[392, 494, 587, 784].forEach((f, i) => pluck(f, 1.1, 0.14, i * 0.1))
  } else if (event === 'boss' || event === 'lost') {
    ;[98, 110, 73].forEach((f, i) => pluck(f, 2, 0.23, i * 0.24))
  } else if (event === 'hit') {
    if (performance.now() - last < 170) return
    last = performance.now()
    pluck(740, 0.09, 0.045)
    pluck(1109, 0.13, 0.025, 0.018)
  } else pluck(587, 0.28, 0.08)
}
