// A generated linked account with a temporary archive and a simulated mobile peer.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const app = spawn(
  process.env.PYTHON || (existsSync(venv) ? venv : 'python'),
  ['-u', '-m', 'tests.archive_fixture'],
  {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  },
)
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
const note = '手机横屏时图片是否完整？'
const edited = '手机横屏时图片是否完整？核对图例与刻度。'
const name = '潮汐观测站'
let browser

async function check(p, label = '') {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(label ? 300 : 80)
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.project-desk,.assistant,.desk-tabs,.assistant-plate,.assistant-top,.assistant-points,.issue-row,.issue-filters,.popup-body,.issue-sheet',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(overflow, [], JSON.stringify(overflow))
  if (label && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v060', { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile('.local/v060/' + label + '.webp')
  }
}
async function open(base, phone = false) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.ok(!base.includes(':43127'))
  const p = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 992 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: 'reduce',
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(11000)
  await p.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
  await p.goto(base)
  if (phone) await p.getByRole('button', { name: '进入任务看板' }).click()
  await p
    .locator(phone ? '.mobile-nav' : '.main-nav')
    .getByText(phone ? '项目' : '项目一览', { exact: true })
    .click()
  await p.locator('.project-card').filter({ hasText: name }).locator('.stretch').click()
  await p.locator('[data-tab=assistant]').click()
  await p.locator('.assistant-plate').waitFor()
  return p
}
async function report(p) {
  await p.getByRole('button', { name: '阶段报告' }).click()
  const popup = p.locator('.report-popup')
  await popup.waitFor()
  assert.equal(await popup.getByLabel('报告范围').inputValue(), '1')
  await check(p, 'stage-report')
  await popup.locator('[data-format=md]').click()
  for (const enabled of [true, false]) {
    await popup.getByLabel(/附上问题追踪/).setChecked(enabled)
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      popup.locator('.report-download').click(),
    ])
    assert.equal(await download.failure(), null)
    const md = await readFile(await download.path(), 'utf8')
    assert.equal(md.includes(edited), enabled)
  }
  await popup.locator('.close').click()
}
const manual = (p) => p.locator('.issue-row[data-kind=manual]')
const question = (p) => p.locator('.issue-row[data-kind=question]')
const mobileTab = (p, t) => p.locator('.assistant-mobile').getByText(t).click()
async function desktop(p) {
  await question(p)
    .getByText(/灰色斜纹/)
    .waitFor()
  const range = p.getByLabel('摘要范围')
  await range.selectOption('milestones')
  await p.getByText('还没有里程碑').waitFor()
  await question(p).waitFor()
  await range.selectOption('1')
  await p
    .locator('.assistant-plate')
    .getByText(/24 小时/)
    .waitFor()
  await p.locator('.assistant-point').first().click()
  await p.locator('.panel-bar .close').click()
  await p.locator('.issue-add').click()
  const dialog = p.locator('.issue-dialog')
  const save = dialog.getByText('保存问题')
  assert.ok(await save.isDisabled())
  await dialog.getByLabel('问题内容').fill(note)
  await dialog.getByLabel('关联任务').selectOption({ index: 1 })
  await check(p, 'issues')
  await save.click()
  await manual(p).getByText(note).waitFor()
  await manual(p).getByLabel('编辑问题').click()
  await dialog.getByLabel('问题内容').fill(edited)
  await save.click()
  await manual(p).getByText(edited).waitFor()
  await check(p, 'assistant')
  await report(p)
  await p.getByLabel('问题类型').selectOption('manual')
  assert.equal(await question(p).count(), 0)
  await p.getByLabel('问题类型').selectOption('')
  await manual(p).getByText('标为解决').click()
  await manual(p).waitFor({ state: 'detached' })
  await p.locator('.issue-filters').getByText('已解决').click()
  await manual(p).getByText('重新打开').click()
  await manual(p).waitFor({ state: 'detached' })
  await p.locator('.issue-filters').getByText('待处理').click()
  await manual(p).getByText(edited).waitFor()
  await question(p).getByText('标为解决').click()
  await question(p).waitFor({ state: 'detached' })
  await p.locator('.issue-filters').getByText('已解决').click()
  await question(p).getByText('重新打开').click()
  await question(p).waitFor({ state: 'detached' })
  await p.locator('.issue-filters').getByText('待处理').click()
  await question(p).waitFor()
}
async function mobile(p) {
  await check(p, 'mobile-assistant')
  await p.locator('.theme-btn').click()
  await mobileTab(p, '问题追踪')
  await manual(p).getByText(edited).waitFor()
  assert.equal(await p.locator('.issue-add,.issue-actions .text-link,.issue-meta button').count(), 0)
  await check(p, 'mobile-issues')
  await question(p).locator('.issue-source').click()
  await p.locator('.panel-bar .close').click()
  for (const width of [320, 360, 430, 768]) {
    await p.setViewportSize({ width, height: 760 })
    await check(p)
    await mobileTab(p, '阶段摘要')
    await check(p)
    await mobileTab(p, '问题追踪')
  }
}
try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const p = await open(base)
  await desktop(p)
  console.log('✓ local project summaries, source links, issue edits, resolution tracking and reports')
  const remote = await p.request.get(base + 'api/remote/info').then((r) => r.json())
  const peer = await p.request
    .post(base + 'api/remote/approve', {
      headers: { 'X-Orbit': '1' },
      data: { device: remote.devices[0].id, mode: 'device', account: remote.account },
    })
    .then((r) => r.json())
  const phone = await open(peer.url, true)
  await mobile(phone)
  await p.bringToFront()
  await manual(p).getByLabel('编辑问题').click()
  await p.locator('.issue-remove').click()
  await p.getByText('确认删除').click()
  await manual(p).waitFor({ state: 'detached' })
  await phone.bringToFront()
  await manual(phone).waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log(
    '✓ mobile assistant, night mode, project-wide open issues, read-only controls and live deletion',
  )
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
}
