// Only use the disposable synthetic gallery and a simulated approved mobile browser.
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
const moon = '环月海报.png'
const tide = '潮位曲线.png'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const press = (page, name) => button(page, name).click()
const film = (page, name) => page.locator('.archive-story').filter({ hasText: name })
const turn = (page, name) => page.locator('.archive-turn').filter({ hasText: name }).first()
const close = async (page) => {
  await press(page, '关闭图片')
  await page.locator('.gallery').waitFor({ state: 'detached' })
}
let browser

async function open(url, phone = false) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.ok(!url.includes(':43127'))
  const p = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    isMobile: phone,
    hasTouch: phone,
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 990 },
  })
  p.setDefaultTimeout(14000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (route) => {
    if (route.request().url().startsWith(url)) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await p.goto(url)
  if (phone) await press(p, '进入任务看板')
  await p
    .locator(phone ? '.mobile-nav' : '.main-nav')
    .getByText(phone ? '画廊' : '成果画廊', { exact: true })
    .click()
  await p.locator('.archive-card').first().waitFor()
  return p
}

async function check(p, name = '') {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(name ? 250 : 65)
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.archive-page,.archive-tools,.archive-layouts,.archive-tray,.archive-grid,.archive-card,.archive-turn,.archive-turn-title,.archive-turn-body,.archive-turn-text,.archive-story,.archive-shot,.archive-inspector,.archive-sheet,.gallery-inside,.gallery-modes,.gallery-settings,.compare-pickers,.blend-slider',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(overflow, [], JSON.stringify(overflow))
  if (name && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v110', { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile('.local/v110/' + name + '.webp')
  }
}

async function screens(p) {
  await press(p, '瀑布流')
  await p.locator('.archive-grid.masonry').waitFor()
  const heights = await p.locator('.archive-thumb').evaluateAll((nodes) => nodes.map((n) => n.clientHeight))
  assert.ok(new Set(heights).size > 1)
  await check(p)
  await press(p, '按轮次')
  assert.equal(await p.locator('.archive-turn .archive-shot').count(), 11)
  await check(p, 'gallery110')
  await press(p, '版本演进')
  const reel = film(p, moon)
  assert.deepEqual(await reel.locator('.archive-tick b').allTextContents(), ['V01', 'V02', 'V03', 'V04'])
  await press(reel, '播放演进')
  await p.locator('.gallery-title').getByText('1 / 4').waitFor()
  await p.locator('.gallery-title').getByText('2 / 4').waitFor()
  await press(p, '暂停播放')
  await close(p)
  await press(p, '自由对比')
  await reel.locator('.archive-shot').first().click()
  assert.equal(await button(p, '开始对比').isDisabled(), true)
  await press(p, '按轮次')
  await p.getByLabel('搜索归档图片').fill(tide)
  await turn(p, tide).locator('.archive-shot').first().click()
  assert.equal(await button(p, '开始对比').isDisabled(), false)
  await press(p, '开始对比')
  const pickers = p.locator('.compare-pickers b')
  assert.match(await pickers.first().innerText(), /V1 · 环月/)
  assert.match(await pickers.last().innerText(), /潮位/)
  const sources = await p.locator('.compare-pickers small').allTextContents()
  assert.match(sources[0], /星图工作室 · 第 1 轮/)
  assert.match(sources[1], /潮汐观测站/)
  await press(p, '左右并排')
  await p.locator('.gallery-panes').waitFor()
  await check(p)
  await close(p)
  await press(p, '移除对比图 B')
  await press(p, '清除筛选')
  await press(p, '版本演进')
  await reel.locator('.archive-shot').nth(2).click()
  await reel.locator('.archive-shot').last().click()
  await press(p, '开始对比')
  assert.match(await pickers.last().innerText(), /V4 · 环月/)
}

async function compare(p) {
  const gallery = p.locator('.gallery')
  await press(gallery, '透明叠加')
  const slider = gallery.getByLabel('B 图不透明度')
  await slider.press('ArrowRight')
  assert.equal(await slider.inputValue(), '51')
  await p.waitForFunction(() =>
    [...document.querySelectorAll('.gallery-blend img')].every((el) => el.naturalWidth > 0),
  )
  await press(gallery, '放大')
  await press(gallery, '放大')
  const stage = await gallery.locator('.image-stage').boundingBox()
  const { x, y, width, height } = stage
  await p.mouse.move(x + width / 2, y + height / 2)
  await p.mouse.down()
  await p.mouse.move(x + width / 2 + 56, y + height / 2 + 33, { steps: 6 })
  await p.mouse.up()
  const transforms = await gallery
    .locator('.gallery-blend img')
    .evaluateAll((images) => images.map((img) => img.style.transform))
  assert.equal(transforms.length, 2)
  assert.equal(transforms[0], transforms[1])
  assert.ok(transforms[0].includes('scale(2)') && !transforms[0].includes('translate(0px, 0px)'))
  await press(gallery, '差异高亮')
  await gallery.locator('.gallery-diff canvas').waitFor()
  assert.match(await gallery.locator('.diff-field > div').getAttribute('style'), /scale\(2\)/)
  await press(gallery, '透明叠加')
  await press(gallery, '适应窗口')
  await gallery.getByText('100%', { exact: true }).waitFor()
  await check(p, 'blend110')
  for (const [width, height] of [
    [1024, 768],
    [780, 390],
    [540, 320],
    [430, 915],
    [320, 650],
  ]) {
    await p.setViewportSize({ width, height })
    await check(p)
  }
  await close(p)
  await press(p, '退出自由对比')
}

async function mobile(p) {
  await p.locator('.theme-btn').click()
  await press(p, '版本演进')
  await check(p, 'mobile-gallery110')
  const reel = film(p, moon)
  await press(reel, '向后翻阅版本')
  await button(reel, '向前翻阅版本').waitFor()
  await press(reel, '向前翻阅版本')
  await button(reel, '向前翻阅版本').waitFor({ state: 'detached' })
  await film(p, moon).locator('.archive-shot').nth(1).click()
  await p.locator('.archive-sheet').waitFor()
  assert.equal(await button(p, '标注与选版').count(), 0)
  await press(p, '加入对比')
  await p.locator('.archive-sheet').waitFor({ state: 'detached' })
  await film(p, moon).locator('.archive-shot').nth(2).click()
  await press(p, '开始对比')
  await press(p, '透明叠加')
  const stage = await p.locator('.image-stage').boundingBox()
  for (let i = 0; i < 2; i++) await p.touchscreen.tap(stage.x + stage.width / 2, stage.y + stage.height / 2)
  await p.locator('.gallery-zoom').getByText('200%').waitFor()
  await check(p)
  await close(p)
  for (const width of [390, 375, 320]) {
    await p.setViewportSize({ width, height: 750 })
    for (const mode of ['版本演进', '网格', '瀑布流', '按轮次']) {
      await press(p, mode)
      await check(p)
    }
  }
  await press(p, '退出自由对比')
  await turn(p, moon).locator('.archive-shot').first().click()
  await p.locator('.archive-sheet').waitFor()
  await check(p)
  await press(p, '关闭版本详情')
}

try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const p = await open(base)
  await screens(p)
  await compare(p)
  console.log('✓ grid, masonry, per-turn frames, version playback and cross-project comparison')
  const info = await p.request.get(base + 'api/remote/info').then((r) => r.json())
  const grant = await p.request
    .post(base + 'api/remote/approve', {
      data: { mode: 'device', account: info.account, device: info.devices[0].id },
      headers: { 'X-Orbit': '1' },
    })
    .then((r) => r.json())
  assert.notEqual(grant.url, base)
  await mobile(await open(grant.url, true))
  assert.deepEqual(errors, [])
  console.log(
    '✓ linked zoom, opacity, mobile double tap, narrow and landscape controls and view-only selection',
  )
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
