// Only the disposable studio and the browser profile created for this test.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const gallery = async (p, mobile = false) => {
  await p
    .locator(mobile ? '.mobile-nav' : '.main-nav')
    .getByText(mobile ? '画廊' : '成果画廊', { exact: true })
    .click()
  await p.locator('.archive-card').first().waitFor()
}
const click = (p, name) => button(p, name).click()
const slot = (p, i) => p.locator('.archive-select').nth(i)
const modal = (p) => p.getByRole('dialog', { name: '已存对比' })
const saved = (p) =>
  p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('orbit.pairs.')))
async function check(p, label = '') {
  await inspect(p)
  const over = await p.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.sp-dock,.sp-bar,.sp-modal,.sp-list,.sp-row,.sp-restore,.sp-shot,.sp-modal footer,.archive-tray,.archive-page',
      ),
    )
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  )
  assert.deepEqual(over, [], label)
  if (label && process.env.ORBIT_PAIR_SHOTS) {
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_PAIR_SHOTS + '/pair' + label + '490.webp')
  }
}

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const ids = board.archive.items
  const requests = []
  let missing = false
  await pc.route('**/api/image/*', (r) => {
    if (!r.request().headers()['x-orbit-view']) return r.continue()
    assert.equal(r.request().method(), 'GET')
    requests.push(r.request().headers()['x-orbit-view'])
    return missing ? r.fulfill({ status: 404 }) : r.continue()
  })
  await gallery(pc)
  await click(pc, '自由对比')
  const save = button(pc, '保存对比')
  await save.waitFor()
  assert(await save.isDisabled())
  await slot(pc, 0).click()
  assert(await save.isDisabled())
  await slot(pc, 1).click()
  const first = await slot(pc, 0).getAttribute('title'),
    second = await slot(pc, 1).getAttribute('title')
  await click(pc, '开始对比')
  await click(pc, '关闭图片')
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  assert.deepEqual(await saved(pc), [])
  assert.deepEqual(requests, [])
  // A generic primary-button hover rule can make this dark-on-dark.
  const start = button(pc, '开始对比')
  await start.hover()
  await check(pc, 'save')
  const contrast = await start.evaluate((el) => {
    const style = getComputedStyle(el)
    const brightness = (rgb) =>
      rgb
        .match(/\d+/g)
        .slice(0, 3)
        .reduce((sum, n) => sum + Number(n), 0) / 3
    return Math.abs(brightness(style.color) - brightness(style.backgroundColor))
  })
  assert(contrast > 80)
  // A tap on another image before the two checks finish cancels this save.
  await pc.evaluate(() => {
    const original = window.fetch
    window.fetch = async (url, init) => {
      if (!String(url).includes('/image/') || !init?.headers?.['X-Orbit-View']) return original(url, init)
      return new Promise((_, reject) =>
        init.signal.addEventListener('abort', () => {
          window.fetch = original
          window.abortedImage = true
          reject(new DOMException('Cancelled', 'AbortError'))
        }),
      )
    }
  })
  await save.click()
  await button(pc, '核对中…').waitFor()
  await click(pc, '移除对比图 B')
  await pc.waitForFunction(() => window.abortedImage)
  assert.deepEqual(await saved(pc), [])
  await slot(pc, 1).click()
  missing = true
  await save.click()
  await pc.locator('.sp-error').waitFor()
  assert.deepEqual(await saved(pc), [])
  missing = false
  await save.press('Enter')
  await button(pc, '已保存').waitFor()
  assert(await button(pc, '已保存').isDisabled())
  assert(requests.length >= 3 && requests.every((v) => v === board.view))
  const [[key, value]] = await saved(pc)
  assert.equal(key, 'orbit.pairs.local.' + board.view)
  const [[a, b]] = JSON.parse(value)
  for (const [token, name] of [
    [a, first],
    [b, second],
  ]) {
    assert.match(token, /^[0-9a-f]{48}$/)
    assert(ids.some((p) => p.id + p.snapshot.digest === token && p.name === name))
  }
  assert.equal(value, JSON.stringify([[a, b]]))
  await click(pc, '移除对比图 A')
  await slot(pc, 0).click()
  await click(pc, '更新顺序')
  await button(pc, '已保存').waitFor()
  assert.deepEqual(await saved(pc), [[key, JSON.stringify([[b, a]])]])
  await slot(pc, 2).click()
  await save.click()
  await button(pc, '已保存').waitFor()
  const records = JSON.parse((await saved(pc))[0][1])
  assert.equal(records.length, 2)
  await pc.reload()
  await gallery(pc)
  await button(pc, '已存对比').press('Enter')
  await modal(pc).waitFor()
  await check(pc, 'shelf')
  const reopen = button(modal(pc), '打开对比 2')
  missing = true
  await reopen.click()
  await modal(pc).locator('.sp-error').waitFor()
  assert.equal(await pc.locator('.gallery').count(), 0)
  missing = false
  await reopen.press('Enter')
  await pc.locator('.gallery').waitFor()
  const names = await pc.locator('.compare-pickers b').allTextContents()
  assert(names[0].includes(second.split('.')[0]) && names[1].includes(first.split('.')[0]))
  await check(pc, 'restored')
  await click(pc, '关闭图片')
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await click(pc, '退出自由对比')
  const replace = structuredClone(board)
  replace.archive.items.find((p) => p.id === a.slice(0, 24)).snapshot.digest = 'd'.repeat(24)
  await pc.route('**/api/board*', (r) => r.fulfill({ json: replace }))
  await pc.reload()
  await gallery(pc)
  await click(pc, '已存对比')
  assert(await reopen.isDisabled())
  assert.equal(await modal(pc).locator('.sp-missing').count(), 1)
  await check(pc, 'missing')
  await click(modal(pc), '移除对比 2')
  await pc.keyboard.press('Escape')
  await modal(pc).waitFor()
  assert.deepEqual(JSON.parse((await saved(pc))[0][1]), records)
  await click(modal(pc), '移除对比 2')
  await click(modal(pc), '确认移除')
  assert.deepEqual(JSON.parse((await saved(pc))[0][1]), [records[0]])
  await click(modal(pc), '清空记录')
  await click(modal(pc), '取消')
  assert.equal((await saved(pc)).length, 1)
  await click(modal(pc), '清空记录')
  await click(modal(pc), '确认清空')
  await modal(pc).waitFor({ state: 'detached' })
  assert.deepEqual(await saved(pc), [])
  assert.deepEqual((await call('board')).archive.items, ids)
  console.log('✓ opt-in only, snapshot checks, ordered restore, reverse deduplication and local removal')

  const mobile = await phone()
  await gallery(mobile, true)
  assert.deepEqual(await saved(mobile), [])
  await click(mobile, '自由对比')
  await slot(mobile, 0).click()
  await slot(mobile, 1).click()
  await click(mobile, '保存对比')
  await button(mobile, '已保存').waitFor()
  await slot(mobile, 2).click()
  await click(mobile, '保存对比')
  await button(mobile, '已保存').waitFor()
  const stored = await saved(mobile)
  assert.equal(stored[0][0], 'orbit.pairs.device.' + board.view)
  await mobile.locator('.archive-page').evaluate((node) => {
    for (let el = node; el; el = el.parentElement) el.scrollTop = 0
    window.scrollTo(0, 0)
  })
  await check(mobile, 'phone')
  await mobile.locator('.theme-btn').click()
  await click(mobile, '已存对比')
  await modal(mobile).waitFor()
  await check(mobile, 'night')
  await click(modal(mobile), '清空记录')
  for (const [width, height] of [
    [320, 700],
    [360, 810],
    [430, 920],
    [700, 385],
    [768, 920],
  ]) {
    await mobile.setViewportSize({ width, height })
    await check(mobile)
  }
  await click(modal(mobile), '取消')
  await click(modal(mobile), '打开对比 1')
  await mobile.locator('.gallery').waitFor()
  await click(mobile, '关闭图片')
  await mobile.locator('.gallery').waitFor({ state: 'detached' })
  await mobile.setViewportSize({ width: 390, height: 850 })
  const info = await mobile.request.get(mobile.url() + 'api/info').then((r) => r.json())
  const restricted = { ...info, transport: 'lan', verification: undefined }
  await mobile.route('**/api/info', (r) => r.fulfill({ json: restricted }))
  await mobile.reload()
  await gallery(mobile, true)
  await click(mobile, '自由对比')
  await mobile.locator('.sp-disabled').waitFor()
  assert.equal(await mobile.locator('.sp-open,.sp-save').count(), 0)
  Object.assign(restricted, info, { verification: 'chatgpt' })
  await mobile.reload()
  await gallery(mobile, true)
  assert.equal(await mobile.locator('.sp-open').count(), 0)
  await click(mobile, '自由对比')
  await button(mobile, '保存对比').waitFor()
  Object.assign(restricted, info, { view: 'e'.repeat(24) })
  await mobile.route('**/api/board*', (r) => r.fulfill({ json: { ...board, view: restricted.view } }))
  await mobile.reload()
  await gallery(mobile, true)
  assert.equal(await mobile.locator('.sp-open').count(), 0)
  assert.deepEqual(await saved(mobile), stored)
  console.log('✓ phone, keyboard, dark and narrow layouts, restricted access and changed identity')

  const synthetic = Array.from({ length: 12 }, (_, i) => [(i + 1).toString(16).repeat(48), 'f'.repeat(48)])
  await pc.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [key, synthetic])
  await pc.reload()
  await gallery(pc)
  await click(pc, '自由对比')
  await slot(pc, 0).click()
  await slot(pc, 1).click()
  assert(await button(pc, '保存对比').isDisabled())
  await pc.getByText(/已存满/).waitFor()
  await pc.evaluate((k) => localStorage.setItem(k, '{bad data'), key)
  await pc.reload()
  await gallery(pc)
  await click(pc, '自由对比')
  await pc.locator('.sp-disabled').waitFor()
  assert.deepEqual(await saved(pc), [[key, '{bad data']])
  await pc.evaluate((k) => localStorage.removeItem(k), key)
  await pc.addInitScript(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('orbit.pairs.')) throw new DOMException('No storage', 'QuotaExceededError')
      return write.call(this, k, v)
    }
  })
  await pc.reload()
  await gallery(pc)
  await click(pc, '自由对比')
  await slot(pc, 0).click()
  await slot(pc, 1).click()
  await save.click()
  await pc.locator('.sp-error').waitFor()
  assert.deepEqual(await saved(pc), [])
  assert(await button(pc, '开始对比').isEnabled())
  await pc.addInitScript(() => {
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('orbit.pairs.')) throw new DOMException('Storage unavailable', 'SecurityError')
      return read.call(this, key)
    }
  })
  await pc.reload()
  await gallery(pc)
  await click(pc, '自由对比')
  await pc.locator('.sp-disabled').waitFor()
  assert.equal(await save.count(), 0)
  console.log('✓ bounded, corrupted and unavailable storage falls back to temporary comparison')
})
