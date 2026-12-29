// Only the loopback fixture has both a synthetic account and a simulated text backend.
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
  ['-u', '-m', 'tests.relay_fixture'],
  {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  },
)
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
const prompt = '根据这轮进展，帮我整理星图阅读体验的验收要点。'
const project = '星图工作室'
const follow = '能否再细化成三条检查项？'
const done = '建议先检查星名与刻度的间距'
const question = '你想优先检查哪种场景？'
const button = (p, name) => p.getByRole('button', { name, exact: true })
const type = (p) => p.getByLabel('对话内容')
const preview = (p) => p.locator('.relay-dialog')
let browser

async function check(p, label = '') {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(label ? 350 : 80)
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.project-desk,.desk-tabs,.relay,.relay-layout,.relay-main,.relay-rail,.relay section,.relay-lease,.relay-input,.relay-options,.relay-dialog,.relay-review,.relay-dialog .popup-body,.relay-entry,.relay-message',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(overflow, [], JSON.stringify(overflow))
  if (label && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v070', { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile('.local/v070/' + label + '.webp')
  }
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
  p.setDefaultTimeout(14000)
  await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  await p.goto(url)
  if (phone) await button(p, '进入任务看板').click()
  await p
    .locator(phone ? '.mobile-nav' : '.main-nav')
    .getByText(phone ? '项目' : '项目一览', { exact: true })
    .click()
  await p.locator('.project-card').filter({ hasText: project }).locator('.stretch').click()
  await p.locator('[data-tab=relay]').click()
  return p
}
async function access(p) {
  await type(p).waitFor()
  assert.ok(await button(p, '开启手机对话').isDisabled())
  await p.getByLabel('对话设备').selectOption({ index: 1 })
  await button(p, '2 小时').click()
  await p.getByLabel('引用任务', { exact: true }).selectOption({ index: 1 })
  await type(p).fill(prompt)
  await check(p, 'relay')
  await type(p).press('/')
  assert.equal(await type(p).inputValue(), prompt + '/')
  await type(p).fill('')
  await button(p, '开启手机对话').click()
  await preview(p)
    .getByText(/2 小时/)
    .waitFor()
  await check(p, 'relay-enable')
  await button(p, '取消').click()
  await button(p, '开启手机对话').click()
  await button(p, '确认开启').click()
  await p
    .locator('.relay-access')
    .getByText(/还可发 10 次/)
    .waitFor()
}
async function send(p, text) {
  await type(p).fill(text)
  await button(p, '预览发送').click()
  await preview(p).getByText(text, { exact: true }).waitFor()
  await button(p, '确认发送').click()
}
async function dropOnce(p, op, received) {
  await p.route(
    '**/api/relay/' + op,
    async (route) => {
      if (received) {
        // Force only the response to go missing after the synthetic server has accepted the write.
        const response = await route.fetch()
        assert.equal(response.status(), 200)
      }
      await route.abort()
    },
    { times: 1 },
  )
}
async function interrupted(p) {
  const draft = '只在当前标签页恢复的草稿。'
  const ref = await p.getByLabel('引用任务', { exact: true }).inputValue()
  await type(p).fill(draft)
  const outage = (route) => route.abort()
  await p.route('**/api/board*', outage)
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await p.getByText('服务连接中断', { exact: true }).waitFor()
  assert.equal(await p.locator('.relay-input').count(), 0)
  await p.unroute('**/api/board*', outage)
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await p
    .locator('.relay-receipt')
    .getByText(/已恢复未发送的草稿/)
    .waitFor()
  assert.equal(await type(p).inputValue(), draft)
  assert.equal(await p.getByLabel('引用任务', { exact: true }).inputValue(), ref)
  await dropOnce(p, 'send', false)
  await send(p, draft)
  await p.getByText('暂时无法确认对话状态', { exact: true }).waitFor()
  await p
    .locator('.relay-receipt')
    .getByText(/已恢复未发送的草稿/)
    .waitFor()
  assert.equal(await type(p).inputValue(), draft)
  assert.equal(await p.getByLabel('引用任务', { exact: true }).inputValue(), ref)
  assert.equal(
    await p.evaluate((t) => JSON.stringify([localStorage, sessionStorage]).includes(t), draft),
    false,
  )
  await p
    .locator('.relay-lease')
    .getByText(/还可发 10 次/)
    .waitFor()
  assert.equal(await p.locator('.relay-entry').count(), 0)
  let writes = 0
  const count = (r) => {
    if (r.url().endsWith('/api/relay/send')) writes++
  }
  p.on('request', count)
  await dropOnce(p, 'send', true)
  await send(p, prompt)
  await p
    .locator('.relay-receipt')
    .getByText(/重连已核实.*电脑已收到提问/)
    .waitFor()
  assert.equal(writes, 1)
  p.off('request', count)
  assert.match(await p.locator('.relay-receipt small').innerText(), /回执 [0-9A-F]{8}/)
  assert.match(await p.getByRole('timer').innerText(), /剩余 [0-5]:[0-5]\d/)
  await p.getByLabel('补充回复').fill(draft)
  await dropOnce(p, 'answer', false)
  await button(p, '核对回复').click()
  await button(p, '确认回复').click()
  await p
    .locator('.relay-receipt')
    .getByText(/已恢复未发送的草稿/)
    .waitFor()
  assert.equal(await p.getByLabel('补充回复').inputValue(), draft)
  console.log(
    '✓ offline draft and reference recovery, single acknowledged send, countdown and retryable answer',
  )
}
async function mobile(p) {
  await p.bringToFront()
  await type(p).waitFor()
  assert.equal(await p.locator('.relay-access').count(), 0)
  await p.getByLabel('引用任务', { exact: true }).selectOption({ index: 1 })
  await p.getByLabel('打开引用的任务').click()
  await p.locator('.dialogue-cite').click()
  await type(p).waitFor()
  assert.notEqual(await p.getByLabel('引用任务', { exact: true }).inputValue(), '')
  await type(p).fill(prompt)
  await check(p, 'mobile-relay')
  await button(p, '预览发送').click()
  await preview(p)
    .getByText(/原请求/)
    .waitFor()
  await check(p, 'mobile-preview')
  await button(p, '返回修改').click()
  assert.equal(await type(p).inputValue(), prompt)
  await p
    .locator('.relay-lease')
    .getByText(/还可发 10 次/)
    .waitFor()
  await interrupted(p)
  await p.getByText(question, { exact: true }).waitFor()
  await p.getByLabel('补充回复').fill('')
  assert.ok(await button(p, '核对回复').isDisabled())
  await p.locator('.relay-options').getByText('手机竖屏').click()
  await p.locator('.theme-btn').click()
  await check(p, 'mobile-answer')
  await button(p, '核对回复').click()
  await preview(p).getByText('手机竖屏').waitFor()
  await dropOnce(p, 'answer', true)
  await button(p, '确认回复').click()
  await p
    .locator('.relay-receipt')
    .getByText(/重连已核实.*电脑已收到回复/)
    .waitFor()
  await p.locator('.relay-result .prose').getByText(new RegExp(done)).waitFor()
  await p
    .locator('.relay-lease')
    .getByText(/还可发 9 次/)
    .waitFor()
  await check(p, 'mobile-result')
  assert.equal(await p.locator('.relay-delete').count(), 0)
  await button(p, '继续追问').click()
  await p.locator('.relay-follow').getByText(prompt).waitFor()
  await type(p).fill(follow)
  await button(p, '预览发送').click()
  await preview(p)
    .getByText(/上次提问/)
    .waitFor()
  assert.match(await preview(p).innerText(), /用户答复/)
  await button(p, '确认发送').click()
  await p.getByText(question, { exact: true }).waitFor()
  await p
    .locator('.relay-receipt')
    .getByText(/电脑已收到提问/)
    .waitFor()
  // The same dashboard ETag may carry a newly waiting dialogue.
  await p.locator('.mobile-nav').getByText('总览', { exact: true }).click()
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await p.locator('.dialogue-pulse.waiting').getByText('对话等你回复').waitFor()
  await check(p)
  await p.locator('.dialogue-pulse.waiting').click()
  await p.getByText(question, { exact: true }).waitFor()
  await p.getByLabel('补充回复').fill('我更关心平板显示。')
  await button(p, '核对回复').click()
  await preview(p).getByText('我更关心平板显示。').waitFor()
  await button(p, '确认回复').click()
  await p.locator('.relay-result .prose').waitFor()
  await p
    .locator('.relay-lease')
    .getByText(/还可发 8 次/)
    .waitFor()
  await button(p, '新建对话').click()
  await p.setViewportSize({ width: 320, height: 720 })
  await send(p, 'A'.repeat(1900))
  await p.locator('.relay-answer').waitFor()
  await check(p)
  await button(p, '停止对话').click()
  await button(p, '确认停止').click()
  await p.locator('.relay-result').getByText('已停止').waitFor()
  await button(p, '新建对话').click()
  await send(p, '模拟失败')
  await p.locator('.relay-result').getByText('未完成').waitFor()
  await button(p, '新建对话').click()
  await send(p, '请再核对一次显示比例。')
  await p.locator('.relay-answer').waitFor()
  await p.getByLabel('补充回复').fill('撤回授权时清空')
}
async function revoke(p, phone) {
  await p.bringToFront()
  await p.locator('.relay-answer').waitFor()
  await button(p, '关闭手机对话').click()
  await button(p, '确认关闭').click()
  await p.locator('.relay-enable').waitFor()
  await phone.bringToFront()
  await phone.locator('.relay-closed').waitFor()
  assert.equal(await phone.locator('.relay-entry,.relay-active,.relay-result,.relay-input').count(), 0)
  assert.doesNotMatch(await phone.locator('.relay').innerText(), /撤回授权时清空|回执/)
  await p.bringToFront()
  await p.locator('.relay-entry').filter({ hasText: follow }).click()
  await p.locator('.relay-result').getByText('我更关心平板显示。').waitFor()
  await p.locator('.relay-delete').click()
  await button(p, '确认删除').click()
  await p.locator('.relay-entry').filter({ hasText: follow }).waitFor({ state: 'detached' })
  await send(p, '请把验收内容直接总结')
  await p.locator('.relay-result .prose').waitFor()
  await check(p)
}
async function pagination(p, base) {
  // Seed only the disposable demo transport. Its simulated failure completes synchronously.
  const info = await p.request.get(base + 'api/info').then((r) => r.json())
  const headers = { 'X-Orbit': '1', 'X-Orbit-View': info.account.stamp }
  const board = await p.request.get(base + 'api/board', { headers }).then((r) => r.json())
  const id = board.projects.find((row) => row.name === project).id
  async function request(op, payload) {
    const r = await p.request.post(base + 'api/relay/' + op, { headers, data: { project: id, ...payload } })
    assert.equal(r.status(), 200)
    return r.json()
  }
  for (let i = 0; i < 30; i++) {
    const { ticket } = await request('preview', { task: '', source: '', prompt: '第 ' + i + ' 条模拟失败' })
    await request('send', { ticket, confirm: true })
  }
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await button(p, '下一页').click()
  await p.locator('.relay-history').getByText('第 2 页').waitFor()
  await p.locator('.relay-entry').filter({ hasText: '请把验收内容直接总结' }).click()
  await p.locator('.relay-result .prose').waitFor()
  const same = p.waitForResponse(
    async (r) =>
      r.url() === base + 'api/relay/status' &&
      r.request().postDataJSON().page === 1 &&
      (await r.json()).same === true,
  )
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await same
  await button(p, '继续追问').click()
  await p.locator('.relay-follow').waitFor()
  await button(p, '上一页').click()
  await p.locator('.relay-history').getByText('第 1 页').waitFor()
  assert.equal(await p.locator('.relay-follow').count(), 0)
}
try {
  const base = (await lines.next()).value
  const mobileBase = (await lines.next()).value
  browser = await launchBrowser()
  const desktop = await open(base)
  const phone = await open(mobileBase, true)
  await phone.locator('.relay-closed').waitFor()
  await desktop.bringToFront()
  await access(desktop)
  console.log('✓ read-only mobile default, device and project confirmation, desktop conversation UI')
  await mobile(phone)
  console.log(
    '✓ source and follow-up previews, answers, stopped and failed conversations, mobile night layout',
  )
  await revoke(desktop, phone)
  await pagination(desktop, base)
  assert.deepEqual(errors, [])
  console.log('✓ cross-device history, revoke during clarification, delete one item, desktop-only request')
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
}
