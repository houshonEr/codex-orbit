// Browser-to-server tests use fake account identities and loopback only.
// In particular, the popup is intercepted before any connection to an external site.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { launchBrowser } from './engine.mjs'
import sharp from 'sharp'
import jsQR from 'jsqr'

const win = process.platform === 'win32'
const venv = win ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const app = spawn(python, ['-u', '-m', 'tests.linked_fixture'], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const base = (await lines.next()).value
assert.ok(base?.startsWith('http://127.0.0.1:'))
const change = async (v) => {
  app.stdin.write(v + '\n')
  assert.equal((await lines.next()).value, 'ok')
}
const errors = []
const buttons = (p, name) => p.getByRole('button', { name, exact: true })
const click = (p, s) => p.locator(s).first().click()
const text = (p, t) => p.getByText(t, { exact: true }).first().waitFor()
const waitCount = (p, selector, n, timeout = 10500) =>
  p.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [selector, n], { timeout })
const snap = async (p, name) => {
  await p.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.topbar,.popup-body,.scope-list,.gate-form,.account-summary,.device-item,.outside,.outside-entry,.gate-panel,.task,.detail-scroll',
      ),
    ]
      .filter((e) => e.scrollWidth - e.clientWidth > 2)
      .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
  )
  assert.deepEqual(overflow, [], name + ' has overflow ' + JSON.stringify(overflow))
  if (process.env.ORBIT_SCREENSHOTS)
    await p.screenshot({ path: process.env.ORBIT_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' })
  const doc = { 'linked-account': 'account', 'device-policy': 'approval' }[name]
  if (doc && process.env.ORBIT_SCREENSHOTS) {
    const capture = await p.locator('dialog').screenshot({ animations: 'disabled' })
    await sharp(capture)
      .webp({ quality: 93 })
      .toFile(process.env.ORBIT_SCREENSHOTS + '/' + doc + '.webp')
  }
}
let browser
const boot = async (url = base, width = 1380, height = 900) => {
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: width < 600,
    hasTouch: width < 600,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  await ctx.route('**/*', (route) => {
    const href = route.request().url()
    if (href.startsWith(new URL(url).origin + '/')) return route.continue()
    if (href === 'https://auth.openai.com/authorize?state=example')
      return route.fulfill({ contentType: 'text/html', body: '<title>example</title>' })
    errors.push('unexpected remote request')
    return route.abort()
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(11000)
  p.on('pageerror', (err) => errors.push(err.message))
  await p.goto(url)
  return p
}
const close = (p) => p.context().close()
const fastSync = async (p) => {
  await buttons(p, '立即同步').first().click()
}
const setSize = (p, width, height) => p.setViewportSize({ width, height })
const readQR = async (locator) => {
  const qr = await locator.getAttribute('src')
  const { data, info } = await sharp(Buffer.from(qr.split(',')[1], 'base64'))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data
}

try {
  browser = await launchBrowser()
  const p = await boot()
  await waitCount(p, '.task', 2)
  await change('empty')
  await fastSync(p)
  await text(p, '账号已关联，等待本机任务')
  assert.ok(await p.getByRole('link', { name: '安装 Windows 桌面应用' }).isVisible())
  await snap(p, 'empty-linked')
  for (const [phase, title] of [
    ['missing', '未找到 Codex'],
    ['invalidRuntime', '登录组件校验失败'],
  ]) {
    await change(phase)
    await p.reload()
    await text(p, title)
    assert.equal(await p.locator('.gate-actions').count(), 0)
    assert.equal(
      await p.locator('.gate-form a').getAttribute('href'),
      'https://github.com/houshonEr/codex-orbit/releases/latest',
    )
    await setSize(p, 320, 650)
    await snap(p, phase)
    await setSize(p, 1380, 900)
  }
  await change('alice')
  await buttons(p, '重新检测').click()
  await waitCount(p, '.task', 2)
  console.log('✓ new account with no history, missing and mismatched components, recovery')
  await click(p, '.live-section .save')
  await waitCount(p, '.task .save.marked', 1)
  if (process.env.ORBIT_SCREENSHOTS) await p.locator('.toast').waitFor({ state: 'hidden' })
  await snap(p, 'linked-home')
  await buttons(p, '账号与同步范围').click()
  await text(p, 'a•••@example.test')
  await snap(p, 'linked-account')
  await click(p, '.scope-list button:last-child')
  await waitCount(p, '.task', 5)
  await waitCount(p, '.save.marked', 0)
  await p.locator('.search-input input').fill('雪松坐标')
  await waitCount(p, '.task', 1)
  await click(p, '.task .stretch')
  await waitCount(p, '.reply', 1)
  assert.equal(
    await p
      .locator('.image-strip img')
      .first()
      .getAttribute('src')
      .then((src) => src.startsWith('/api/computer/image/')),
    true,
  )
  await click(p, '.panel-bar .close')
  await waitCount(p, 'dialog', 0)
  await p.reload()
  await waitCount(p, '.task', 2)
  await waitCount(p, '.task .save.marked', 1)
  await change('bob')
  await fastSync(p)
  await waitCount(p, '.task', 3)
  assert.equal(await p.locator('.save.marked').count(), 0)
  assert.equal((await p.locator('body').textContent()).includes('星图工作室'), false)
  await change('alice')
  await fastSync(p)
  await waitCount(p, '.task', 2)
  await waitCount(p, '.task .save.marked', 1)
  console.log('✓ linked desktop, explicit local library, images, search, isolated workspaces and bookmarks')

  await buttons(p, '账号与同步范围').click()
  await buttons(p, '切换账号').click()
  await text(p, '切换 Codex 账号')
  await buttons(p, '取消切换').click()
  await waitCount(p, '.task', 2)
  await buttons(p, '账号与同步范围').click()
  await buttons(p, '解除关联').click()
  await buttons(p, '确认解除').click()
  await text(p, '关联 Codex 账号')
  await buttons(p, '关联本机 Codex').click()
  await waitCount(p, '.task', 2)
  await change('logout')
  await fastSync(p)
  await text(p, '关联 Codex 账号')
  await snap(p, 'desktop-signin')
  for (const [width, height] of [
    [320, 685],
    [390, 844],
    [770, 890],
    [800, 760],
    [1090, 740],
  ]) {
    await setSize(p, width, height)
    await snap(p, 'desktop-signin-' + width)
  }
  await setSize(p, 1380, 900)
  await buttons(p, '使用设备码登录').click()
  await text(p, 'ABCD-2026')
  assert.equal(await p.locator('.gate-form a').getAttribute('href'), 'https://auth.openai.com/codex/device')
  await buttons(p, '取消登录').click()
  await text(p, '已取消登录。')
  const popup = p.waitForEvent('popup')
  await buttons(p, '使用 ChatGPT 登录').click()
  const fake = await popup
  await fake.waitForURL('https://auth.openai.com/authorize?state=example')
  await text(p, '等待官方登录')
  await fake.close()
  await change('success')
  await waitCount(p, '.task', 2)
  assert.equal((await p.evaluate(() => JSON.stringify(localStorage))).includes('example.test'), false)
  console.log('✓ detach, reattach, switch confirmation, device code, cancellation and mock OAuth callback')
  await buttons(p, '手机访问').click()
  await waitCount(p, '.device-item', 2)
  assert.equal(await p.locator('.device-item').getByText('演示 other-user').count(), 0)
  await snap(p, 'device-list')
  await click(p, '.device-item .secondary')
  await snap(p, 'device-policy')
  await buttons(p, '确认授权').click()
  const show = buttons(p, '显示地址和二维码')
  await show.waitFor()
  await waitCount(p, '.outside-entry img', 0)
  await show.click()
  await waitCount(p, '.outside-entry img', 1)
  await snap(p, 'private-access')
  await click(p, '.power-control summary')
  await p.locator('.power-control select').selectOption('8')
  await buttons(p, '开启保持唤醒').click()
  await text(p, '结束保持唤醒')
  assert.ok((await (await p.request.get(base + 'api/info')).json()).awake.until > Date.now() + 7 * 3600000)
  await buttons(p, '结束保持唤醒').click()
  await text(p, '开启保持唤醒')
  await click(p, '.power-control summary')
  const url = await readQR(p.locator('.outside-entry img'))
  assert.ok(url?.match(/^http:\/\/127\.0\.0\.1:\d+\/$/))
  assert.notEqual(url, base)
  for (const [width, height] of [
    [320, 685],
    [390, 844],
    [690, 690],
    [1010, 690],
  ]) {
    await setSize(p, width, height)
    await snap(p, 'private-access-' + width)
  }
  await setSize(p, 1380, 900)
  await click(p, '.phone-popup .close')
  await click(p, '.live-section .task .stretch')
  await buttons(p, '在手机上查看这轮任务').click()
  const link = await readQR(p.locator('.task-link-popup img'))
  assert.equal(link, url + new URL(p.url()).hash)
  assert.match(link, /#task=[a-f0-9]{24}$/)
  await snap(p, 'private-task-link')
  await setSize(p, 320, 685)
  await snap(p, 'private-task-link-320')
  await setSize(p, 1380, 900)
  await buttons(p, '关闭任务二维码').click()
  await buttons(p, '关闭任务详情').click()
  await buttons(p, '手机访问').click()
  await show.waitFor()
  await waitCount(p, '.outside-entry img', 0)
  const phone = await boot(link, 390, 844)
  await text(phone, '已识别这台设备')
  await snap(phone, 'private-guest')
  assert.equal((await phone.request.get(url + 'api/board')).status(), 401)
  await buttons(phone, '进入任务看板').click()
  await waitCount(phone, '.task', 2)
  await waitCount(phone, '.detail .live-update', 1)
  assert.equal(phone.url(), link)
  assert.equal(await phone.locator('.task-link-btn').count(), 0)
  await buttons(phone, '关闭任务详情').click()
  await waitCount(phone, '.detail', 0)
  assert.equal(phone.url(), url)
  console.log('✓ private task QR opens the chosen turn only after mobile sign-in')
  assert.equal((await phone.request.get(url + 'api/computer/board')).status(), 404)
  assert.equal((await phone.request.get(url + 'api/remote/info')).status(), 404)
  assert.equal(await phone.locator('.account-btn').count(), 0)
  assert.ok(!(await phone.locator('body').textContent()).includes('example.test'))
  await snap(phone, 'private-mobile')
  assert.equal(await phone.locator('.news-btn b').count(), 0)
  await change('update')
  await waitCount(phone, '.news-btn b', 1)
  await phone.reload()
  await waitCount(phone, '.news-btn b', 1)
  await buttons(phone, '最近更新').click()
  await waitCount(phone, '.update-item.unread', 1)
  await snap(phone, 'private-news')
  await click(phone, '.update-item.unread')
  await waitCount(phone, '.detail', 1)
  await waitCount(phone, '.news-btn b', 0)
  await phone.getByText('新进展已到达', { exact: false }).last().waitFor()
  await snap(phone, 'private-update')
  await change('finish')
  await phone.locator('.detail .reply').getByText('验证完成', { exact: false }).waitFor()
  await snap(phone, 'private-result')
  await waitCount(p, '.news-btn b', 1)
  await click(p, '.phone-popup .close')
  await buttons(p, '最近更新').click()
  await p.locator('.update-item.unread').getByText('已返回结果').waitFor()
  await snap(p, 'linked-news')
  await buttons(p, '全部标为已读').click()
  await waitCount(p, '.news-btn b', 0)
  await click(p, '.updates-popup .close')
  assert.ok(!(await phone.evaluate(() => JSON.stringify(localStorage))).includes('新进展已到达'))
  await buttons(p, '手机访问').click()
  await waitCount(p, '.outside-entry', 1)
  console.log('✓ new visible updates persist across reload, open the right result and never store its text')
  await click(phone, '.panel-bar .close')
  await waitCount(phone, 'dialog', 0)
  await phone.context().setOffline(true)
  await waitCount(phone, '.task', 0)
  await phone.context().setOffline(false)
  await waitCount(phone, '.task', 2)
  await click(phone, '.device-btn')
  await click(phone, '.stop-service')
  await buttons(phone, '确认退出').click()
  await text(phone, '已退出当前设备')
  assert.equal((await phone.request.get(url + 'api/board')).status(), 401)
  await buttons(phone, '重新进入').click()
  await buttons(phone, '进入任务看板').click()
  await waitCount(phone, '.task', 2)
  console.log(
    '✓ private QR, approved mobile, live progress and result, offline recovery, logout and re-entry',
  )
  await click(p, '.device-controls .icon-btn')
  await click(p, '.device-policy .scope-list button:last-child')
  await buttons(p, '保存验证方式').click()
  await waitCount(p, '.outside-entry', 1)
  await text(phone, '验证后查看任务')
  await buttons(phone, '使用 ChatGPT 验证').click()
  await text(phone, 'DEMO-0000')
  await snap(phone, 'private-challenge')
  const info = await (await phone.request.get(url + 'api/info')).json()
  assert.equal(info.resumeVerification, true)
  assert.ok(!JSON.stringify(info).includes('DEMO-0000'))
  assert.ok(!(await phone.evaluate(() => JSON.stringify(localStorage))).includes('DEMO-0000'))
  await phone.reload()
  await text(phone, 'DEMO-0000')
  await change('mismatch')
  await phone.getByText('账号或工作区与电脑不一致', { exact: false }).waitFor()
  assert.equal((await phone.request.get(url + 'api/board')).status(), 401)
  // The same-device sign-in cooldown is enforced by the real session manager.
  await phone.waitForFunction(async () => {
    const result = await fetch('api/info', { cache: 'no-store' })
    return (await result.json()).role === 'guest'
  })
  await new Promise((done) => setTimeout(done, 8100))
  await buttons(phone, '使用 ChatGPT 验证').click()
  await text(phone, 'DEMO-0000')
  await change('verified')
  await phone.reload()
  await waitCount(phone, '.task', 2)
  await click(phone, '.task .stretch')
  await waitCount(phone, '.detail', 1)
  assert.equal(await phone.title(), '星轨 · Codex 任务看板')
  console.log('✓ phone login resumes after tab reclamation, private titles stay out of mobile history')
  await change('untrusted')
  await text(phone, '此设备的访问权限已失效')
  await waitCount(phone, 'dialog', 0)
  assert.equal((await phone.request.get(url + 'api/board')).status(), 403)
  await change('trusted')
  await buttons(phone, '重新连接').click()
  await waitCount(phone, '.task', 2)
  await click(p, '.device-controls .revoke')
  await buttons(p, '确认撤销').click()
  await waitCount(p, '.outside-entry', 0)
  await waitCount(phone, '.task', 0)
  await snap(phone, 'private-disconnected')
  console.log('✓ policy change, mandatory account proof, mismatch rejection, revalidation and withdrawal')
  assert.deepEqual(errors, [])
  await close(phone)
  await close(p)
  console.log('All account and private mobile checks passed')
} finally {
  app.stdin.end('stop\n')
  await browser?.close()
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
