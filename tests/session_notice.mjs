// Both browser identities belong to a disposable loopback fixture. The phone's
// existing /info poll supplies all the session samples, including invalid ones.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const page = await phone()
  const initial = await page.request.get(new URL('/api/info', page.url()).href).then((r) => r.json())
  const folder = process.env.ORBIT_SESSION_SHOTS
  const base = { ...initial, version: (folder && process.env.ORBIT_SESSION_VERSION) || initial.version }
  assert.equal(base.view, board.view)
  assert.equal(initial.sessionMinutes, 480)
  const local = await pc.request.get(new URL('/api/info', pc.url()).href).then((r) => r.json())
  assert.equal(local.sessionMinutes, undefined)
  await pc.route('**/api/info', (r) => r.fulfill({ json: { ...local, sessionMinutes: 1 } }))
  await pc.reload()
  await pc.locator('.orbit-hero').waitFor()
  await button(pc, '同步设置').click()
  await pc.locator('.data-info').waitFor()
  assert.equal(await pc.locator('.mc-time,.mc-notice').count(), 0)

  let data = { ...base, sessionMinutes: 145 }
  let reads = 0
  let down = false
  const unexpected = []
  await page.route('**/api/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.slice(5)
    if (path === 'info' && req.method() === 'GET') {
      reads++
      return route.fulfill({ json: data })
    }
    if (path === 'board' && req.method() === 'GET')
      return down
        ? route.fulfill({ status: 503, json: {} })
        : route.fulfill({ json: { ...board, view: req.headers()['x-orbit-view'] } })
    if (path === 'collab/summary' || path === 'control/summary')
      return route.fulfill({ json: { projects: [] } })
    if (path === 'search' && req.method() === 'POST' && req.postDataJSON().q === '海报')
      return route.fulfill({ json: [] })
    if (path.startsWith('image/') && req.method() === 'GET') return route.fallback()
    unexpected.push([req.method(), path])
    return route.abort()
  })
  await page.clock.install()
  const home = page.locator('.orbit-hero')
  const dialog = page.getByRole('dialog', { name: '同步设置' })
  const card = dialog.getByRole('region', { name: '当前连接' })
  const time = card.locator('.mc-time')
  const note = page.getByRole('region', { name: '外出访问到期提醒' })
  const close = button(page, '收起外出访问提醒')
  async function poll(sessionMinutes, fields = {}) {
    data = { ...base, sessionMinutes, ...fields }
    const count = reads
    const pending = page.waitForResponse('**/api/info')
    await page.clock.fastForward(4100)
    await (await pending).finished()
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.equal(reads, count + 1)
  }
  async function layout(width, height, name = '') {
    await page.setViewportSize({ width, height })
    await inspect(page)
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.topbar,.mc-notice,.mc-notice *,.mobile-connection,.mobile-connection *',
        ),
      ]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    )
    assert.deepEqual(overflow, [])
    if (!folder || !name) return
    await mkdir(folder, { recursive: true })
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.activeElement?.blur())
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(folder + '/' + name + '971.webp')
  }
  async function settings() {
    await button(page, '同步设置').click()
    await card.waitFor()
  }
  const hidden = async () => assert.equal(await page.locator('.mc-time,.mc-notice').count(), 0)
  await page.reload()
  await home.waitFor()
  await settings()
  assert.match(await time.innerText(), /还剩约 2 小时 25 分钟[\s\S]*设备验证、项目信任与本次接管/)
  assert.equal(await time.getByRole('button').count(), 0)
  assert.equal(await time.getByRole('link').count(), 0)
  await layout(390, 958, 'sessionphone')
  await poll(479)
  await layout(320, 568)
  await layout(720, 320)
  for (const [n, text] of [
    [480, '8 小时'],
    [61, '1 小时 1 分钟'],
    [60, '1 小时'],
    [59, '59 分钟'],
    [11, '11 分钟'],
  ]) {
    await poll(n)
    assert.equal((await time.locator('strong').innerText()).trim(), '本次外出访问还剩约 ' + text)
    assert.equal(await page.locator('.mc-notice').count(), 0)
  }
  for (const n of [undefined, null, false, '1', 1.5, 0, -1, 481]) {
    await poll(n)
    await hidden()
  }
  await poll(1, { app: 'unverified' })
  await hidden()
  await page.keyboard.press('Escape')
  await layout(1366, 904)
  const search = page.getByLabel('搜索任务', { exact: true })
  await search.fill('海报')
  await poll(10)
  assert.match(await note.innerText(), /还剩约 10 分钟[\s\S]*未发送/)
  assert.equal(await search.inputValue(), '海报')
  assert.ok(await search.evaluate((el) => el === document.activeElement))
  const line = await note.getByRole('status').elementHandle()
  await poll(9)
  assert.ok(await note.getByRole('status').evaluate((el, prior) => el === prior, line))
  await search.fill('')
  await search.blur()
  await layout(1366, 904, 'sessionwide')
  await layout(320, 640)
  const saved = () =>
    page.evaluate(() =>
      [localStorage, sessionStorage].map((store) =>
        Object.entries(store)
          .filter(([key]) => !key.startsWith('orbit.recap.'))
          .sort(),
      ),
    )
  const before = await saved()
  const count = reads
  await close.press('Enter')
  await hidden()
  assert.deepEqual(await saved(), before)
  assert.equal(reads, count)
  await poll(8)
  await hidden()
  // The existing visibility handler owns both the privacy shield and the
  // one foreground recheck. A dismissed reminder must stay dismissed.
  const asleep = reads
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.locator('html[data-shield]').waitFor({ state: 'attached' })
  await page.clock.fastForward(8100)
  assert.equal(reads, asleep)
  const resume = page.waitForResponse('**/api/info')
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await (await resume).finished()
  await page.locator('html[data-shield]').waitFor({ state: 'detached' })
  assert.equal(reads, asleep + 1)
  await hidden()
  await settings()
  assert.match(await time.innerText(), /还剩约 8 分钟/)
  await dialog.getByRole('switch', { name: '夜间模式' }).click()
  await page.keyboard.press('Escape')
  await poll(2)
  await hidden()
  await poll(1)
  assert.match(await note.innerText(), /还剩不到 1 分钟[\s\S]*未发送/)
  await layout(320, 568)
  await layout(390, 844, 'sessionnight')
  await close.click()
  await poll(1)
  await hidden()
  // A new verified view starts with its own notices, including when an
  // expired session and new connection arrive in consecutive foreground polls.
  await poll(4, { view: 'd'.repeat(24) })
  await note.getByText('本次外出访问还剩约 4 分钟').waitFor()
  await close.click()
  await poll(4, { verification: 'chatgpt' })
  await note.waitFor()
  await settings()
  await card.getByText('需 ChatGPT 验证').waitFor()
  assert.match(await time.innerText(), /还剩约 4 分钟/)
  await page.keyboard.press('Escape')
  for (const fields of [
    { transport: 'lan', verification: undefined },
    { verification: undefined },
    { view: undefined },
  ]) {
    await poll(1, fields)
    await home.waitFor()
    await settings()
    await hidden()
    await page.keyboard.press('Escape')
  }
  await poll(1, { role: 'guest' })
  await button(page, '进入任务看板').waitFor()
  await hidden()
  await poll(1)
  await note.waitFor()
  down = true
  await poll(1)
  await page.locator('.warn').waitFor()
  await settings()
  await hidden()
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.getByText('暂时连不上电脑', { exact: true }).waitFor()
  await hidden()
  assert.deepEqual(unexpected, [])
  console.log('✓ 手机外出会话 · 原有轮询、两级收起、无额外请求 · 范围与离线隔离 · 宽窄屏及夜间模式')
})
