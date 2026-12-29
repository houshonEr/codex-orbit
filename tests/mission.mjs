// Run after npm run build. All views use the same disposable, account-scoped sample history.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const app = spawn(python, ['-u', '-m', 'tests.showcase'], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
const day = '绘制天鹅座日间星图'
const night = '为天鹅座星图增加夜间模式'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
let browser

async function checkWidth(page, state) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const containers = document.querySelectorAll(
      '.workspace,.mission-feed,.mission-rail,.activity-paper,.start-chart,.pulse-paper,.popup-body,' +
        '.task,.detail-scroll,.task-brief,.task-plan,.evolution,.evo-sheet,.evo-columns,.evo-note,.gallery-inside',
    )
    return [document.documentElement, ...containers]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth])
  })
  assert.deepEqual(overflow, [], state + ' overflow ' + JSON.stringify(overflow))
}

async function dashboard(page) {
  const activity = page.locator('.activity-panel')
  const chart = activity.locator('.start-bin')
  await activity.waitFor({ timeout: 15000 })
  assert.equal(await chart.count(), 7)
  assert.equal(await page.locator('.pulse-paper > button').count(), 3)
  const plans = page.locator('.live-section .plan-track')
  assert.equal(await plans.count(), 2)
  assert.equal(await plans.first().locator('.filled').count(), 2)
  assert.equal(await plans.first().locator('i').count(), 4)
  await checkWidth(page, 'home')

  const question = page.locator('.live-section .task').filter({ hasText: '导出各站点的潮位周报' })
  assert.match(await question.innerText(), /等你回复/)
  await question.locator('.stretch').click()
  await page.locator('.live-update').getByText('等待回复').waitFor()
  assert.match(await page.locator('.live-update').innerText(), /用灰色斜纹标出/)
  assert.equal(await page.locator('.reply').count(), 0)
  await checkWidth(page, 'unanswered question')
  await page.locator('.panel-bar .close').click()

  await page
    .locator('.live-section .task')
    .filter({ hasText: '优化手机上的星图' })
    .locator('.plan-track')
    .click()
  const plan = page.locator('.task-plan')
  await plan.waitFor()
  assert.equal(await plan.locator('.plan-done').count(), 2)
  assert.match(await plan.locator('.plan-active').innerText(), /检查 360 至 430/)
  await checkWidth(page, 'plan')
  await page.locator('.panel-bar .close').click()

  await button(activity, '30 天').click()
  assert.equal(await chart.count(), 6)
  assert.equal(await activity.locator('.activity-totals b').innerText(), '15')
  assert.match(await activity.locator('.activity-totals').innerText(), /13 已完成/)
  assert.ok(await chart.first().isDisabled())
  await button(activity, '7 天').click()
  assert.equal(await chart.count(), 7)
  await button(activity, '30 天').click()
  // The five-day bucket includes the night plate even if the test runs just after midnight.
  await chart.last().click()
  const list = page.locator('.bin-popup')
  await list.getByText(night, { exact: true }).waitFor()
  await checkWidth(page, 'activity')
  await list.getByText(night, { exact: true }).click()
  const brief = page.locator('.task-brief')
  await brief.waitFor()
  assert.match(await brief.innerText(), /琥珀色线条/)
  assert.match(await brief.innerText(), /6 项导出测试全部通过/)
  assert.match(await brief.innerText(), /在手机上核对星名和刻度的间距/)
  assert.equal(await list.count(), 0)
  await checkWidth(page, 'summary')
  await page.locator('.panel-bar .close').click()
}

async function project(page) {
  await page.locator('.pulse-paper button').filter({ hasText: '星图工作室' }).click()
  const timeline = page.locator('.evolution')
  await timeline.waitFor()
  assert.equal(await timeline.locator('.evo-entry').count(), 6)
  assert.equal(await timeline.locator('.evo-plan').count(), 1)
  await checkWidth(page, 'timeline')
  for (const [name, selector] of [
    ['列表视图', '.task.row'],
    ['卡片视图', '.task.tile'],
    ['时间轴', '.evo-entry'],
  ]) {
    await button(page, name).click()
    await page.locator(selector).first().waitFor()
    assert.equal(await page.locator(selector).count(), 6)
    await checkWidth(page, name)
  }

  await button(timeline, '跨轮对比').click()
  const dialog = page.locator('.evo-dialog')
  const compare = button(dialog, '滑动对照')
  await compare.waitFor()
  assert.equal(await dialog.locator('.evo-columns h3').first().innerText(), day)
  assert.equal(await dialog.locator('.evo-columns h3').last().innerText(), night)
  assert.deepEqual(await dialog.locator('.evo-files .both code').allInnerTexts(), [
    'src/SkyPlate.tsx',
    'src/SkyPlate.tsx',
  ])
  await checkWidth(page, 'comparison')
  await compare.click()
  const slider = page.getByLabel('调节图片分隔位置')
  await slider.waitFor()
  await page.waitForFunction(() => {
    const pictures = [...document.querySelectorAll('.split img')]
    return pictures.length === 2 && pictures.every((pic) => pic.complete && pic.naturalWidth > 0)
  })
  const sources = () => page.locator('.split img').evaluateAll((imgs) => imgs.map((im) => im.src))
  const pair = await sources()
  assert.notEqual(pair[0], pair[1])
  await slider.press('End')
  assert.equal(await slider.inputValue(), '100')
  await button(page, '交换左右图片').click()
  assert.deepEqual(await sources(), pair.reverse())
  await checkWidth(page, 'image slider')
  await button(page, '关闭图片').click()

  // Input images must be chosen explicitly. Reusing the same file cannot create a visual diff.
  const pick = dialog.getByLabel('选择任务 A', { exact: true })
  assert.equal(await pick.locator('option').count(), 6)
  assert.equal(await pick.locator('option:disabled').count(), 1)
  const latest = pick.locator('option').filter({ hasText: '优化手机上的星图' })
  await pick.selectOption(await latest.getAttribute('value'))
  await dialog.getByText('仅有输入图').waitFor()
  assert.equal(await compare.count(), 0)
  await dialog.getByLabel('选择图片 A', { exact: true }).selectOption({ index: 1 })
  await dialog.getByText(/两轮引用同一文件/).waitFor()
  assert.equal(await compare.count(), 0)

  // A turn with no media should not keep the old preview.
  const first = pick.locator('option').filter({ hasText: '整理夏季星空观测目录' })
  await pick.selectOption(await first.getAttribute('value'))
  await dialog.getByText('未记录图片').waitFor()
  assert.equal(await compare.count(), 0)
  await button(dialog, '关闭跨轮对比').click()
  await dialog.waitFor({ state: 'detached' })
}

try {
  const base = (await lines.next()).value
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  browser = await launchBrowser()
  for (const [width, height] of [
    [1440, 940],
    [375, 812],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: width < 600,
      hasTouch: width < 600,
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
    page.setDefaultTimeout(9000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(base)
    await dashboard(page)
    await project(page)
    await context.close()
    console.log('✓', width, 'px activity, plan, summary, project views and image comparison')
  }
  assert.deepEqual(errors, [])
} finally {
  app.stdin.end('stop\n')
  await browser?.close()
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
