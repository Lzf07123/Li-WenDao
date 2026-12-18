import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  args: ['--disable-dev-shm-usage']
})
const errors = []
const url = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const screenshots = process.env.SCREENSHOT_DIR ?? 'screenshots'
mkdirSync(screenshots, { recursive: true })
const snap = (p, name) => p.screenshot({ path: screenshots + '/' + name + '.png', animations: 'disabled' })
const button = (p, name) => p.getByRole('button', { name, exact: true }).click()
async function visit(i) {
  const mobile = i === 1
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 },
    hasTouch: mobile,
    isMobile: mobile
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(15000)
  await page.goto(url)
  await page.getByText('已连接').waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(
      ['/art/dusk.webp', '/art/sprites.webp'].map((src) => {
        const i = new Image()
        i.src = src
        return i.decode()
      })
    )
  })
  if (i < 2) await snap(page, mobile ? 'mobile' : 'menu')
  await page.getByLabel('道号', { exact: true }).fill(['云中客', '竹间月', '听雨客', '江上雪'][i])
  return page
}
async function checkParty([host, mobile, friend, match]) {
  await button(host, '多人组队')
  await button(host, '创建房间')
  const code = await host.locator('.copy strong').innerText()
  await button(host, '邀请好友')
  const link = await host.locator('.invitation small').innerText()
  const target = new URL(link)
  assert.equal(target.search, '')
  assert.match(target.hash, /^#invite=[a-f0-9-]{36}$/)
  await friend.goto(link)
  await friend.getByText('云中客 邀你同行').waitFor()
  assert.equal(new URL(friend.url()).hash, '')
  assert.equal(await host.locator('.seat.empty').count(), 3)
  await friend.getByRole('dialog').getByLabel('道号').fill('听雨客')
  await button(friend, '接受邀请')
  assert.equal(await friend.locator('.copy strong').innerText(), code)
  await button(mobile, '多人组队')
  await button(mobile, '公共大厅')
  await mobile.getByText('当前模式暂无队伍招募').waitFor()
  await button(host, '公开招募')
  await host.getByText('公开房间', { exact: true }).waitFor()
  await button(mobile, '刷新')
  const listing = mobile.getByRole('button', { name: /云中客.*加入/ })
  await listing.waitFor()
  await snap(mobile, 'public-touch')
  await listing.tap()
  assert.equal(await mobile.locator('.copy strong').innerText(), code)
  await button(match, '多人组队')
  await button(match, '公共大厅')
  await button(match, '快速匹配')
  assert.equal(await match.locator('.copy strong').innerText(), code)
  await host.locator('.seat.empty').waitFor({ state: 'detached' })
  for (const p of [match, mobile, friend, host]) {
    await p.locator('.lobby button.text').filter({ hasText: '离开房间' }).click()
    await p.getByText('单人修炼').waitFor()
  }
}
async function checkRealm(host, mobile) {
  await host.getByRole('button', { name: /秘境寻仙/ }).click()
  await host.getByLabel('秘境种子').fill('2026')
  await button(host, '分支图')
  const preview = host.getByRole('dialog', { name: '秘境分支图' })
  assert.equal(await preview.locator('.forks').count(), 3)
  const fork = await preview.locator('.forks > span').first().locator('span').allTextContents()
  assert.deepEqual(fork.sort(), ['商人', '试炼'])
  await button(host, '选用此种子')
  assert.equal(await host.getByLabel('秘境种子').inputValue(), '2026')
  await snap(host, 'realm-menu')
  await button(host, '多人组队')
  await button(host, '创建房间')
  const code = await host.locator('.copy strong').innerText()
  await button(mobile, '多人组队')
  await mobile.getByLabel('房间码', { exact: true }).fill(code)
  await button(mobile, '加入房间')
  await mobile.getByText(/三层同行/).waitFor()
  await button(mobile, '查看分支图')
  await mobile.getByRole('dialog').getByText(/种子 2026/).waitFor()
  await button(mobile, '返回房间')
  await button(mobile, '准备就绪')
  await button(host, '进入秘境')
  await mobile.getByText('择路而行').waitFor()
  await mobile.reload()
  await mobile.getByText('择路而行').waitFor()
  await button(host, '投票试炼')
  await mobile.locator('.voters').getByText('云中客').waitFor()
  await snap(host, 'realm-voted')
  await snap(mobile, 'realm-vote-touch')
  await mobile.getByRole('button', { name: '投票商人' }).tap()
  for (const p of [host, mobile]) await p.getByText(/分守两处阵眼/).waitFor()
  await mobile.locator('canvas').waitFor()
  await mobile.waitForTimeout(800)
  await snap(mobile, 'realm-trial-touch')
  await snap(host, 'realm-trial')
  await button(mobile, '退出秘境')
  await button(mobile, '确认退出')
  await host.getByText(/守任一阵眼/).waitFor()
  await host.keyboard.down('KeyD')
  await host.waitForTimeout(500)
  await host.keyboard.up('KeyD')
  await host.getByText(/阵眼已点亮/).waitFor()
  await button(host, '退出秘境')
  await button(host, '确认退出')

  // 同一颗种子改走商人，开局即有三选一。在摇杆保持拖动时用独立触点选招。
  await mobile.setViewportSize({ width: 320, height: 568 })
  await mobile.getByRole('button', { name: /秘境寻仙/ }).tap()
  await mobile.getByLabel('秘境种子').fill('2026')
  await button(mobile, '单人修炼')
  await mobile.getByRole('button', { name: '投票商人' }).tap()
  const cards = mobile.locator('.pickRow button')
  await cards.first().waitFor()
  assert.equal(await cards.count(), 3)
  const stick = mobile.locator('.stick')
  const left = await stick.boundingBox()
  const portrait = await Promise.all((await cards.all()).map((card) => card.boundingBox()))
  assert.ok(left.x + left.width <= portrait[0].x)
  assert.ok(portrait.every((r) => r.y === portrait[0].y && r.width >= 44 && r.height >= 44))
  assert.ok(portrait[2].x + portrait[2].width <= 320)
  const description = mobile.locator('.pickRow button > span').first()
  assert.equal(await description.isVisible(), false)
  await mobile.getByRole('button', { name: '详情', exact: true }).tap()
  await description.waitFor()
  await mobile.getByRole('button', { name: '稍后', exact: true }).tap()
  await button(mobile, '游戏设置')
  await mobile.getByRole('checkbox', { name: /右手摇杆/ }).check()
  await button(mobile, '完成')
  await mobile.setViewportSize({ width: 568, height: 320 })
  await mobile.locator('.field canvas[width="568"][height="320"]').waitFor()
  const right = await stick.boundingBox()
  assert.ok(right.x > 284)
  await mobile.mouse.move(right.x + right.width / 2, right.y + right.height / 2)
  await mobile.mouse.down()
  await mobile.mouse.move(right.x + 10, right.y + right.height / 2)
  assert.deepEqual(await stick.boundingBox(), right)
  const knob = await stick.locator('i').boundingBox()
  const centerX = right.x + right.width / 2
  // 鼠标落点可能取整，底座布局保留亚像素。
  assert.ok(Math.abs(knob.x + knob.width / 2 - (centerX - 36)) < 0.5)
  await mobile.getByRole('button', { name: /功法突破/ }).tap()
  await cards.first().waitFor()
  assert.equal(await description.isVisible(), false)
  const row = await mobile.locator('.pickRow').boundingBox()
  assert.ok(row.x + row.width < 568 / 2 && row.y > 320 / 2)
  // 模拟第二触点松开时浏览器没有合成 click，滑出按钮应取消，原地松开应展开。
  const details = mobile.getByRole('button', { name: '详情', exact: true })
  const box = await details.boundingBox()
  const finger = {
    pointerType: 'touch',
    pointerId: 3,
    isPrimary: false,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2
  }
  await details.dispatchEvent('pointerdown', finger)
  await details.dispatchEvent('pointerup', { ...finger, clientY: box.y - 4 })
  assert.equal(await description.isVisible(), false)
  await details.dispatchEvent('pointerdown', finger)
  await details.dispatchEvent('pointerup', finger)
  await description.waitFor()
  await mobile.getByRole('button', { name: '简略', exact: true }).tap()
  await cards.first().tap()
  // 首张也可能是初始功法升到二重。
  await mobile.locator('.known > div:nth-child(2), .known small:text-is("2")').first().waitFor()
  assert.equal(await mobile.locator('.stick.dragging').count(), 1)
  assert.deepEqual(await stick.locator('i').boundingBox(), knob)
  await mobile.mouse.up()
  assert.equal(await mobile.locator('.stick.dragging').count(), 0)
  assert.deepEqual(await stick.boundingBox(), right)
  const released = await stick.locator('i').boundingBox()
  assert.equal(released.x + released.width / 2, centerX)
  await button(mobile, '退出秘境')
  await button(mobile, '确认退出')
}
async function checkPolling() {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    // 模拟网关拒绝 WebSocket 握手。
    window.WebSocket = class {
      constructor() {
        queueMicrotask(() => this.onerror(new Event('error')))
      }
    }
  })
  await page.goto(url)
  await page.getByText('已连接').waitFor()
  await page.getByLabel('道号', { exact: true }).fill('行云')
  await button(page, '单人修炼')
  await page.locator('.meter.health').first().waitFor()
  // 暂扣第一个移动 POST 的回包，保活和松手都应在它返回前送达。
  const release = Promise.withResolvers()
  await page.route('**/socket.io/**', async (route) => {
    if (!route.request().postData()?.includes('player:input')) return route.continue()
    const response = await route.fetch()
    await release.promise
    await route.fulfill({ response })
  })
  const sent = (x) =>
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/input' && r.request().postDataJSON().input.x === x
    )
  try {
    const keepAlive = sent(1)
    await page.keyboard.down('KeyD')
    assert.equal((await keepAlive).status(), 204)
    const stop = sent(0)
    await page.keyboard.up('KeyD')
    assert.equal((await stop).status(), 204)
  } finally {
    release.resolve()
  }
  await button(page, '退出秘境')
  await button(page, '确认退出')
  await page.getByText('单人修炼').waitFor()
  await page.close()
}
try {
  const pages = await Promise.all([0, 1, 2, 3].map(visit))
  const [host, mobile] = pages
  await button(host, '玩法指南')
  await button(host, '查阅功法图鉴')
  await host.getByText(/进化为/).waitFor()
  await host.getByText('五行属金 · 剑').waitFor()
  await host.getByText('冰剑碎冰').waitFor()
  await host.getByText('金火熔金').waitFor()
  await snap(host, 'manual')
  await host.getByRole('button', { name: /回春诀/ }).click()
  await host.getByText('火木燎原').waitFor()
  await host.getByRole('button', { name: /长生诀/ }).click()
  await host.getByText('五行属土 · 气血').waitFor()
  assert.equal(await host.locator('.recipe').count(), 0)
  await button(host, '关闭')
  await button(mobile, '功法图鉴')
  await mobile.getByRole('button', { name: /玄冰诀/ }).tap()
  await mobile.getByText('水雷传导').waitFor()
  await mobile.getByText('水土泥沼').waitFor()
  await mobile.getByText('冰剑碎冰').scrollIntoViewIfNeeded()
  assert.ok(await mobile.locator('.manual').evaluate((node) => node.scrollWidth <= node.clientWidth))
  await snap(mobile, 'manual-touch')
  await button(mobile, '关闭')
  await checkParty(pages)
  await button(host, '多人组队')
  await button(host, '创建房间')
  const code = await host.locator('.copy strong').innerText()
  for (const p of pages.slice(1)) {
    await button(p, '多人组队')
    await p.getByLabel('房间码', { exact: true }).fill(code)
    await button(p, '加入房间')
    await button(p, '准备就绪')
  }
  await host.locator('.seat.empty').waitFor({ state: 'detached' })
  await snap(host, 'lobby')
  await button(host, '进入秘境')
  for (const p of pages) await p.locator('.field canvas').waitFor()
  await host.keyboard.down('KeyA')
  await mobile.touchscreen.tap(100, 500)
  await mobile.mouse.move(78, 600)
  await mobile.mouse.down()
  await mobile.mouse.move(150, 602)
  await host.waitForTimeout(1600)
  await host.keyboard.up('KeyA')
  await mobile.mouse.up()
  await snap(host, 'battle')
  await snap(mobile, 'touch')
  assert.equal(await host.locator('.team').count(), 3)
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 390, height: 844 }
  ]) {
    await mobile.setViewportSize(viewport)
    await mobile.locator(`.field canvas[width="${viewport.width}"][height="${viewport.height}"]`).waitFor()
    if (viewport.width > viewport.height) await snap(mobile, 'landscape')
  }
  await mobile.reload()
  await mobile.locator('.field canvas').waitFor()
  await host.locator('.team:nth-of-type(4)').waitFor()
  await host.waitForTimeout(1200)
  await snap(mobile, 'rejoin')
  for (const p of pages) {
    await button(p, '退出秘境')
    await button(p, '确认退出')
    await p.getByText('单人修炼').waitFor()
  }
  await button(host, '单人修炼')
  await host.locator('canvas').waitFor()
  await host.waitForTimeout(2000)
  await snap(host, 'solo')
  await button(host, '退出秘境')
  await button(host, '确认退出')
  await checkRealm(host, mobile)
  await checkPolling()
  assert.deepEqual(errors, [])
  console.log('Desktop + touch + manual + invite + lobby + match + gameplay + solo + realm + polling passed')
} finally {
  await browser.close()
}
