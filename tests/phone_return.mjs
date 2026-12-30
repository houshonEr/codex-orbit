// Only the isolated demo session is connected, all control traffic is intercepted.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const base = await page.request.get(new URL('/api/info', page.url()).href).then((r) => r.json())
  assert.equal(base.transport, 'tailnet')
  const board = await call('board')
  const writes = []
  let lost = false,
    denied = false,
    override = {},
    reads = 0,
    fresh = true
  await page.route('**/api/info', (r) =>
    lost
      ? r.abort()
      : denied
        ? r.fulfill({ status: 403, json: { error: 'blocked' } })
        : r.fulfill({ json: { ...base, ...override } }),
  )
  await page.route('**/api/board*', (r) =>
    r.fulfill({ json: { ...board, view: override.view || board.view } }),
  )
  await page.route('**/api/control/**', (r) => {
    const op = r.request().url().split('/api/control/')[1]
    if (op === 'summary')
      return r.fulfill({ json: { hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } } })
    if (op === 'hub') {
      reads++
      const now = Date.now()
      return r.fulfill({
        json: {
          local: false,
          serverTime: now,
          devices: [],
          setup: '',
          free: 0,
          activeProject: '',
          activeTask: '',
          readiness: { installed: true, listener: true, selectable: true, lockAccess: true, desktop: null },
          projects: fresh
            ? board.projects.slice(0, 3).map((project) => ({
                project: project.id,
                rights: ['execute', 'interrupt'],
                until: now + 1800000,
                reason: '',
                mode: 'trusted',
                tasks: board.tasks
                  .filter((t) => t.state === 'running' && t.project === project.id)
                  .map((t) => ({
                    task: t.id,
                    state: t.state,
                    current: false,
                    approval: false,
                    selectable: true,
                  })),
              }))
            : [],
        },
      })
    }
    writes.push(op)
    return r.abort()
  })
  const section = (name) => page.locator('.mobile-nav').getByText(name, { exact: true }).click()
  const detect = (name) => page.evaluate((name) => window.dispatchEvent(new Event(name)), name)
  const notice = page.locator('.phone-return')
  const home = page.locator('.orbit-hero')
  const off = async (label = '') => {
    lost = true
    await detect('offline')
    await page.getByText('暂时连不上电脑', { exact: true }).waitFor()
    assert.equal(await page.locator('.archive-page, .task, dialog[open], .hb-page').count(), 0)
    if (label) await notice.getByText(label, { exact: true }).waitFor()
    else assert.equal(await notice.count(), 0)
    for (const row of board.projects) assert.equal(await page.getByText(row.name, { exact: true }).count(), 0)
  }
  const on = async () => {
    lost = false
    await detect('online')
    await page.getByText('暂时连不上电脑', { exact: true }).waitFor({ state: 'detached' })
  }
  const shot = async (label, w, h = 844) => {
    await page.setViewportSize({ width: w, height: h })
    await inspect(page)
    if (process.env.ORBIT_RETURN_SHOTS && label)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_RETURN_SHOTS + '/return' + label + '690.webp')
  }
  const gallery = async () => {
    await section('画廊')
    await page.locator('.archive-card').first().waitFor()
  }
  await page.reload()
  await home.waitFor()
  await gallery()
  // Simulate an old failure arriving after disconnect. It must not trigger
  // an extra info request or tear down the next dashboard.
  await page.evaluate(() => {
    const real = window.fetch.bind(window)
    window.fetch = async (url, options) => {
      if (!String(url).startsWith('/api/board') || window.held) return real(url, options)
      window.held = true
      options.signal.addEventListener('abort', () => {
        window.cancelled = true
      })
      await new Promise((resolve) => {
        window.releaseBoard = resolve
      })
      return new Response(null, { status: 403 })
    }
  })
  await detect('online')
  await page.waitForFunction(() => window.held)
  await off('成果画廊')
  assert.equal(await page.evaluate(() => window.cancelled), true)
  await detect('offline')
  await shot('gallery', 390)
  await shot('', 320, 576)
  await shot('', 700, 320)
  await page.setViewportSize({ width: 390, height: 844 })
  await on()
  await page.locator('.archive-card').first().waitFor()
  await page.evaluate(async () => {
    const real = window.fetch.bind(window)
    window.late = 0
    window.fetch = (url, options) => {
      if (String(url).endsWith('/api/info')) window.late++
      return real(url, options)
    }
    window.releaseBoard()
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    window.fetch = real
  })
  assert.equal(await page.evaluate(() => window.late), 0)
  await off('成果画廊')
  await button(page, '改回任务总览').click()
  await on()
  await home.waitFor()
  await section('项目')
  await page.locator('.project-card .stretch').first().click()
  await page.locator('.project-desk').waitFor()
  await off('项目一览')
  await on()
  await page.locator('.project-card').first().waitFor()
  assert.equal(await page.locator('.project-desk').count(), 0)
  const boot = page.waitForResponse((r) => r.url().endsWith('/control/hub'))
  await page.locator('.mobile-nav .command-nav').click()
  await page.locator('.hb-page').waitFor()
  await boot
  const previous = reads
  assert(previous > 0)
  await off('全项目任务台')
  await shot('control', 390)
  fresh = false
  const checked = page.waitForResponse((r) => r.url().endsWith('/control/hub'))
  await on()
  await checked
  await page.locator('.hb-page').waitFor()
  assert(reads > previous)
  assert.deepEqual(writes, [])
  await off('全项目任务台')
  override = { verification: 'chatgpt' }
  await on()
  await home.waitFor()
  await gallery()
  await off('成果画廊')
  override = { verification: 'chatgpt', view: 'b'.repeat(24) }
  await on()
  await home.waitFor()
  await gallery()
  await off('成果画廊')
  denied = true
  await on()
  await page.getByText('此设备的访问权限已失效').waitFor()
  assert.equal(await notice.count(), 0)
  denied = false
  override = {}
  await on()
  await home.waitFor()
  await gallery()
  await off('成果画廊')
  await page.evaluate(() => {
    const origin = Date.now
    Date.now = () => origin() + 301000
  })
  await on()
  await home.waitFor()
  override = { transport: 'lan', verification: undefined }
  await page.reload()
  await home.waitFor()
  await gallery()
  await off()
  await on()
  await home.waitFor()
  assert.deepEqual(writes, [])
  assert(
    await page.evaluate(() =>
      Object.keys(localStorage).every((key) => !key.includes('reconnect') && !key.includes('returnTo')),
    ),
  )
  console.log(
    '✓ scoped phone return, current hub read, expiry, repeated loss, opt-out, account, permission, verification and LAN, zero control writes',
  )
})
