import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

// Only disposable local fixtures. No user data, system accounts or external hosts.
const trigger = (p) => button(p, '制作图册')
const modal = (p) => p.getByRole('dialog', { name: '制作图册', exact: true })
const card = (p, i) => modal(p).locator('.ae-tile').nth(i)
const review = (p) => button(modal(p), '核对与排序')
const preview = (p) => p.getByRole('dialog', { name: '核对图片', exact: true })
const peek = (p) => button(modal(p), '核对第 1 张图片')
const build = (p) => button(modal(p), '生成图册')
const link = (p) => modal(p).getByRole('link', { name: '下载图册' })
const close = (p) => button(modal(p), '关闭图册').click()
const labels = (p) => modal(p).getByRole('checkbox')
const query = (p) => p.getByLabel('搜索图册成果')
const chosen = (p) => modal(p).locator('.ae-tile[aria-pressed=true]')
const files = (p) => p.evaluate(() => window.albumURLs.size)
const openGallery = async (p, mobile = false) => {
  await p
    .locator(mobile ? '.mobile-nav' : '.main-nav')
    .getByText(mobile ? '画廊' : '成果画廊', { exact: true })
    .click()
  await p.locator('.archive-card').first().waitFor()
}
async function shot(p, name) {
  await inspect(p)
  const oversized = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.archive-page,.archive-page .subheading,.ae-editor,.ae-editor>section,.ae-filter,.ae-grid,.ae-tile,.ae-order,.ae-privacy,.ae-pages li,.ae-result,.ae-editor footer,body>header,body>main',
      ),
    )
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(oversized, [], name)
  if (name && process.env.ORBIT_640_SHOTS === '1') {
    const dir = '.local/v640'
    await mkdir(dir, { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(dir + '/' + name + '640.webp')
  }
}
async function checkFile(p, expected, withLabels, board) {
  const [download] = await Promise.all([p.waitForEvent('download'), link(p).click()])
  assert.equal(download.suggestedFilename(), 'Orbit-album.html')
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  await download.delete()
  const html = Buffer.concat(chunks).toString('utf8')
  assert.match(html, /^<!doctype html>/i)
  assert.match(html, /default-src 'none'/)
  assert.doesNotMatch(html, /<script|<iframe|\/api\/|https?:\/\/|file:\/\//i)
  for (const entry of expected) {
    const task = board.tasks.find((t) => t.id === entry.task)
    for (const field of [
      board.view,
      entry.name,
      entry.id,
      entry.snapshot.digest,
      task.title,
      task.id,
      task.thread,
      board.projects.find((t) => t.id === entry.project).name,
    ]) {
      assert(!html.includes(field), 'Private field in album')
    }
  }
  const viewer = await p.context().browser().newPage({ locale: 'zh-CN', reducedMotion: 'reduce' })
  const network = []
  await viewer.route('**/*', (r) => {
    network.push(r.request().resourceType())
    return r.abort()
  })
  try {
    await viewer.setViewportSize({ width: 390, height: 902 })
    await viewer.setContent(html)
    const photos = await viewer.locator('figure').evaluateAll(async (rows) =>
      Promise.all(
        rows.map(async (row) => {
          const img = row.querySelector('img')
          img.loading = 'eager'
          await img.decode()
          return {
            src: img.src,
            w: img.naturalWidth,
            h: img.naturalHeight,
            label: row.querySelector('figcaption b')?.textContent || '',
          }
        }),
      ),
    )
    assert.equal(photos.length, expected.length)
    for (const [index, item] of photos.entries()) {
      const img = expected[index],
        task = board.tasks.find((t) => t.id === img.task)
      assert.match(item.src, /^data:image\/png;base64,iVBOR/)
      assert.deepEqual([item.w, item.h], [img.snapshot.width, img.snapshot.height])
      assert.equal(item.label, withLabels ? 'V' + img.snapshot.version + ' · 第 ' + task.number + ' 轮' : '')
      const content = await p.request.get(new URL('/api/archive/file/' + img.id, p.url()).href, {
        headers: { 'X-Orbit-View': board.view },
      })
      assert.equal(content.status(), 200)
      assert.equal(Buffer.compare(Buffer.from(item.src.split(',')[1], 'base64'), await content.body()), 0)
    }
    if (!withLabels) await shot(viewer, 'albumoffline')
    if (photos.length > 1) await viewer.getByRole('checkbox').click()
    await viewer.setViewportSize({ width: 320, height: 692 })
    await shot(viewer)
    assert.deepEqual(network, [])
  } finally {
    await viewer.close()
  }
}
await fixture(async ({ pc, phone, call }) => {
  const p = await phone()
  const board = await call('board')
  const photos = board.archive.items.filter((t) => t.role === 'result')
  assert(photos.length > 6)
  const writes = [],
    requests = []
  let block,
    suspended,
    denyPreview = false,
    fault = false
  const setup = async (page, hold = true) => {
    await page.addInitScript(() => {
      window.albumURLs = new Set()
      const request = window.fetch.bind(window)
      window.fetch = (input, options) => {
        if (String(input).includes('/api/archive/file/')) window.albumSignal = options.signal
        return request(input, options)
      }
      const create = URL.createObjectURL.bind(URL),
        release = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = (blob) => {
        const href = create(blob)
        if (blob.type.startsWith('text/html')) window.albumURLs.add(href)
        return href
      }
      URL.revokeObjectURL = (href) => {
        window.albumURLs.delete(href)
        return release(href)
      }
    })
    await page.route('**/api/image/*', (r) => {
      const req = r.request()
      if (req.headers()['x-orbit-view']) {
        assert.equal(req.headers()['x-orbit-view'], board.view)
        assert.equal(req.method(), 'GET')
        assert.match(req.url(), /[?](?:cover|large)=1$/)
        if (denyPreview)
          return r.fulfill({ status: 403, json: { error: 'Private server error should be hidden' } })
      }
      return r.continue()
    })
    await page.route('**/api/archive/file/*', async (r) => {
      const req = r.request()
      assert.equal(req.method(), 'GET')
      assert.equal(req.headers()['x-orbit-view'], board.view)
      const id = req.url().split('/').at(-1)
      requests.push(id)
      if (fault) return r.fulfill({ status: 403, json: { error: 'Private server error should be hidden' } })
      if (block === id && suspended) {
        const wait = suspended
        await wait
      }
      return r.continue()
    })
    await page.route('**/api/control/**', (r) => {
      if (!['status', 'summary', 'hub'].includes(r.request().url().split('/').at(-1)))
        writes.push(r.request().url())
      return r.fallback()
    })
    if (!hold) return
    // Hold the split bundle until the gallery controls have been laid out.
    const gate = Promise.withResolvers()
    await page.route(
      /\/assets\/AlbumExport-[^/]+\.js$/,
      async (r) => {
        await gate.promise
        return r.fallback()
      },
      { times: 1 },
    )
    try {
      await page.reload()
      await openGallery(page, page === p)
      await page.locator('.ae-open[aria-hidden=true]').waitFor({ state: 'attached' })
      await page.evaluate(() => document.fonts.ready)
      const layout = button(page, '版本演进')
      const before = await layout.boundingBox()
      gate.resolve()
      await trigger(page).waitFor()
      const after = await layout.boundingBox()
      assert(before && after && Math.abs(before.y - after.y) < 1, 'layout moved while loading album')
    } finally {
      gate.resolve()
    }
  }
  async function pause(page, i = 1) {
    block = photos[i].id
    let release
    suspended = new Promise((r) => {
      release = r
    })
    const signal = page.waitForRequest((r) => r.url().endsWith('/api/archive/file/' + block))
    await build(page).click()
    await signal
    await button(modal(page), '取消生成').waitFor()
    return () => {
      block = ''
      suspended = undefined
      release()
    }
  }
  async function firstTwo(page) {
    await trigger(page).click()
    await card(page, 0).click()
    await card(page, 1).click()
    await review(page).click()
  }
  async function leaveForTask(page) {
    await page.evaluate((id) => (location.hash = 'task=' + id), photos[0].task)
    const detail = page.getByRole('dialog', { name: '任务详情', exact: true })
    await detail.waitFor()
    assert.equal(await page.locator('.ae-editor,.ae-preview').count(), 0, 'album still mounted on task route')
    assert.equal(await files(page), 0)
    await page.goBack()
    await detail.waitFor({ state: 'detached' })
    await trigger(page).click()
    assert.equal(await chosen(page).count(), 0)
    await close(page)
  }
  async function inspectImage(page) {
    await peek(page).press('Enter')
    await preview(page)
      .locator('img')
      .evaluate((img) => img.decode())
    await button(preview(page), '放大预览').click()
    assert(
      await preview(page)
        .locator('.ae-canvas')
        .evaluate((el) => el.scrollWidth > el.clientWidth),
    )
    await button(preview(page), '适应窗口').click()
    await shot(page)
  }
  async function accessError(page) {
    await modal(page).locator('.ae-error').waitFor()
    assert.match(await modal(page).innerText(), /访问被拒绝/)
    assert(!(await modal(page).innerText()).includes('Private server'))
    assert.equal(await page.locator('.ae-preview,.ae-pages,.ae-grid,.ae-download').count(), 0)
    assert.equal(await files(page), 0)
    await close(page)
  }
  async function hidden(page) {
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await modal(page).waitFor({ state: 'detached' })
    assert.equal(await files(page), 0)
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await trigger(page).waitFor()
  }
  await setup(pc)
  await button(pc, '自由对比').click()
  assert.equal(await trigger(pc).count(), 0)
  await pc.locator('.archive-free').click()
  await trigger(pc).press('Enter')
  assert(await review(pc).isDisabled())
  await query(pc).fill('无匹配的图册项目')
  await button(pc, '清除筛选').click()
  await pc.getByLabel('筛选图册项目').selectOption(photos[0].project)
  await query(pc).fill(
    'V' +
      photos[0].snapshot.version +
      ' 第 ' +
      board.tasks.find((t) => t.id === photos[0].task).number +
      ' 轮',
  )
  await query(pc).press('ArrowDown')
  await pc.keyboard.press('Space')
  assert.equal(await chosen(pc).count(), 1)
  await query(pc).press('Escape')
  await pc.getByLabel('筛选图册项目').selectOption('')
  await button(pc, '下一页').click()
  await card(pc, 0).click()
  await button(pc, '上一页').click()
  await card(pc, 1).click()
  await card(pc, 2).click()
  assert.deepEqual(requests, [])
  await shot(pc, 'albumwide')
  await review(pc).press('Enter')
  assert(!(await labels(pc).isChecked()))
  await button(pc, '上移第 3 张').press('Enter')
  await button(pc, '下移第 1 张').click()
  await button(pc, '移除第 3 张').click()
  const ordered = [photos[1], photos[0], photos[2]]
  assert.equal(await pc.locator('.ae-pages li').count(), 3)
  await inspectImage(pc)
  await pc.keyboard.press('Escape')
  await preview(pc).waitFor({ state: 'detached' })
  assert(await peek(pc).evaluate((el) => el === document.activeElement))
  assert.deepEqual(requests, [])
  await modal(pc).locator('h2').click()
  await shot(pc, 'albumreview')
  await build(pc).click()
  await link(pc).waitFor()
  assert.deepEqual(
    requests,
    ordered.map((x) => x.id),
  )
  assert.equal(await files(pc), 1)
  await shot(pc, 'albumready')
  await checkFile(pc, ordered, false, board)
  await button(pc, '调整图册').click()
  assert.equal(await files(pc), 0)
  await pc.keyboard.press('Escape')
  await modal(pc).waitFor({ state: 'detached' })
  assert.equal(await files(pc), 0)
  console.log(
    '✓ scoped archive, real PNG downloads, search, paging, reorder, privacy defaults, exact offline output',
  )
  await firstTwo(pc)
  // Move to a thumbnail immediately after removing a page, before the next
  // frame. A delayed focus reset would redirect Enter to Remove again.
  assert(
    await button(pc, '移除第 2 张').evaluate(async (remove) => {
      remove.click()
      await Promise.resolve()
      const thumb = document.querySelector('.ae-pages .ae-thumb')
      thumb.focus()
      await new Promise(requestAnimationFrame)
      return document.activeElement === thumb
    }),
  )
  await pc.keyboard.press('Enter')
  await preview(pc).waitFor()
  await pc.keyboard.press('Escape')
  await preview(pc).waitFor({ state: 'detached' })
  assert.equal(await pc.locator('.ae-pages li').count(), 1)
  await close(pc)
  await firstTwo(pc)
  await build(pc).click()
  await link(pc).waitFor()
  const revoked = await link(pc).getAttribute('href')
  await leaveForTask(pc)
  assert(
    await pc.evaluate(
      (href) =>
        fetch(href).then(
          () => false,
          () => true,
        ),
      revoked,
    ),
  )
  // The app can also replace the route without a hashchange event. A click
  // in that same turn, before React can render, must not save the old file.
  await firstTwo(pc)
  await build(pc).click()
  await link(pc).waitFor()
  assert(
    await link(pc).evaluate((el, id) => {
      const original = location.href
      history.replaceState(history.state, '', '#task=' + id)
      try {
        return !el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      } finally {
        history.replaceState(history.state, '', original)
      }
    }, photos[0].task),
  )
  await pc.locator('.ae-editor').waitFor({ state: 'detached' })
  assert.equal(await files(pc), 0)
  // History can change without a hash change. Block the first page so that
  // cancellation must abort it and never start downloading the second.
  await pc.evaluate(() => history.pushState({ albumTest: true }, ''))
  await firstTwo(pc)
  const resumeRequest = await pause(pc, 0)
  const beforeBack = requests.length
  try {
    await pc.goBack()
    await pc.waitForFunction(() => !history.state?.albumTest)
    await pc.locator('.ae-editor').waitFor({ state: 'detached' })
    assert(await pc.evaluate(() => window.albumSignal?.aborted))
  } finally {
    resumeRequest()
  }
  await trigger(pc).click()
  assert.equal(await chosen(pc).count(), 0)
  await close(pc)
  assert.equal(requests.length, beforeBack)
  assert.equal(await files(pc), 0)
  console.log('✓ task navigation revokes downloads and same-URL history traversal aborts generation')
  await firstTwo(pc)
  const release = await pause(pc)
  await modal(pc)
    .getByText(/已核对 1/)
    .waitFor()
  await button(pc, '取消生成').press('Enter')
  release()
  await build(pc).waitFor()
  assert.equal(await files(pc), 0)
  const stop = await pause(pc)
  await hidden(pc)
  stop()
  await trigger(pc).click()
  assert.equal(await chosen(pc).count(), 0)
  await close(pc)
  fault = true
  await firstTwo(pc)
  await build(pc).click()
  await accessError(pc)
  fault = false
  const changed = structuredClone(board)
  await pc.route('**/api/board*', (r) => r.fulfill({ json: changed }))
  async function sync() {
    const fresh = pc.waitForResponse((r) => r.url().includes('/api/board') && r.status() === 200)
    await pc.evaluate(() => window.dispatchEvent(new Event('online')))
    await fresh
  }
  await firstTwo(pc)
  await build(pc).click()
  await link(pc).waitFor()
  const newer = changed.tasks.find((t) => t.id === photos[0].task)
  newer.number++
  await sync()
  await modal(pc)
    .getByText(/本次图册已清除/)
    .waitFor()
  assert.equal(await files(pc), 0)
  assert.equal(await chosen(pc).count(), 0)
  await close(pc)
  await firstTwo(pc)
  const unpause = await pause(pc)
  changed.archive.items.find((item) => item.id === photos[0].id).snapshot.digest = 'e'.repeat(24)
  await sync()
  await modal(pc)
    .getByText(/本次图册已清除/)
    .waitFor()
  unpause()
  assert.equal(await files(pc), 0)
  await close(pc)
  const full = changed.archive.items
  const records = full.filter((t) => t.role === 'result')
  for (let i = records.length; i < 14; i++)
    full.push({ ...records[0], id: (i + 1).toString(16).padStart(24, '0') })
  await sync()
  await trigger(pc).click()
  await modal(pc).getByText('14 张归档成果').waitFor()
  for (let page = 0; page < 2; page++) {
    for (let i = 0; i < 6; i++) await card(pc, i).click()
    await button(pc, '下一页').click()
  }
  assert(await card(pc, 0).isDisabled())
  await review(pc).click()
  assert.equal(await pc.locator('.ae-pages li').count(), 12)
  await close(pc)
  changed.archive.items = full.filter((t) => t.role !== 'result')
  await sync()
  await trigger(pc).waitFor({ state: 'detached' })
  console.log(
    '✓ cancel, background, access failure, invalidated selected turns and photos, 12-page cap and non-result scope',
  )
  await setup(p)
  await p.setViewportSize({ width: 390, height: 956 })
  await trigger(p).click()
  await card(p, 0).click()
  await card(p, 1).click()
  await card(p, 3).click()
  await shot(p, 'albumphone')
  await review(p).click()
  await labels(p).check()
  await build(p).click()
  await link(p).waitFor()
  await checkFile(p, [photos[0], photos[1], photos[3]], true, board)
  await hidden(p)
  await p.locator('.theme-btn').click()
  await p.setViewportSize({ width: 320, height: 810 })
  await trigger(p).click()
  await shot(p)
  await card(p, 0).click()
  await card(p, 1).click()
  await review(p).click()
  assert(!(await labels(p).isChecked()))
  await shot(p)
  await inspectImage(p)
  await shot(p, 'albumdark')
  await button(preview(p), '返回排序').click()
  await build(p).click()
  await link(p).waitFor()
  const previous = await link(p).getAttribute('href')
  await button(p, '调整图册').click()
  denyPreview = true
  await peek(p).click()
  await accessError(p)
  denyPreview = false
  assert(
    await p.evaluate(
      async (href) =>
        fetch(href).then(
          () => false,
          () => true,
        ),
      previous,
    ),
  )
  await firstTwo(p)
  await inspectImage(p)
  await hidden(p)
  assert.equal(await preview(p).count(), 0)
  await firstTwo(p)
  await inspectImage(p)
  await leaveForTask(p)
  await firstTwo(p)
  await p.setViewportSize({ width: 700, height: 320 })
  await shot(p)
  await inspectImage(p)
  await button(preview(p), '关闭预览').click()
  await close(p)
  const info = await p.request.get(new URL('/api/info', p.url()).href).then((r) => r.json())
  const access = { ...info }
  await p.route('**/api/info', (r) => r.fulfill({ json: access }))
  await firstTwo(p)
  await build(p).click()
  await link(p).waitFor()
  access.verification = 'chatgpt'
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await modal(p).waitFor({ state: 'detached' })
  assert.equal(await files(p), 0)
  // A change of verification method clears the previous viewing context.
  await p.locator('.orbit-hero').waitFor()
  assert.equal(await trigger(p).count(), 0)
  await openGallery(p, true)
  await trigger(p).click()
  assert.equal(await chosen(p).count(), 0)
  await close(p)
  await firstTwo(p)
  await inspectImage(p)
  access.transport = 'lan'
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await preview(p).waitFor({ state: 'detached' })
  assert.equal(await modal(p).count(), 0)
  assert.equal(await trigger(p).count(), 0)
  for (const patch of [{ transport: 'lan', verification: undefined }, { verification: undefined }]) {
    Object.assign(access, info, patch)
    await p.reload()
    await openGallery(p, true)
    await p.waitForTimeout(300)
    assert.equal(await trigger(p).count(), 0)
  }
  // Check a missing bundle in a fresh context. Fail all module attempts,
  // including preload retries, then restore it for the recovery reload.
  await p.close()
  const missing = await phone()
  await setup(missing, false)
  await missing.setViewportSize({ width: 320, height: 740 })
  const bundle = /\/assets\/AlbumExport-[^/]+\.js$/
  let misses = 0
  await missing.route(bundle, (r) => {
    misses++
    return r.fulfill({ status: 404, contentType: 'text/plain', body: 'Missing album' })
  })
  await openGallery(missing, true)
  await button(missing, '图册未加载').click()
  assert.ok(misses > 0)
  await button(missing, '返回画廊').click()
  await button(missing, '版本演进').click()
  await missing.locator('.archive-card').first().waitFor({ state: 'detached' })
  await button(missing, '网格').click()
  await missing.locator('.archive-card').first().waitFor()
  await missing.unroute(bundle)
  await missing.reload()
  await openGallery(missing, true)
  await trigger(missing).waitFor()
  assert.deepEqual(writes, [])
  assert(
    await pc.evaluate(() =>
      [localStorage, sessionStorage].every(
        (store) =>
          !JSON.stringify(store).includes('无匹配的图册项目') &&
          !JSON.stringify(store).includes('data:image/png'),
      ),
    ),
  )
  console.log(
    '✓ mobile download, explicit labels, narrow and dark layout, device/account verification, LAN and unknown access denied',
  )
})
