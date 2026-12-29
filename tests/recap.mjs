// Synthetic sessions only. Exercise both the account view and the separate browser used by a phone.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const service = spawn(python, ['-u', '-m', 'tests.archive_fixture', '--baseline'], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: service.stdout })[Symbol.asyncIterator]()
const errors = []
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const change = async (name, page) => {
  service.stdin.write(name + '\n')
  assert.equal((await lines.next()).value, 'ok')
  // Let the regular projection refresh before simulating a single sync or reopening a page.
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const url = new URL('/api/board?refresh=1', page.url())
    const board = await (await page.request.get(url.href)).json()
    const task = board.tasks.find((t) => t.title.includes('优化手机上的星图'))
    if (name === 'finish' ? task.state === 'done' : task.summary.includes(name.split('-').at(-1))) return
    await new Promise((done) => setTimeout(done, 150))
  }
  assert.fail('The simulated update did not reach the board')
}
let browser

async function visit(base, phone = false) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  const context = await browser.newContext({
    viewport: phone ? { width: 375, height: 812 } : { width: 1440, height: 940 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  await context.route('**/*', (route) => {
    if (route.request().url().startsWith(base)) return route.continue()
    errors.push('unexpected remote request')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12000)
  if (!phone) {
    // The initial visible board predates two public notes. Leave all task IDs,
    // media and drill-down endpoints intact and let the service supply the new revisions.
    const earlier = await (await page.request.get(base + 'api/board')).json()
    for (const t of earlier.tasks.filter((t) => t.state === 'running')) {
      t.news = { kind: 'started', time: t.started, rev: '0'.repeat(24) }
    }
    await page.route('**/api/board*', (route) =>
      route.fulfill({ json: earlier, headers: { ETag: '"previous"' } }),
    )
  }
  await page.goto(base)
  if (phone) await button(page, '进入任务看板').click()
  await page.locator('.live-section .task').first().waitFor()
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('orbit.recap.')))
  assert.equal(await page.locator('.recap-banner,.news-btn b').count(), 0)
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  await button(page, '切换到夜间模式').click()
  return page
}

async function width(page) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return [
      document.documentElement,
      ...document.querySelectorAll(
        '.topbar,.workspace,.recap-banner,.updates-summary,.updates-list,.recap-heading,.recap-group,.update-item,.popup-body,.detail-scroll',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth])
  })
  assert.deepEqual(overflow, [])
}

async function ready(page) {
  await page.locator('.recap-banner').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await width(page)
}

async function scope(page, which) {
  await button(page, '账号与同步范围').click()
  await page.locator('.scope-list button').nth(which).click()
  await page.locator('.activity-panel').waitFor()
}

async function sync(page) {
  const response = page.waitForResponse((r) => r.url().includes('/api/board?refresh=1'))
  await button(page, '立即同步').first().click()
  await response
}

async function controls(page) {
  await page.locator('.sync-state:visible').click()
  const dialog = page.getByRole('dialog', { name: '同步设置' })
  await dialog.getByRole('switch', { name: '自动同步' }).click()
  await dialog.locator('.close').click()
}

async function review(page) {
  await page.unroute('**/api/board*')
  await page.reload()
  await ready(page)
  await scope(page, 1)
  assert.equal(await page.locator('.recap-banner').count(), 0)
  await scope(page, 0)
  await ready(page)
  // Newer foreground progress must remain unread when acknowledging the away batch.
  await change('pulse-101', page)
  await page
    .locator('.live-section')
    .getByText(/样本 101/)
    .waitFor()
  await page.locator('.recap-banner button').click()
  assert.equal(await page.locator('.recap-project').count(), 2)
  const board = await (await page.request.get(new URL('/api/board', page.url()).href)).json()
  const involved = board.tasks.filter((t) => t.state === 'running')
  const sum = (key) => involved.reduce((n, t) => n + t[key], 0)
  const stats = await page.locator('.recap-stats').innerText()
  assert.match(stats, new RegExp(sum('files') + ' 个文件（跨轮重复计数）'))
  assert.ok(stats.includes('+' + sum('added')) && stats.includes('−' + sum('removed')))
  await page.locator('.recap-project[aria-expanded="false"]').click()
  await page.locator('.recap-newer').waitFor()
  await width(page)
  await button(page, '将这批标为已读').click()
  await page.locator('.recap-banner').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.news-btn b').innerText(), '1')
  await page.locator('.update-item.unread').click()
  await page
    .locator('.live-update')
    .getByText(/样本 101/)
    .waitFor()
  await page.locator('.news-btn b').waitFor({ state: 'detached' })
  await button(page, '关闭任务详情').click()
  // Detail closes via history.back(). Let popstate finish before reloading.
  await page.locator('dialog.detail').waitFor({ state: 'detached' })
  await page.waitForURL((url) => !url.hash.startsWith('#task='))
  await page.reload()
  await page.locator('.activity-panel').waitFor()
  assert.equal(await page.locator('.recap-banner').count(), 0)
}

async function resume(page) {
  await controls(page)
  await page.locator('.warn').waitFor()
  await change('pulse-202', page)
  await sync(page)
  await ready(page)
  await page.locator('.recap-banner button').click()
  await page
    .locator('.recap-group')
    .getByText(/样本 202/)
    .waitFor()
  await button(page, '全部标为已读').click()
  await page.locator('.updates-popup .close').click()
  await controls(page)
  await page.locator('.warn').waitFor({ state: 'detached' })
  await page.route('**/api/board*', (r) => r.fulfill({ status: 503 }))
  await sync(page)
  await page.locator('.warn').waitFor()
  await change('pulse-303', page)
  await page.unroute('**/api/board*')
  await sync(page)
  await ready(page)
  const records = await page.evaluate(() =>
    Object.entries(localStorage).filter(([k]) => /^orbit\.(seen|recap)\./.test(k)),
  )
  assert.ok(records.length >= 4)
  assert.doesNotMatch(JSON.stringify(records), /样本|星图|潮汐|\.png|example\.test/)
}

async function archiveOnly(page, base) {
  await page.locator('.recap-banner button').click()
  await button(page, '全部标为已读').click()
  await page.locator('.updates-popup .close').click()
  const board = async () => (await page.request.get(base + 'api/board?refresh=1')).json()
  const previous = await board()
  const project = previous.projects.find((p) => p.name === '星图工作室').id
  const result = await page.request.post(base + 'api/archive/watch', {
    headers: { 'X-Orbit': '1', 'X-Orbit-View': previous.view },
    data: { op: 'add', project, folder: 'exports' },
  })
  assert.ok(result.ok())
  await page.goto('about:blank')
  service.stdin.write('render\n')
  assert.equal((await lines.next()).value, 'ok')
  const deadline = Date.now() + 10000
  let image
  while (Date.now() < deadline) {
    const current = await board()
    image = current.archive.items.find((p) => p.snapshot.origin === 'watch')
    if (image) {
      assert.equal(
        previous.tasks.find((t) => t.id === image.task).news.rev,
        current.tasks.find((t) => t.id === image.task).news.rev,
      )
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert.ok(image)
  await page.goto(base)
  await ready(page)
  await page.reload()
  await ready(page)
  assert.equal(await page.locator('.news-btn b').innerText(), '1')
  assert.equal(await page.locator('.recap-banner small').innerText(), '新增 1 个图片版本')
  await page.locator('.recap-banner button').click()
  assert.equal(await page.locator('.recap-images button').count(), 1)
  assert.equal(await page.locator('.recap-newer').count(), 0)
  assert.match(await page.locator('.recap-media').innerText(), /目录监控 1 个/)
  assert.ok(
    await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k]) => k.startsWith('orbit.recap.'))
        .every(([, v]) => !v.includes('展厅海报')),
    ),
  )
  for (const w of [320, 375, 1440]) {
    await page.setViewportSize({ width: w, height: 900 })
    await width(page)
  }
  await page.locator('.recap-images button').click()
  const archive = page.locator('.archive-inspector:visible .archive-download')
  await archive.waitFor()
  assert.ok((await archive.getAttribute('href')).endsWith('/archive/file/' + image.id))
  await page.locator('.topbar .news-btn:visible').click()
  await button(page, '将这批标为已读').click()
  await page.locator('.updates-popup .close').click()
  await page.reload()
  await page.locator('.activity-panel').waitFor()
  assert.equal(await page.locator('.recap-banner,.news-btn b').count(), 0)
}

try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const desktop = await visit(base)
  await review(desktop)
  await resume(desktop)
  await archiveOnly(desktop, base)
  console.log('✓ patch totals, watched image without a message, direct gallery link and deduplication')
  console.log('✓ recap, scope isolation, acknowledgement, pause and reconnect')

  const info = await (await desktop.request.get(base + 'api/remote/info')).json()
  const result = await desktop.request.post(base + 'api/remote/approve', {
    headers: { 'X-Orbit': '1' },
    data: { account: info.account, device: info.devices[0].id, mode: 'device' },
  })
  const { url } = await result.json()
  assert.notEqual(url, base)
  const phone = await visit(url, true)
  await phone.goto('about:blank')
  await change('finish', desktop)
  await phone.goto(url)
  await ready(phone)
  await phone.locator('.recap-banner button').click()
  await phone.locator('.recap-group').getByText('已返回结果').waitFor()
  for (const w of [375, 320, 430]) {
    await phone.setViewportSize({ width: w, height: 812 })
    await width(phone)
  }
  await phone.locator('.recap-group .update-item').click()
  await phone.locator('.reply').waitFor()
  await width(phone)
  await button(phone, '关闭任务详情').click()
  await phone.locator('dialog.detail').waitFor({ state: 'detached' })
  await phone.locator('.recap-banner').waitFor({ state: 'detached' })
  await button(phone, '切换到日间模式').click()
  assert.equal(await desktop.locator('html').getAttribute('data-theme'), 'dark')
  assert.deepEqual(errors, [])
  console.log('✓ private mobile catch-up, cross-reload theme and responsive task drill-down')
} finally {
  service.stdin.end('stop\n')
  await browser?.close()
  if (service.exitCode === null) await new Promise((done) => service.once('exit', done))
}
