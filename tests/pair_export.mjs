// Only the disposable loopback archive and its synthetic trusted phone.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const trigger = (p) => button(p, '离线对比')
const dialog = (p) => p.getByRole('dialog', { name: '离线对比', exact: true })
const generate = (p) => button(dialog(p), '生成离线对比')
const file = (p) => dialog(p).getByRole('link', { name: '下载 HTML' })
const labels = (p) => dialog(p).getByRole('checkbox')
const close = (p) => button(dialog(p), '关闭离线对比').click()
const noFile = async (p) => {
  await p.waitForFunction(() => !window.pairURLs.size)
  assert.equal(await file(p).count(), 0)
}
const enter = async (p, mobile) => {
  await p
    .locator(mobile ? '.mobile-nav' : '.main-nav')
    .getByText(mobile ? '画廊' : '成果画廊', { exact: true })
    .click()
  await button(p, '自由对比').click()
  await button(p, '版本演进').click()
  await p.locator('.archive-story').first().waitFor()
}
async function shot(p, name) {
  await inspect(p)
  const overflow = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.sp-dock,.archive-tray,.sp-bar,.sp-bar button,.ae-editor,.ae-editor section,.ae-editor footer,.pe-pair,.ae-privacy,.ae-order,.ae-result',
      ),
    )
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(overflow, [], JSON.stringify(overflow))
  if (name && process.env.ORBIT_COMPARE_SHOTS) {
    await p.mouse.move(0, 0)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(process.env.ORBIT_COMPARE_SHOTS + '/compare' + name + '790.webp')
  }
}
async function verify(p, expected, numbered, board) {
  const [download] = await Promise.all([p.waitForEvent('download'), file(p).click()])
  assert.equal(download.suggestedFilename(), 'Orbit-compare.html')
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  await download.delete()
  const html = Buffer.concat(chunks).toString('utf8')
  assert.match(html, /default-src 'none'/)
  assert.match(html, /<title>星轨 · 离线对比<\/title>/)
  assert.doesNotMatch(html, /<script|<iframe|\/api\/|https?:\/\/|file:\/\//i)
  for (const image of expected) {
    const task = board.tasks.find((t) => t.id === image.task)
    for (const secret of [
      board.view,
      image.id,
      image.name,
      image.project,
      image.snapshot.digest,
      task.id,
      task.thread,
      task.title,
      board.projects.find((row) => row.id === image.project).name,
    ]) {
      assert(!html.includes(secret), 'Private field in offline comparison')
    }
  }
  const viewer = await p.context().browser().newPage({ locale: 'zh-CN' })
  const requests = []
  await viewer.route('**/*', (route) => {
    requests.push(route.request().resourceType())
    return route.abort()
  })
  try {
    await viewer.setContent(html)
    const rows = viewer.locator('.stage > figure')
    assert.equal(await rows.count(), 2)
    for (const [i, image] of expected.entries()) {
      const row = rows.nth(i)
      const label =
        'V' + image.snapshot.version + ' · 第 ' + board.tasks.find((t) => t.id === image.task).number + ' 轮'
      assert.equal(await row.locator('figcaption strong').textContent(), i ? 'B' : 'A')
      assert.deepEqual(await row.locator('figcaption b').allTextContents(), numbered ? [label] : [])
      const src = await row.locator('img').evaluate(async (img) => {
        await img.decode()
        return img.src
      })
      assert.match(src, /^data:image\/png;base64,iVBOR/)
      const original = await p.request.get(new URL('/api/archive/file/' + image.id, p.url()).href, {
        headers: { 'X-Orbit-View': board.view },
      })
      assert.equal(original.status(), 200)
      assert.equal(Buffer.compare(Buffer.from(src.split(',')[1], 'base64'), await original.body()), 0)
    }
    const [a, b] = expected.map((e) => e.snapshot)
    const split = a.width * b.height === b.width * a.height
    assert.equal(await viewer.locator('#split-50').count(), Number(split))
    await viewer.locator('label[for="only-b"]').click()
    assert(await viewer.locator('#only-b').isChecked())
    assert.deepEqual(requests, [])
  } finally {
    await viewer.close()
  }
}

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const state = structuredClone(board)
  const get = (name, version) =>
    board.archive.items.find((e) => e.name === name && e.snapshot.version === version)
  const a = get('环月海报.png', 4),
    b = get('环月海报.png', 2),
    other = get('潮位曲线.png', 3)
  const pick = (p, photo) =>
    p
      .locator('.archive-story')
      .filter({ hasText: photo.name })
      .locator('.archive-shot')
      .nth(photo.snapshot.version - 1)
  const png = [],
    downloads = [],
    writes = []
  let denied = false,
    oversized = false,
    held,
    renderer = 0
  const init = async (p, mobile) => {
    await p.evaluate(() => {
      window.pairURLs = new Set()
      const create = URL.createObjectURL.bind(URL),
        revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (blob) => {
        const url = create(blob)
        if (blob.type.startsWith('text/html')) window.pairURLs.add(url)
        return url
      }
      URL.revokeObjectURL = (url) => {
        window.pairURLs.delete(url)
        return revoke(url)
      }
      const request = window.fetch.bind(window)
      window.fetch = (url, options) => {
        if (String(url).includes('/api/archive/file/')) window.pairSignal = options.signal
        return request(url, options)
      }
    })
    p.on('download', (d) => downloads.push(d.suggestedFilename()))
    await p.route('**/api/board*', (route) => route.fulfill({ json: state }))
    await p.route(/\/assets\/pairPage-[^/]+\.js$/, (route) => {
      renderer++
      return route.fallback()
    })
    await p.route('**/api/control/**', (route) => {
      if (!['summary', 'status', 'hub'].includes(route.request().url().split('/').at(-1)))
        writes.push(route.request().url())
      return route.fallback()
    })
    await p.route('**/api/archive/file/*', async (route) => {
      const r = route.request()
      assert.equal(r.method(), 'GET')
      assert.equal(r.headers()['x-orbit-view'], board.view)
      const id = r.url().split('/').at(-1)
      png.push(id)
      if (denied && id === b.id)
        return route.fulfill({ status: 403, json: { error: 'Private server error' } })
      if (oversized && id === b.id)
        return route.fulfill({
          status: 200,
          contentType: 'image/png',
          headers: { 'Content-Length': String(24 * 1024 * 1024) },
          body: 'x',
        })
      if (held && id === b.id) await held.promise
      return route.continue()
    })
    await enter(p, mobile)
    assert.equal(await trigger(p).count(), 0)
    await pick(p, a).click()
    assert.equal(await trigger(p).count(), 0)
    await pick(p, b).click()
    await trigger(p).waitFor()
  }
  const sync = async (p) => {
    const response = p.waitForResponse('**/api/board*')
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await (await response).finished()
  }
  async function ready(p) {
    await trigger(p).click()
    assert(!(await labels(p).isChecked()))
    await generate(p).click()
    await file(p).waitFor()
  }
  await init(pc, false)
  await shot(pc, 'tray')
  await trigger(pc).press('Enter')
  await dialog(pc).getByRole('heading', { name: '核对对比图 A / B' }).waitFor()
  assert(
    await dialog(pc)
      .locator('h2')
      .evaluate((e) => e === document.activeElement),
  )
  assert(!(await labels(pc).isChecked()))
  assert.deepEqual(await dialog(pc).locator('.ae-photo i').allTextContents(), ['A', 'B'])
  await shot(pc, 'review')
  const zoom = button(pc, '放大核对 B 图')
  await zoom.press('Enter')
  await pc.locator('.ae-preview img').evaluate((img) => img.decode())
  await button(pc, '返回核对').press('Enter')
  assert(await zoom.evaluate((el) => el === document.activeElement))
  assert.deepEqual(png, [])
  assert.equal(renderer, 0)
  await generate(pc).press('Enter')
  await file(pc).waitFor()
  assert.equal(renderer, 1)
  assert.deepEqual(downloads, [])
  assert.deepEqual(png, [a.id, b.id])
  await shot(pc, 'ready')
  await verify(pc, [a, b], false, board)
  await button(pc, '返回核对').click()
  await noFile(pc)
  await pc.keyboard.press('Escape')
  await dialog(pc).waitFor({ state: 'detached' })
  assert(await trigger(pc).evaluate((el) => el === document.activeElement))
  assert.equal(
    await pc.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('orbit.pairs.')).length),
    0,
  )
  console.log(
    '✓ keyboard, A/B in tray order, optional offline renderer, exact scoped PNGs, private default, explicit download',
  )
  await button(pc, '保存对比').click()
  await button(pc, '已保存').waitFor()
  await button(pc, '开始对比').click()
  await button(pc, '关闭图片').click()
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await ready(pc)
  const link = await file(pc).getAttribute('href')
  await pc.evaluate((id) => (location.hash = 'task=' + id), a.task)
  const task = pc.getByRole('dialog', { name: '任务详情', exact: true })
  await task.waitFor()
  await noFile(pc)
  assert(
    await pc.evaluate(
      (href) =>
        fetch(href).then(
          () => false,
          () => true,
        ),
      link,
    ),
  )
  await pc.goBack()
  await task.waitFor({ state: 'detached' })
  await ready(pc)
  await pc.evaluate(() => window.dispatchEvent(new Event('offline')))
  await dialog(pc).waitFor({ state: 'detached' })
  await noFile(pc)
  await sync(pc)
  await trigger(pc).click()
  held = Promise.withResolvers()
  try {
    const request = pc.waitForRequest('**/api/archive/file/' + b.id)
    await generate(pc).click()
    await request
    await pc.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await dialog(pc).waitFor({ state: 'detached' })
    assert(await pc.evaluate(() => window.pairSignal.aborted))
    await noFile(pc)
  } finally {
    held.resolve()
    held = null
    await pc.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }
  denied = true
  await trigger(pc).click()
  await generate(pc).click()
  await dialog(pc)
    .getByText(/访问被拒绝/)
    .waitFor()
  assert(!(await dialog(pc).innerText()).includes('Private server error'))
  await noFile(pc)
  await close(pc)
  denied = false
  oversized = true
  await trigger(pc).click()
  await generate(pc).click()
  await dialog(pc)
    .getByRole('alert')
    .filter({ hasText: /24 MiB/ })
    .waitFor()
  await noFile(pc)
  await close(pc)
  oversized = false
  await ready(pc)
  state.tasks.find((t) => t.id === b.task).number++
  await sync(pc)
  await dialog(pc)
    .getByText(/快照或关联任务已变化/)
    .waitFor()
  await noFile(pc)
  await close(pc)
  state.tasks = board.tasks
  await sync(pc)
  await ready(pc)
  state.archive.items.find((e) => e.id === a.id).snapshot.digest = 'e'.repeat(24)
  await sync(pc)
  await dialog(pc).waitFor({ state: 'detached' })
  await noFile(pc)
  assert.equal(await trigger(pc).count(), 0)
  state.archive.items = structuredClone(board.archive.items)
  await sync(pc)
  await ready(pc)
  state.archive.items = state.archive.items.filter((e) => e.id !== b.id)
  await sync(pc)
  await dialog(pc).waitFor({ state: 'detached' })
  await noFile(pc)
  assert.equal(await trigger(pc).count(), 0)
  state.archive.items = board.archive.items
  await sync(pc)
  await trigger(pc).waitFor()
  // The comparison tray itself supports references. Export does not, even
  // when the id and digest match and the two images are still selected.
  const before = png.length
  state.archive.items = board.archive.items.map((row) => (row.id === b.id ? { ...row, role: 'input' } : row))
  await sync(pc)
  await trigger(pc).waitFor({ state: 'detached' })
  assert(await button(pc, '开始对比').isEnabled())
  state.archive.items = board.archive.items
  await sync(pc)
  await trigger(pc).waitFor()
  assert.equal(await dialog(pc).count(), 0)
  assert.equal(png.length, before)
  console.log(
    '✓ original compare/save intact, route and offline invalidation, in-flight abort, denial, limits, changed and missing snapshots',
  )
  const mobile = await phone()
  await init(mobile, true)
  await button(mobile, '保存对比').click()
  await button(mobile, '已保存').waitFor()
  await shot(mobile, 'phone')
  await mobile.setViewportSize({ width: 320, height: 728 })
  await mobile.locator('.theme-btn').click()
  await shot(mobile)
  await pick(mobile, other).click()
  await trigger(mobile).click()
  await dialog(mobile)
    .getByText(/比例不同/)
    .waitFor()
  await labels(mobile).check()
  await shot(mobile, 'night')
  await mobile.setViewportSize({ width: 700, height: 320 })
  await shot(mobile)
  await mobile.setViewportSize({ width: 320, height: 728 })
  await generate(mobile).click()
  await file(mobile).waitFor()
  await shot(mobile)
  assert.deepEqual(png.slice(-2), [a.id, other.id])
  await verify(mobile, [a, other], true, board)
  await close(mobile)
  await noFile(mobile)
  await ready(mobile)
  const info = await mobile.request.get(new URL('/api/info', mobile.url()).href).then((r) => r.json())
  const changed = { ...info, verification: 'chatgpt' }
  await mobile.route('**/api/info', (r) => r.fulfill({ json: changed }))
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.locator('.orbit-hero').waitFor()
  await noFile(mobile)
  Object.assign(changed, info, { transport: 'lan', verification: undefined })
  await mobile.reload()
  await enter(mobile, true)
  await pick(mobile, a).click()
  await pick(mobile, b).click()
  await mobile.locator('.sp-disabled').waitFor()
  assert.equal(await trigger(mobile).count(), 0)
  // Use a clean module cache. Some engines can request a failed preload
  // again for import(), so the renderer must stay unavailable throughout.
  await mobile.close()
  const stale = await phone()
  await init(stale, true)
  let misses = 0
  await stale.route(/\/assets\/pairPage-[^/]+\.js$/, (r) => {
    misses++
    return r.fulfill({ status: 404, contentType: 'text/plain', body: 'Missing renderer' })
  })
  const count = png.length
  await trigger(stale).click()
  await generate(stale).click()
  await dialog(stale).getByRole('alert').waitFor()
  assert.ok(misses > 0)
  assert.equal(await file(stale).count(), 0)
  assert.equal(png.length, count)
  await close(stale)
  assert(await button(stale, '开始对比').isEnabled())
  assert.deepEqual(downloads, ['Orbit-compare.html', 'Orbit-compare.html'])
  assert.deepEqual(writes, [])
  console.log(
    '✓ mobile, B replacement, cross-project, unequal ratios, opt-in labels, narrow dark view and changed device verification',
  )
})
