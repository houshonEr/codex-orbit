// Run after npm run build. The fixture and the LAN test contain synthetic records only.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { launchBrowser } from './engine.mjs'
import sharp from 'sharp'
import jsQR from 'jsqr'

const win = process.platform === 'win32'
const venv = win ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const app = spawn(python, ['-u', '-m', 'tests.fixture'], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const origin = (await lines.next()).value
assert.ok(origin?.startsWith('http://127.0.0.1:'), 'Could not start test server')
const errors = []
let browser
const change = async (name) => {
  app.stdin.write(name + '\n')
  assert.equal((await lines.next()).value, 'ok')
}
const boot = async (w = 1420, h = 890, base = origin) => {
  const m = w < 600
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    isMobile: m,
    hasTouch: m,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(new URL(base).origin + '/') && !r.url().startsWith('data:'))
      errors.push('unexpected remote request')
  })
  await p.goto(base)
  return p
}
const click = (p, s) => p.locator(s).first().click()
const count = async (p, s, n) => {
  await p.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [s, n])
}
const checkWidth = async (p) => {
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.workspace,.detail-scroll,.popup-body,.task,.gallery-inside'),
    ]
      .filter((e) => e.scrollWidth - e.clientWidth > 2)
      .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
  )
  assert.deepEqual(overflow, [])
}
const close = async (p) => p.context().close()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  browser = await launchBrowser()
  const p = await boot()
  await count(p, '.live-section .tile', 1)
  await checkWidth(p)
  await click(p, '.tile .save')
  await count(p, '.tile .save.marked', 1)
  await count(p, 'dialog', 0)
  await click(p, '.main-nav button:nth-child(4)')
  await count(p, '.records .task', 1)
  await p.reload()
  await count(p, '.tile .save.marked', 1)
  await click(p, '.mini-trace')
  await count(p, '.trace input', 1)
  await p.locator('.trace input').press('Home')
  assert.equal(await p.locator('.trace input').inputValue(), '0')
  await p.locator('.trace input').press('End')
  await click(p, '.detail-tabs button:first-child')
  await count(p, '.live-update', 1)
  assert.equal(await p.locator('.reply').count(), 0)
  await count(p, '.activity-legend span', 3)
  await click(p, '.activity-overview')
  await count(p, '.trace input', 1)
  await click(p, '.detail-tabs button:nth-child(3)')
  await count(p, '.folder-row', 4)
  await click(p, '.folder-chart [aria-expanded]')
  await count(p, '.folder-row', 6)
  await click(p, '.folder-row')
  await count(p, '.changes li', 1)
  await click(p, '.dir-filter button')
  await count(p, '.changes li', 6)
  await click(p, '.detail-tabs button:first-child')
  const firstPatch = p.waitForResponse(
    (r) => r.url().includes('/api/board') && r.headers()['x-orbit-delta'] === '1',
    { timeout: 12000 },
  )
  await change('update')
  await p.getByText('新进展已到达', { exact: false }).last().waitFor({ timeout: 10000 })
  const delta = await (await firstPatch).json()
  assert.equal(delta.size, 26)
  assert.ok(delta.pieces.some(Array.isArray))
  assert.equal(delta.pieces.filter((item) => !Array.isArray(item)).length, 1)
  let sentStale = false
  let recovered = false
  await p.route('**/api/board*', async (route) => {
    if (sentStale) {
      recovered = !route.request().headers()['if-none-match']
      return route.continue()
    }
    const result = await route.fetch()
    if (result.headers()['x-orbit-delta'] !== '1') return route.fulfill({ response: result })
    sentStale = true
    return route.fulfill({
      headers: { 'X-Orbit-Delta': '1', ETag: result.headers().etag },
      json: { ...(await result.json()), base: 'obsolete' },
    })
  })
  await change('finish')
  await p.locator('.detail .reply').getByText('验证完成', { exact: false }).waitFor({ timeout: 10000 })
  assert.ok(sentStale && recovered)
  await p.unroute('**/api/board*')
  console.log('✓ partial history updates, invalid baseline and automatic full-snapshot recovery')
  await count(p, '.live-section .task', 0)
  assert.equal(await p.locator('.counters button:nth-child(2) b').innerText(), '26')
  await p.goBack()
  await count(p, 'dialog', 0)
  console.log('✓ incremental sync, task transition, back navigation, activity chart and bookmarks')

  await click(p, '.main-nav button:nth-child(2)')
  await count(p, '.project-card', 2)
  await click(p, '.project-card .stretch')
  await count(p, '.task', 2)
  await click(p, '.tools .tool-btn')
  await count(p, '.task', 1)
  await click(p, '.media-tag')
  await count(p, '.gallery[open]', 1)
  await p.keyboard.press('ArrowRight')
  await p.locator('.gallery-title span').getByText('2 / 5').waitFor()
  await p.getByRole('button', { name: '放大', exact: true }).click()
  assert.equal(await p.locator('.zoom-label').innerText(), '150%')
  await click(p, '.compare-btn')
  await p.locator('.split input').press('End')
  assert.equal(await p.locator('.split input').inputValue(), '100')
  await click(p, '.filmstrip button:last-child')
  await p.getByRole('button', { name: '交换左右图片' }).click()
  await p.keyboard.press('Escape')
  await count(p, '.gallery', 0)
  await count(p, '.detail', 1)
  await click(p, '.jump-reply')
  assert.ok(
    await p
      .locator('.reply > .detail-heading h3')
      .evaluate((e) => e.getBoundingClientRect().bottom < innerHeight),
  )
  await click(p, '.deliverables summary')
  await p.locator('.delivery-files strong').getByText('验收清单.md').waitFor()
  await click(p, '.delivery-files button')
  await p.locator('.delivery-files button').getByText('已复制').waitFor()
  assert.equal(await p.locator('.reply table').count(), 1)
  assert.equal(await p.locator('.reply a[href^="javascript"]').count(), 0)
  assert.equal(await p.evaluate(() => window.invalid), undefined)
  await click(p, '.change-link')
  await count(p, '.changes li', 1)
  assert.equal(await p.locator('.changes strong').innerText(), 'chart.ts')
  await click(p, '.detail-tabs button:nth-child(4)')
  await count(p, '.thread-list button', 2)
  await click(p, '.thread-list button:first-child')
  await p.locator('.reply').getByText('验证完成', { exact: false }).waitFor()
  await click(p, '.panel-bar .close')
  await count(p, 'dialog', 0)
  console.log(
    '✓ projects, image-only filter, gallery zoom and comparison, Markdown, patches and sibling turns',
  )

  await click(p, '.main-nav button:nth-child(3)')
  await count(p, '.task', 18)
  await click(p, '.load-more')
  await count(p, '.task', 26)
  await click(p, '.tools .toggle button[aria-label="列表视图"]')
  await count(p, '.task.row', 26)
  await p.locator('select[aria-label="按项目筛选"]').selectOption({ index: 1 })
  await count(p, '.task', 2)
  await click(p, '.tools .reset-btn')
  await count(p, '.task', 18)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('chart.ts')
  await count(p, '.task', 1)
  assert.match(await p.locator('.task h3').first().innerText(), /观测网页/)
  await p.locator('[aria-label="搜索任务"]').fill('雪松坐标')
  await wait(500)
  await count(p, '.task', 1)
  await p.locator('[aria-label="搜索任务"]').fill('DO_NOT_EXPORT')
  await count(p, '.empty', 1)
  await p.keyboard.press('Escape')
  await count(p, '.task', 18)
  await click(p, '.sync-state:visible')
  await click(p, '.switch')
  await click(p, '.popup .close')
  await count(p, '.warn', 1)
  await click(p, '.warn button')
  await count(p, '.warn', 0)
  console.log('✓ history, pagination, filters, full-text search, pause and resume')

  for (const [w, h] of [
    [320, 685],
    [375, 812],
    [390, 844],
    [430, 932],
    [595, 780],
    [600, 920],
    [768, 1024],
    [940, 770],
    [1024, 768],
    [1279, 720],
    [1536, 864],
    [1920, 1080],
  ]) {
    const q = await boot(w, h)
    await count(q, '.tasks .task', 6)
    await checkWidth(q)
    if (w === 390 || w === 320 || w === 768) {
      await click(q, '.task .stretch')
      await count(q, '.activity-overview', 1)
      await checkWidth(q)
      await click(q, '.change-link')
      await count(q, '.folder-row', 4)
      await click(q, '.folder-row')
      await count(q, '.changes li', 1)
      await checkWidth(q)
      await click(q, '.panel-bar .close')
      await count(q, 'dialog', 0)
      await click(q, '.mobile-menu')
      await click(q, '.sync-state:visible')
      await checkWidth(q)
      await click(q, '.popup .close')
      await click(q, '.mobile-nav button:nth-child(3)')
      await count(q, '.records .task', 18)
      await checkWidth(q)
      await click(q, '.tools .toggle button[aria-label="列表视图"]')
      await checkWidth(q)
      if (w < 600) await click(q, '.search-open')
      await q.locator('input[type="search"]').fill('雪松坐标')
      await count(q, '.task', 1)
      await click(q, '.task .stretch')
      await count(q, '.reply', 1)
      await checkWidth(q)
      await click(q, '.image-strip .detail-heading button')
      await checkWidth(q)
      await click(q, '.gallery .close')
      await click(q, '.panel-bar .close')
      await count(q, 'dialog', 0)
    }
    await close(q)
  }
  console.log('✓ desktop, tablet and touch layouts, 320–1920 px')

  const info = await (await p.request.get(origin + 'api/info')).json()
  if (info.addresses.length && process.env.ORBIT_SKIP_LAN !== '1') {
    await click(p, '.device-btn')
    await click(p, '.phone-popup .primary')
    await count(p, '.qr-panel', 1)
    const { share } = await (await p.request.get(origin + 'api/info')).json()
    assert.equal(share.pin.length, 6)
    const remote = 'http://' + share.ip + ':' + share.port + '/'
    const phone = await boot(390, 844, remote)
    await count(phone, '.pair-panel', 1)
    assert.equal((await phone.request.get(remote + 'api/board')).status(), 401)
    await phone.locator('.pair-panel input').fill(share.pin)
    await click(phone, '.pair-panel .primary')
    await count(phone, '.tasks .task', 6)
    await checkWidth(phone)
    assert.equal((await phone.request.get(remote + 'api/board')).status(), 200)
    await count(p, '.paired', 1)
    await click(p, '.phone-popup .primary')
    await count(p, '.qr-panel', 1)
    const qr = await p.locator('.qr-panel img').getAttribute('src')
    const { data, info: dim } = await sharp(Buffer.from(qr.split(',')[1], 'base64'))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const qrLink = jsQR(new Uint8ClampedArray(data), dim.width, dim.height)?.data
    assert.ok(qrLink?.startsWith(remote + '#pair='))
    const scanned = await boot(430, 932, qrLink)
    await count(scanned, '.tasks .task', 6)
    assert.ok(!scanned.url().includes('pair='))
    assert.equal((await scanned.request.get(remote + 'api/board')).status(), 200)
    await p.locator('.paired').getByText('已授权 2 台设备', { exact: false }).waitFor()
    await click(phone, '.device-btn')
    await click(phone, '.stop-service')
    await click(phone, '.confirm .danger')
    await phone.getByText('已退出当前设备').waitFor()
    assert.equal((await phone.request.get(remote + 'api/board')).status(), 401)
    await click(p, '.phone-popup .secondary')
    await count(p, '.connect-sketch', 1)
    await count(scanned, '.task', 0)
    await close(scanned)
    await close(phone)
    console.log('✓ private IPv4, PIN and QR code, guest isolation, mobile view and revocation')
  } else console.log('LAN check skipped, no private interface available or disabled')
  assert.deepEqual(errors, [])
  await close(p)
  console.log('All browser checks passed')
} finally {
  app.stdin.end('stop\n')
  await browser?.close()
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
