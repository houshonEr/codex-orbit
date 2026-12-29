// Integrated archive and comparison checks, using real sockets and synthetic images only.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const app = spawn(python, ['-u', '-m', 'tests.archive_fixture', '--baseline'], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
const moon = '环月海报.png'
const tide = '潮位曲线.png'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const versions = (board, name) => board.archive.items.filter((p) => p.name === name)
const loopback = /^http:\/\/127\.0\.0\.1:\d+\/$/
let browser

async function change(name) {
  app.stdin.write(name + '\n')
  assert.equal((await lines.next()).value, 'ok')
}

async function open(url, mobile = false) {
  assert.match(url, loopback)
  const context = await browser.newContext({
    viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 940 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  await context.route('**/*', (route) => {
    if (route.request().url().startsWith(url)) return route.continue()
    errors.push('unexpected remote request')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(url)
  if (mobile) await button(page, '进入任务看板').click()
  await page.locator('.activity-panel').waitFor()
  return page
}

async function checkWidth(page, state) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const elements = document.querySelectorAll(
      '.workspace,.archive-page,.archive-layout,.archive-grid,.archive-card,.archive-inspector,.archive-pair,' +
        '.archive-filters,.archive-sheet,.gallery-inside,.gallery-modes,.compare-pickers,.vault-dialog,.detail-scroll',
    )
    return [document.documentElement, ...elements]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth])
  })
  assert.deepEqual(overflow, [], state + ' overflow ' + JSON.stringify(overflow))
}

async function board(page) {
  const result = await page.request.get(new URL('/api/board?refresh=1', page.url()).href)
  assert.equal(result.status(), 200)
  return result.json()
}

async function download(page, photo) {
  const url = new URL('/api/archive/file/' + photo.id, page.url())
  const response = await page.request.get(url.href)
  assert.equal(response.status(), 200)
  const data = await response.body()
  const { format, width, height } = await sharp(data).metadata()
  assert.deepEqual([format, width, height], ['png', photo.snapshot.width, photo.snapshot.height])
  return data
}

async function authorizedPhone(page, base) {
  const info = await (await page.request.get(base + 'api/remote/info')).json()
  const response = await page.request.post(base + 'api/remote/approve', {
    data: { mode: 'device', account: info.account, device: info.devices[0].id },
    headers: { 'X-Orbit': '1' },
  })
  const { url } = await response.json()
  assert.notEqual(url, base)
  return open(url, true)
}

async function comparisons(page, mobile, record) {
  const card = (name) => page.locator('.archive-card').filter({ hasText: name })
  const info = page.locator('.archive-inspector:visible')
  const gallery = page.locator('.gallery')
  const close = async () => {
    await button(gallery, '关闭图片').click()
    await gallery.waitFor({ state: 'detached' })
  }
  const closeSheet = async () => {
    if (mobile) {
      await button(info, '关闭版本详情').click()
      await page.locator('.archive-sheet').waitFor({ state: 'detached' })
    }
  }
  const library = page.locator('.archive-page')
  await page
    .locator(mobile ? '.mobile-nav' : '.main-nav')
    .getByText(mobile ? '画廊' : '成果画廊', { exact: true })
    .click()
  await card(moon).waitFor()
  assert.equal(await library.locator('.archive-settings').count(), mobile ? 0 : 1)
  // The sky chart was most recently used as an input, so it is not backfilled.
  assert.equal(await library.locator('.archive-card').count(), 6)
  await checkWidth(page, 'archive grid')

  await library.getByLabel('筛选项目').selectOption(record.project)
  await library.getByLabel('归档日期').selectOption('week')
  await library.getByLabel('图片类型').selectOption('auto')
  await library.getByLabel('搜索归档图片').fill('青绿色')
  assert.equal(await library.locator('.archive-card').count(), 1)
  await card(moon).locator('.save').click()
  await button(library, '清除筛选').click()
  await button(library, '仅收藏').click()
  assert.equal(await library.locator('.archive-card').count(), 1)
  await button(library, '仅收藏').click()
  await card(moon).locator('.archive-select').click()
  await info.waitFor()
  assert.equal(await info.locator('.archive-version').count(), 4)
  assert.equal(await info.locator('.archive-download').getAttribute('href'), '/api/archive/file/' + record.id)
  await info.locator('.archive-version').last().click()
  assert.match(await info.locator('.archive-task').innerText(), /绘制环月观测海报/)
  await info.locator('.archive-version').first().click()
  await checkWidth(page, 'version timeline')

  await info.locator('.archive-preview').click()
  await gallery.waitFor()
  assert.match(await gallery.locator('.gallery-title').innerText(), /4 \/ 4/)
  assert.equal(
    await gallery.locator('.gallery-download').getAttribute('href'),
    '/api/archive/file/' + record.id,
  )
  await button(gallery, '连续播放').click()
  await gallery.locator('.gallery-title').getByText('1 / 4').waitFor()
  await button(gallery, '暂停播放').click()
  await close()

  await info.locator('.archive-compare').click()
  const slider = gallery.getByLabel('调节图片分隔位置')
  await slider.press('Home')
  assert.equal(await slider.inputValue(), '0')
  await button(gallery, '左右并排').click()
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('.gallery-panes img')]
    return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0)
  })
  await checkWidth(page, 'side by side')
  await button(gallery, '差异高亮').click()
  await gallery.locator('.gallery-diff canvas').waitFor()
  await gallery
    .locator('.diff-status')
    .filter({ hasText: /变化.*%/ })
    .waitFor()
  await checkWidth(page, 'difference')
  await button(gallery, '滑动对照').click()
  await slider.waitFor()
  await close()
  await info.locator('.archive-task').click()
  const task = page.locator('.task-archive')
  await task.waitFor()
  assert.equal(await task.locator('input[type=file]').count(), mobile ? 0 : 1)
  await button(task, '与上一版对比').click()
  await slider.waitFor()
  await close()
  await button(page, '关闭任务详情').click()
  await page.locator('.detail').waitFor({ state: 'detached' })
  await closeSheet()

  await card(tide).locator('.archive-select').click()
  await info.locator('.archive-compare').click()
  await button(gallery, '差异高亮').click()
  await gallery.getByText(/尺寸不同/).waitFor()
  assert.equal(await gallery.locator('canvas').count(), 0)
  await close()
  await closeSheet()
}

async function settings(page, name, enabled) {
  await page.locator('.archive-settings').click()
  const dialog = page.locator('.vault-dialog')
  const control = dialog.getByRole('switch', { name, exact: true })
  await control.waitFor()
  assert.equal(await control.getAttribute('aria-checked'), String(!enabled))
  const response = page.waitForResponse((r) => r.url().endsWith('/api/archive/settings'))
  await control.click()
  assert.equal((await response).status(), 200)
  await dialog.locator('[role=switch][aria-label="' + name + '"][aria-checked="' + enabled + '"]').waitFor()
  await checkWidth(page, 'storage settings')
  await dialog.locator('.close').click()
  await dialog.waitFor({ state: 'detached' })
}

async function manual(page, original) {
  await settings(page, '自动保存成果图', false)
  await change('extra')
  const paused = await board(page)
  assert.equal(paused.archive.enabled, false)
  assert.equal(versions(paused, moon).length, 4)
  await button(page.locator('.main-nav'), '任务总览').click()
  await button(page, '立即同步').first().click()
  // The preview used to move the save button while a pointer click was in flight.
  let release
  const blocked = new Promise((resolve) => {
    release = resolve
  })
  const images = '**/api/image/**'
  const pause = async (route) => {
    await blocked
    await route.fallback()
  }
  await page.route(images, pause)
  await page.locator('.task .stretch').filter({ hasText: '试排暖色版' }).click()
  const capture = page.locator('.store-one')
  await capture.waitFor()
  const initial = await capture.boundingBox()
  release()
  await page.locator('.image-tiles.single img').evaluate((img) => img.decode())
  await page.unroute(images, pause)
  const ready = await capture.boundingBox()
  assert.ok(Math.abs(ready.y - initial.y) <= 2, 'Loading the preview displaced the snapshot button')
  const response = page.waitForResponse((r) => r.url().endsWith('/api/archive/save'))
  await page.locator('.store-one').click()
  assert.equal((await response).status(), 200)
  await page.locator('.store-one').waitFor({ state: 'detached' })
  const before = await board(page)
  const saved = versions(before, moon)
  assert.equal(saved.length, 5)
  assert.equal(saved[0].snapshot.origin, 'manual')
  // Import a duplicate from the synthetic archive. Keep both associations but only one PNG.
  const name = '选刊插图.png'
  await page.getByLabel('选择要补充的图片').setInputFiles({ name, mimeType: 'image/png', buffer: original })
  await button(page, '加入本轮').click()
  await page.locator('.snap-entry').filter({ hasText: name }).waitFor()
  const after = await board(page)
  assert.equal(versions(after, name)[0].snapshot.origin, 'manual')
  assert.equal(after.archive.files, before.archive.files)
  await button(page, '关闭任务详情').click()
  await page.locator('.main-nav').getByText('成果画廊', { exact: true }).click()
  await page.locator('.archive-settings').click()
  const dialog = page.locator('.vault-dialog')
  const zip = await dialog.getByRole('link', { name: '导出 ZIP' }).getAttribute('href')
  assert.match(zip, /^\/api\/archive\/export\?view=/)
  const data = await page.request.get(new URL(zip, page.url()).href)
  assert.equal((await data.body()).subarray(0, 2).toString(), 'PK')
  await button(dialog, '管理版本').click()
  for (const [file, version] of [
    [name, 1],
    [tide, 3],
  ]) {
    await dialog.getByLabel('筛选待管理版本').fill(file)
    const remove = button(dialog, '移除快照 ' + file + ' V' + version)
    await remove.click()
    await button(dialog, '确认移除').click()
    await remove.waitFor({ state: 'detached' })
  }
  assert.equal(versions(await board(page), name).length, 0)
  await dialog.locator('.close').click()
  await settings(page, '自动保存成果图', true)
  await settings(page, '同时保存过程图', true)
  await change('review')
  const current = await board(page)
  assert.equal(versions(current, '亮度校对.png')[0].role, 'review')
  assert.equal(
    current.archive.items.some((p) => p.role === 'input'),
    false,
  )
  assert.equal(versions(current, moon).length, 5)
  // Resuming capture must not recreate a removed snapshot from the unchanged source file.
  assert.deepEqual(
    versions(current, tide).map((p) => p.snapshot.version),
    [2, 1],
  )
}

try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const desktop = await open(base)
  const initial = await board(desktop)
  assert.ok(initial.archive.enabled && !initial.archive.review)
  assert.ok(
    initial.archive.items.length && initial.archive.items.every((i) => i.snapshot.origin === 'baseline'),
  )
  await change('seed')
  const data = await board(desktop)
  assert.equal(
    data.archive.items.every((p) => p.role === 'result'),
    true,
  )
  const records = versions(data, moon)
  assert.equal(versions(data, '天鹅座·夜间.png').length, 0)
  assert.deepEqual(
    records.map((p) => p.snapshot.version),
    [4, 3, 2, 1],
  )
  assert.ok(records.every((p) => p.snapshot.origin === 'auto'))
  assert.equal(new Set(records.map((p) => p.snapshot.digest)).size, 4)
  assert.equal(versions(data, tide).length, 3)
  const original = await download(desktop, records[3])
  assert.ok(!original.equals(await download(desktop, records[0])))
  await button(desktop, '立即同步').first().click()
  await comparisons(desktop, false, records[0])
  console.log(
    '✓ automatic snapshots, version playback, project and date filters, slider, side by side and differences',
  )
  const phone = await authorizedPhone(desktop, base)
  await comparisons(phone, true, records[0])
  await phone.locator('.topbar .device-btn').click()
  const lite = phone.getByRole('switch', { name: '省流量模式' })
  await lite.click()
  assert.equal(await lite.getAttribute('aria-checked'), 'true')
  await phone.locator('.popup .close').click()
  await phone.locator('.archive-card').filter({ hasText: moon }).locator('.archive-select').click()
  const sheet = phone.locator('.archive-inspector:visible')
  await sheet.locator('.archive-preview img[src$="?tile=1"]').waitFor()
  await sheet.locator('.archive-compare').click()
  await button(phone.locator('.gallery'), '差异高亮').click()
  await phone.locator('.diff-status').filter({ hasText: '预览估算' }).waitFor()
  assert.ok(original.equals(await download(phone, records[3])))
  await phone.context().close()
  console.log('✓ mobile archive on a separate approved loopback device')
  await desktop.bringToFront()
  await manual(desktop, original)
  await change('remove')
  assert.equal(versions(await board(desktop), moon).length, 5)
  assert.ok(original.equals(await download(desktop, records[3])))
  assert.deepEqual(errors, [])
  console.log(
    '✓ storage controls, manual capture and import, deduplication, export, deletion and opt-in review captures',
  )
} finally {
  app.stdin.end('stop\n')
  await browser?.close()
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
