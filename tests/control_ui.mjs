// Real loopback HTTP, synthetic projects, no live Codex account or execution.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button } from './studio110.mjs'

const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
async function inspect(page, name = '', node = page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(160)
  const over = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.ct-page,.ct-hero,.ct-panel,.ct-grid,.ct-stack,.ct-pending,.ct-sheet,.ct-command,.ct-preview,.ct-output,.ct-toolbar,.ct-select,.ct-actions,.ct-tabs,.ct-sheet .popup-body,.ct-sheet footer,.ct-queue li',
      ),
    ]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 3)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(over, [], name + ' ' + JSON.stringify(over))
  if (name && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v120', { recursive: true })
    const bytes = await node.screenshot({ animations: 'disabled' })
    await sharp(bytes)
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 93 })
      .toFile('.local/v120/' + name + '120.webp')
  }
}
const open = async (page, pid, mobile = false) => {
  if (mobile) {
    await page.locator('button.stretch').filter({ hasText: '优化手机上的星图阅读体验' }).first().click()
    await button(page, '电脑任务 · 查看控制方式').click()
  } else await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
  const project = page.getByLabel('切换控制项目')
  if ((await project.inputValue()) !== pid) await project.selectOption(pid)
  await page.locator('.ct-grid,.ct-locked').first().waitFor()
}
async function start(page, text, opts = {}) {
  await button(page, '新建任务').click()
  const compose = dialog(page, '新建远程任务')
  if (opts.shot) await page.setViewportSize({ width: 1440, height: 1280 })
  await compose.getByLabel('任务要求').fill(text)
  if (opts.mode) {
    await button(compose, opts.mode).click()
    const select = compose.getByLabel('原始对话')
    const token = await select
      .locator('option')
      .filter({ hasText: '环月海报的青绿色夜景' })
      .first()
      .getAttribute('value')
    await select.selectOption(token)
  }
  if (opts.image) {
    await button(compose, '引用成果').click()
    await compose.getByLabel('引用快照').selectOption({ index: 1 })
    await button(compose, '框选区域').click()
    const canvas = compose.locator('.ct-paper')
    await canvas.locator('img').evaluate((img) => img.decode())
    await canvas.scrollIntoViewIfNeeded()
    const b = await canvas.boundingBox()
    await page.mouse.move(b.x + b.width * 0.42, b.y + b.height * 0.11)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.67, b.y + b.height * 0.66, { steps: 5 })
    await page.mouse.up()
    const rect = canvas.locator('span')
    await rect.waitFor()
    const measured = await rect.boundingBox()
    assert.ok(Math.abs(measured.height / b.height - 0.55) < 0.02)
    await button(compose, '允许写入项目').click()
  }
  if (opts.upload) {
    const buffer = await sharp({ create: { width: 210, height: 170, channels: 3, background: '#336655' } })
      .png()
      .toBuffer()
    await compose.locator('[type=file]').setInputFiles({ name: 'demo.png', mimeType: 'image/png', buffer })
    await compose.locator('.ct-paper img').waitFor()
  }
  if (opts.shot) {
    await compose.locator('.popup-body').evaluate((el) => (el.scrollTop = 0))
    await inspect(page, 'compose', compose)
    await page.setViewportSize({ width: 1440, height: 992 })
  }
  await button(compose, opts.queue ? '加入队列' : '预览执行').click()
  const preview = dialog(page, '确认远程任务')
  await preview.waitFor()
  if (opts.image) assert.match(await preview.locator('.ct-preview').textContent(), /框选区域/)
  if (opts.upload) await preview.getByText('上传参考图', { exact: true }).waitFor()
  await inspect(page)
  await button(preview, opts.queue ? '确认加入队列' : '确认执行').click()
  await preview.waitFor({ state: 'detached' })
}
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const pid = (await call('board')).projects.find((p) => p.name === '星图工作室').id
  const read = () => call('control/status', { project: pid })
  await open(mobile, pid, true)
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await button(mobile, '新建任务').count(), 0)
  await open(pc, pid)
  await button(pc, '手机授权').click()
  const access = dialog(pc, '手机控制授权')
  await access.getByLabel('中断与排队').check()
  await access.getByLabel('操作审批').check()
  await inspect(pc, 'grant', access)
  await button(access, '核对权限').click()
  await button(access, '确认授权').click()
  await access.waitFor({ state: 'detached' })
  await button(dialog(mobile, '原客户端任务'), '返回').click()
  await button(mobile, '新建任务').waitFor()
  await start(pc, '按框选位置调整月亮的构图，保留山脊的层次感。', {
    mode: '继续对话',
    image: true,
    shot: true,
  })
  await button(mobile, '核对并批准').waitFor()
  await start(pc, '核对标题与副标题的字体间距。', { queue: true })
  await start(pc, '检查移动端海报的边距。', { queue: true })
  await inspect(pc, 'control')
  await mobile.locator('[data-queued]').nth(1).waitFor()
  await inspect(mobile, 'mobile-control')
  await button(mobile, '核对并批准').click()
  const approval = dialog(mobile, '核对操作')
  await inspect(mobile, 'approve')
  for (const width of [320, 375, 430, 600, 768]) {
    await mobile.setViewportSize({ width, height: 830 })
    await inspect(mobile)
  }
  await mobile.setViewportSize({ width: 390, height: 844 })
  await button(approval, '仅允许这一次').click()
  await button(mobile, '竖版海报').waitFor()
  await button(mobile, '暂停队列').click()
  await button(mobile, '确认暂停').click()
  const queued = mobile.locator('[data-queued]')
  await button(queued.first(), '下移任务').click()
  await queued.first().filter({ hasText: '移动端海报' }).waitFor()
  await button(mobile, '竖版海报').click()
  await button(mobile, '预览答复').click()
  await button(mobile, '确认答复').click()
  await mobile.locator('.ct-result').first().waitFor()
  await mobile.locator('.theme-btn').click()
  await mobile.locator('.ct-queue').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await inspect(mobile, 'queue')
  const handle = queued.first().locator('.ct-grip')
  const source = await handle.boundingBox()
  const target = await queued.last().locator('.ct-grip').boundingBox()
  await mobile.mouse.move(source.x + 8, source.y + 8)
  await mobile.mouse.down()
  await mobile.mouse.move(target.x + 8, target.y + 8, { steps: 5 })
  await mobile.mouse.up()
  await queued.first().filter({ hasText: '标题与副标题' }).waitFor()
  await button(queued.last(), '取消排队').click()
  await button(mobile, '确认取消排队').click()
  await queued.nth(1).waitFor({ state: 'detached' })
  await button(mobile, '恢复队列').click()
  await button(mobile, '确认恢复').click()
  await button(mobile, '拒绝').click()
  await button(mobile, '确认拒绝').click()
  // The cancelled entry is already in the list. Wait for the second completed result.
  await mobile.locator('.ct-result[data-state="done"]').nth(1).waitFor()
  const status = await read()
  assert.equal(status.jobs[0].text, '已跳过本次检查。')
  assert.match(status.jobs.find((j) => j.mode === 'resume').text, /竖版海报/)
  assert.equal(status.jobs.filter((j) => j.state === 'cancelled').length, 1)
  console.log(
    '✓ device lease, original thread, snapshot markup, approval, answer, pause, reorder, cancel, resume and decline',
  )
  await start(mobile, '持续核对参考图', { mode: '创建分支', upload: true })
  await button(mobile, '追加指令').click()
  await mobile.getByLabel('追加内容').fill('只调整边距')
  await button(mobile, '预览指令').click()
  await button(mobile, '确认追加').click()
  await mobile.locator('.ct-progress').filter({ hasText: '只调整边距' }).waitFor()
  for (const width of [320, 360, 390, 420, 758, 960, 1220, 1680]) {
    await mobile.setViewportSize({ width, height: 860 })
    await inspect(mobile)
  }
  await mobile.setViewportSize({ width: 390, height: 844 })
  await button(mobile, '中断本轮').click()
  await button(mobile, '确认中断').click()
  await button(mobile, '继续工作').click()
  const continuation = dialog(mobile, '新建远程任务')
  assert.equal(await button(continuation, '继续对话').getAttribute('aria-pressed'), 'true')
  await continuation.getByLabel('任务要求').fill('立即结束当前检查')
  await button(continuation, '预览执行').click()
  await button(mobile, '确认执行').click()
  await mobile.locator('.ct-result').first().filter({ hasText: '立即结束当前检查' }).waitFor()
  await start(mobile, '检查小屏下的排版', { image: true })
  await button(mobile, '核对并批准').click()
  await button(pc, '拒绝').click()
  await button(pc, '确认拒绝').click()
  await approval.getByText('请求已处理或任务状态已变化。', { exact: false }).waitFor()
  assert.equal(await button(approval, '仅允许这一次').count(), 0)
  await button(approval, '返回').click()
  let calls = 0
  await mobile.route('**/api/control/send', async (r) => {
    calls++
    const response = await r.fetch()
    assert.equal(response.status(), 200)
    await r.abort()
  })
  await start(mobile, '立即结束并核对唯一回执')
  await mobile.locator('.ct-receipt').filter({ hasText: '已核实电脑收到了任务' }).waitFor()
  assert.equal(calls, 1)
  assert.equal((await read()).jobs.filter((j) => j.title.includes('唯一回执')).length, 1)
  assert.equal(await mobile.locator('dialog[open]').count(), 0)
  await mobile.unroute('**/api/control/send')
  const other = (await call('board')).projects.find((p) => p.name === '潮汐观测站').id
  await mobile.getByLabel('切换控制项目').selectOption(other)
  await button(mobile, '前往已授权项目').click()
  await button(mobile, '新建任务').waitFor()
  assert.equal(await mobile.getByLabel('切换控制项目').inputValue(), pid)
  await pc.locator('.ct-pass').getByText('管理授权', { exact: true }).click()
  await button(pc, '关闭手机控制').click()
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await mobile.locator('.ct-result').count(), 0)
  assert.equal((await read()).enabled, false)
  assert.equal((await call('remote/info')).approved, 1)
  console.log(
    '✓ mobile fork, uploaded image, steer, interrupt, continue, lost receipt, stale approval, revocation, dark mode and 320–1680 px layouts',
  )
}, 'control')
