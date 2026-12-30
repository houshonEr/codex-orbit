// All writes and downloads in this suite use disposable, generated sample projects.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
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
const pictures = process.env.ORBIT_PROJECT_SHOTS === '1'
const sky = '星图工作室'
const desc = '从恒星定位到月升时刻，制作一套适合夜间阅读的观测图与海报。'
const note = '定稿青绿色夜景，保留四版配色以便回顾。'
let browser
async function check(p, name) {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(pictures ? 430 : 110)
  const over = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.project-index,.project-card,.project-desk,.desk-gallery,.desk-files,.desk-milestones,.report-popup,.report-formats,.popup-body,.desk-top,.watch-panel',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
  )
  assert.deepEqual(over, [], name + ' overflow ' + JSON.stringify(over))
  if (pictures)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile('.local/v050/' + name + '.webp')
}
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
  await p.route('**/*', (route) => (route.request().url().startsWith(url) ? route.continue() : route.abort()))
  p.setDefaultTimeout(14000)
  await p.goto(url)
  if (phone) await p.getByRole('button', { name: '进入任务看板' }).click()
  await p.locator('.activity-panel').waitFor()
  return p
}
const nav = (p, name, phone = false) =>
  p
    .locator(phone ? '.mobile-nav' : '.main-nav')
    .getByText(name, { exact: true })
    .click()
const skyCard = (p) => p.locator('.project-card').filter({ hasText: sky })
const tab = (p, key) => p.locator('.desk-tabs button[data-tab="' + key + '"]').click()

async function desk(p, phone) {
  const prefix = phone ? 'mobile-' : ''
  await nav(p, phone ? '项目' : '项目一览', phone)
  const card = skyCard(p)
  await card.waitFor()
  assert.equal(await p.locator('.project-card').count(), 3)
  if (!phone) {
    await card.locator('.project-pin').click()
    await card.locator('.project-pin[aria-pressed=true]').waitFor()
    await card.locator('.project-settings').click()
    await p.getByLabel('项目介绍', { exact: true }).fill(desc)
    await p.locator('.profile-colors [data-color="#297568"]').click()
    await p.locator('.profile-covers button[data-photo]').nth(1).click()
    await check(p, 'profile')
    await p.locator('.profile-save').click()
    await p.locator('.profile-dialog').waitFor({ state: 'detached' })
    await p.getByLabel('搜索项目').fill('恒星定位')
    assert.equal(await p.locator('.project-card').count(), 1)
    await p.getByLabel('搜索项目').fill('')
    await card.locator('.project-settings').click()
    await p.locator('.profile-archived').click()
    await p.locator('.profile-save').click()
    await card.waitFor({ state: 'detached' })
    await p.locator('.projects-archived').click()
    await card.locator('.project-settings').click()
    await p.locator('.profile-archived').click()
    await p.locator('.profile-save').click()
    await card.waitFor({ state: 'detached' })
    await p.locator('.projects-archived').click()
    await card.waitFor()
  } else assert.equal(await p.locator('.project-settings').count(), 0)
  await check(p, prefix + 'projects')
  await card.locator('.stretch').click()
  await p.locator('.project-desk').waitFor()
  await p.locator('.project-desk').getByText(desc).waitFor()
  await p.locator('.evo-entry').first().waitFor()
  await check(p, prefix + 'desk')
  await tab(p, 'gallery')
  await p.locator('.desk-gallery .desk-compare').first().waitFor()
  await check(p, prefix + 'evolution')
  await p.locator('.desk-compare').first().click()
  await p.locator('.gallery .split input').waitFor()
  await p.locator('.gallery .close').click()
  await tab(p, 'files')
  await p.getByLabel('搜索文件').fill('canvas.ts')
  await p.locator('.desk-files details summary').first().click()
  await p.locator('.desk-files details[open] button').first().waitFor()
  await check(p, prefix + 'files')
  await p.locator('.desk-files details[open] button').first().press('Enter')
  const detail = p.getByRole('dialog', { name: '任务详情' })
  const files = detail.locator('.detail-heading').filter({ hasText: '改动文件' })
  await files.waitFor()
  // WebKit may deliver the previous back navigation after the next pushState.
  await p.evaluate(async () => {
    const previous = new URL(location.href)
    previous.hash = ''
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: previous.href }))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
  assert.equal(await files.isVisible(), true)
  await detail.getByRole('button', { name: '关闭任务详情' }).click()
  await detail.waitFor({ state: 'detached' })
  await tab(p, 'milestones')
  if (!phone) {
    await p.locator('.milestone-add').click()
    const select = p.getByLabel('选择任务')
    const target = await select.locator('option').filter({ hasText: '青绿色' }).first().getAttribute('value')
    await select.selectOption(target)
    await p.getByLabel('里程碑备注').fill(note)
    await p.locator('.milestone-save').click()
  } else assert.equal(await p.locator('.milestone-add').count(), 0)
  await p.locator('.desk-milestones').getByText(note).waitFor()
  await check(p, prefix + 'milestones')
  await p.locator('.project-report').click()
  const popup = p.locator('.report-popup')
  await popup.waitFor()
  assert.equal(await popup.locator('button[data-format]').count(), phone ? 3 : 4)
  await check(p, prefix + 'report')
  await popup.getByLabel('报告范围').selectOption('milestones')
  await popup.getByText(/1 轮任务/).waitFor()
  if (!phone) {
    for (const format of ['html', 'md', 'zip']) {
      await popup.locator('[data-format="' + format + '"]').click()
      const [download] = await Promise.all([
        p.waitForEvent('download'),
        popup.locator('.report-download').click(),
      ])
      assert.equal(await download.failure(), null)
      assert.ok(download.suggestedFilename().endsWith('.' + format))
      if (pictures) await download.saveAs('.local/v050/generated.' + format)
    }
    if (process.platform === 'win32') {
      await popup.getByLabel('报告范围').selectOption('all')
      await popup.locator('[data-format=pdf]').click()
      const [download] = await Promise.all([
        p.waitForEvent('download'),
        popup.locator('.report-download').click(),
      ])
      assert.equal(await download.failure(), null)
      if (pictures) await download.saveAs('.local/v050/generated.pdf')
    }
  }
  await popup.locator('.close').click()
  await p.locator('.theme-btn').click()
  await tab(p, 'tasks')
  await p.locator('.evo-entry').first().waitFor()
  await check(p, prefix + 'night')
  if (phone) {
    await p.setViewportSize({ width: 320, height: 700 })
    for (const key of ['tasks', 'files', 'milestones', 'gallery']) {
      await tab(p, key)
      await check(p, 'narrow-' + key)
    }
  }
  await p.locator('.theme-btn').click()
  await p.getByLabel('切换项目', { exact: true }).selectOption({ label: '潮汐观测站' })
  await p.locator('.desk-title').getByText('潮汐观测站').waitFor()
}
async function watch(p) {
  await nav(p, '成果画廊')
  await p.locator('.archive-settings').click()
  const panel = p.locator('.watch-panel')
  await panel.getByText('添加目录').click()
  await panel.getByLabel('监控项目').selectOption({ label: sky })
  await panel.getByPlaceholder('例如 output/charts').fill('exports')
  await panel.getByText('开始监控').click()
  await panel.locator('.watch-rule').waitFor()
  app.stdin.write('render\n')
  assert.equal((await lines.next()).value, 'ok')
  await panel.getByText('重新检查').click()
  await panel
    .getByText(/1 张图片/)
    .first()
    .waitFor()
  await check(p, 'storage')
  await panel.getByRole('button', { name: '停止监控' }).click()
  await panel.locator('.watch-rule').waitFor({ state: 'detached' })
  await p.locator('.vault-dialog .close').click()
  await p.locator('.archive-card').filter({ hasText: '展厅海报.png' }).waitFor()
}
try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const p = await open(base)
  await check(p, 'overview')
  await desk(p, false)
  console.log('✓ project preferences, workbench, milestones, version timeline and report downloads')
  const remote = await p.request.get(base + 'api/remote/info').then((r) => r.json())
  const m = await p.request
    .post(base + 'api/remote/approve', {
      headers: { 'X-Orbit': '1' },
      data: { device: remote.devices[0].id, mode: 'device', account: remote.account },
    })
    .then((r) => r.json())
  const phone = await open(m.url, true)
  await check(phone, 'phone')
  await desk(phone, true)
  await phone.context().close()
  console.log('✓ mobile workbench, read-only access, desktop milestone sync, 320 px night layout')
  await p.bringToFront()
  await watch(p)
  assert.deepEqual(errors, [])
  console.log('✓ approved folder polling, health refresh and preserving versions after stopping')
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
}
