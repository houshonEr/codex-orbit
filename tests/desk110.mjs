// Uses only the throwaway project, snapshots and phone in archive_fixture.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const app = spawn(
  process.env.PYTHON || (existsSync(venv) ? venv : 'python'),
  ['-u', '-m', 'tests.archive_fixture'],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
)
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
let browser
const tab = (p, key) => p.locator('.desk-tabs button[data-tab="' + key + '"]')
const turn = (p, title) => p.locator('.turn-select').filter({ hasText: title })
async function open(url, phone = false) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.ok(!url.includes(':43127'))
  const p = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 992 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: 'reduce',
  })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (r) => {
    if (r.request().url().startsWith(url)) return r.continue()
    errors.push('unexpected remote request')
    return r.abort()
  })
  p.setDefaultTimeout(12000)
  await p.goto(url)
  if (phone) await p.getByRole('button', { name: '进入任务看板' }).click()
  await p
    .locator(phone ? '.mobile-nav' : '.main-nav')
    .getByText(phone ? '项目' : '项目一览', { exact: true })
    .click()
  await p.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
  await p.locator('.turn-rail').waitFor()
  return p
}

async function check(p, width) {
  await p.setViewportSize({ width, height: p.viewportSize().height })
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(110)
  const over = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.project-desk,.desk-tabs,.desk-hero,.desk-top,.turn-layout,.evolution,.turn-content,.turn-facts,.turn-select,.turn-heading,.turn-mobile,.turn-actions,.turn-actions .command-continue,.turn-links,.turn-meta,.turn-labels',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
  )
  assert.deepEqual(over, [], width + ' px overflow ' + JSON.stringify(over))
}
async function shot(p, name) {
  if (process.env.ORBIT_PROJECT_SHOTS !== '1') return
  await mkdir('.local/v110', { recursive: true })
  await p.waitForTimeout(350)
  await sharp(await p.screenshot({ animations: 'disabled' }))
    .webp({ quality: 93 })
    .toFile('.local/v110/' + name + '.webp')
}
async function reconnect(p) {
  const board = '**/api/board*'
  await p.route(board, (r) => r.abort())
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await p.getByText('服务连接中断', { exact: true }).waitFor()
  assert.equal(await p.locator('.project-desk').count(), 0)
  await p.unroute(board)
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await p.locator('.project-desk').waitFor()
}
async function verify(p, phone = false) {
  await turn(p, '青绿色夜景').click()
  await p.locator('.turn-reply').filter({ hasText: '四层山脊' }).waitFor()
  await p.locator('.turn-frame img').evaluate((img) => img.decode())
  const active = () => p.locator('.evo-entry[data-current=true]').getAttribute('data-id')
  const id = await active()
  assert.ok(id)
  assert.equal(await p.locator('.turn-content').getAttribute('data-id'), id)
  assert.equal(await p.locator('.turn-facts').getAttribute('data-id'), id)
  assert.equal(await p.locator('.turn-facts code').count(), 2)
  assert.equal(await tab(p, 'collab').count(), 1)
  if (phone) assert.equal(await p.locator('.turn-visual .review-entry').count(), 0)
  await p.mouse.move(2, 2)
  await p.evaluate((phone) => window.scrollTo(0, phone ? 234 : 0), phone)
  await check(p, p.viewportSize().width)
  await shot(p, phone ? 'mobile-desk110' : 'desk110')
  if (!phone) {
    const [left, center, right] = await Promise.all(
      ['.turn-rail', '.turn-content', '.turn-facts'].map((css) => p.locator(css).boundingBox()),
    )
    assert.ok(left.x + left.width < center.x && center.x + center.width < right.x)
    await turn(p, '青绿色夜景').press('ArrowDown')
    await p.waitForFunction(
      (id) => document.querySelector('.evo-entry[data-current=true]').dataset.id !== id,
      id,
    )
    await p.locator('.turn-content footer').getByText('上一条', { exact: true }).click()
    await p.locator('.turn-reply').filter({ hasText: '四层山脊' }).waitFor()
    assert.equal(await active(), id)
  }
  await p.locator('.turn-visual').getByText('对比 V3', { exact: true }).click()
  await p.getByLabel('调节图片分隔位置').waitFor()
  await p.goBack()
  await p.locator('.gallery').waitFor({ state: 'detached' })
  assert.equal(await active(), id)
  if (phone) await p.locator('.turn-mobile').getByText('执行明细').click()
  await p.locator('.turn-facts code').first().waitFor()
  if (phone) {
    await p.locator('.turn-facts').getByText('待处理问题').click()
    await p.locator('.assistant-columns[data-pane=issues]').waitFor()
    await tab(p, 'tasks').click()
    await p.locator('.turn-facts code').first().waitFor()
    assert.equal(await active(), id)
    await tab(p, 'files').click()
    await p.locator('.desk-files').waitFor()
    await reconnect(p)
    await p.locator('.desk-files').waitFor()
    await tab(p, 'tasks').click()
    await p.locator('.turn-facts code').first().waitFor()
    assert.equal(await active(), id)
  }
  await turn(p, '手机上的星图').click()
  await p.locator('.turn-plan li.active').waitFor()
  assert.equal(await p.locator('.turn-plan li').count(), 4)
  const running = await active()
  assert.notEqual(running, id)
  assert.equal(await p.locator('.turn-facts').getAttribute('data-id'), running)
  if (!phone) {
    await p.locator('.turn-actions .command-continue').filter({ hasText: '查看控制方式' }).waitFor()
    for (const width of [1700, 1920, 1680, 1440]) await check(p, width)
  }
  await p.evaluate(() => window.scrollTo(0, 120))
  const y = await p.evaluate(() => window.scrollY)
  await tab(p, 'files').click()
  await p.locator('.desk-files').waitFor()
  await tab(p, 'tasks').click()
  await p.locator('.turn-plan li.active').waitFor()
  assert.equal(await active(), running)
  await p.waitForFunction((y) => Math.abs(window.scrollY - y) < 2, y)
  if (phone) await p.locator('.turn-mobile').getByText('本轮成果').click()
  await turn(p, '整理夏季星空').click()
  await p.locator('.turn-reply').waitFor()
  assert.equal(await p.locator('.turn-frame').count(), 0)
  await turn(p, '青绿色夜景').click()
  await p.locator('.turn-frame').waitFor()
  await p.locator('.theme-btn').click()
  await p.evaluate(() => {
    document.documentElement.dataset.density = 'compact'
  })
  for (const width of phone
    ? [430, 390, 375, 360, 320]
    : [1680, 1300, 1220, 1120, 1024, 941, 940, 920, 800, 769, 738, 715, 625, 600, 520, 390, 320])
    await check(p, width)
  if (phone) {
    await p.locator('.desk-filter-toggle').click()
    await p.locator('.desk-task-pane .filters').waitFor()
    await check(p, 320)
    await p.locator('.desk-task-pane .sort-btn').click()
    await p.locator('.desk-task-pane .sort-btn').filter({ hasText: '最早更新' }).waitFor()
    await reconnect(p)
    await p.locator('.desk-task-pane .filters').waitFor()
    await p.locator('.turn-frame').waitFor()
    assert.equal(await active(), id)
    assert.match(await p.locator('.desk-task-pane .sort-btn').textContent(), /最早更新/)
    await tab(p, 'files').click()
    await p.locator('.desk-files').waitFor()
    await p.locator('.mobile-nav').getByText('项目', { exact: true }).click()
    await p.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
    await p.locator('.turn-rail').waitFor()
    assert.equal(await tab(p, 'tasks').getAttribute('aria-pressed'), 'true')
    assert.equal(await p.locator('.desk-filter-toggle').getAttribute('aria-expanded'), 'false')
    assert.match(await p.locator('.desk-task-pane .sort-btn').textContent(), /最近更新/)
  }
}
try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const p = await open(base)
  await verify(p)
  console.log('✓ Three-column linked timeline, file inspector, comparison and reading position')
  const info = await p.request.get(base + 'api/remote/info').then((r) => r.json())
  const grant = await p.request
    .post(base + 'api/remote/approve', {
      headers: { 'X-Orbit': '1' },
      data: { device: info.devices[0].id, mode: 'device', account: info.account },
    })
    .then((r) => r.json())
  const phone = await open(grant.url, true)
  await verify(phone, true)
  assert.deepEqual(errors, [])
  console.log('✓ Mobile timeline, offline recovery, pane switching, compact and night layout at 320–1680 px')
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
}
