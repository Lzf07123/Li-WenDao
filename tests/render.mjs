// Isolate the same Phaser renderer with synthetic 15 Hz snapshots in headless Chromium.
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
    import {mount} from './apps/web/src/field'
    import {InputStream} from './apps/web/src/commands'
    import {RATE,pace} from './packages/game-config'
    import {demo} from './tests/fixture'
    const b = demo(4)
    while(b.enemies.length<150)b.spawn(b.enemies.length%4,b.enemies.length%4,120+b.enemies.length*1.25)
    for (const p of b.heroes){p.skills.yin=3;p.skills.guard=2}
    let frame=b.frame(b.heroes[0])
    const initial=frame.enemies
    const start=frame.players[0].x
    const inputs=new InputStream(frame.stream)
    let dir=1,tick=0,ack
    let packet=inputs.poll({x:dir,y:0},performance.now()).packet
    setInterval(()=>{
      const t=performance.now()/700
      const hero=frame.players[0]
      if(packet && packet.seq!==ack?.seq)ack={seq:packet.seq,tick}
      tick+=2
      frame={...frame,time:tick/RATE,input:ack,
        players:[{...hero,x:hero.x+dir*pace(0)*2/RATE},...frame.players.slice(1)],
        enemies:initial.map((e,i)=>({...e,x:e.x+60*Math.sin(i+t),y:e.y+60*Math.cos(i+t)}))}
      inputs.acknowledge(ack)
      const x=frame.players[0].x
      if(Math.abs(x-start)>=pace(0))dir=Math.sign(start-x)
      packet=inputs.poll({x:dir,y:0},performance.now()).packet
    },2000/RATE)
    const samples = window.samples = []
    function readFrame() {
      const at = performance.now()
      // 统计 Phaser 读取快照到本次同步绘制结束的耗时，不包含 GPU 呈现。
      queueMicrotask(() => samples.push({at, cost: performance.now() - at}))
      return frame
    }
    mount(document.body,{frame:readFrame,me:()=>frame.players[0],dir:()=>inputs.read({x:dir,y:0}),details:()=>true,motion:()=>true})
  `
  },
  bundle: true,
  minify: true,
  platform: 'browser',
  write: false
})
const b = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
})
try {
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 390, height: 844 }
  ]) {
    const p = await b.newPage({ viewport })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route('http://render.local/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body style="margin:0;height:100vh;overflow:hidden"></body>'
        })
      if (['/art/sprites.webp', '/art/bamboo.webp'].includes(path))
        return route.fulfill({ path: 'apps/web/public' + path })
      return route.abort()
    })
    await p.goto('http://render.local/')
    await p.addScriptTag({ content: bundle.outputFiles[0].text })
    await p.waitForSelector('canvas')
    await p.waitForTimeout(1500)
    const result = await p.evaluate(
      () =>
        new Promise((resolve) => {
          window.samples.length = 0
          const start = performance.now()
          let frames = 0
          const onFrame = () => {
            const elapsed = performance.now() - start
            if (elapsed >= 5000) return resolve(((frames * 1000) / elapsed).toFixed(1))
            frames++
            requestAnimationFrame(onFrame)
          }
          requestAnimationFrame(onFrame)
        })
    )
    if (errors.length) throw Error(errors.join(','))
    const samples = await p.evaluate(() => window.samples)
    if (samples.length < 2) throw Error('未采集到连续战场帧')
    const gaps = samples.slice(1).map(({ at }, i) => at - samples[i].at)
    const costs = samples.map(({ cost }) => cost)
    function percentiles(values) {
      values.sort((a, b) => a - b)
      return [0.5, 0.95, 0.99].map((q) => values[Math.ceil(values.length * q) - 1].toFixed(2))
    }
    console.log(viewport, result, 'rAF/s', {
      'frame interval ms (p50, p95, p99)': percentiles(gaps),
      'scene work ms (p50, p95, p99)': percentiles(costs),
      'intervals > 33.33 ms': gaps.filter((ms) => ms > 1000 / 30).length
    })
    await p.close()
  }
} finally {
  await b.close()
}
