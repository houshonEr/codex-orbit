// Disposable loopback fixture. Only the injected info fields determine the
// connection label. No endpoint can change a real account or project.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const initial = await page.request.get(new URL('/api/info', page.url()).href).then((r) => r.json())
  assert.equal(initial.transport, 'tailnet')
  assert.equal(initial.verification, 'device')
  assert.equal(initial.view, board.view)
  const folder = process.env.ORBIT_750_SHOTS
  const version = (folder && process.env.ORBIT_750_VERSION) || initial.version
  const data = {
    ...initial,
    version,
    device: 'private-device',
    label: 'private-name',
    url: 'https://private.example.invalid',
    addresses: ['192.0.2.31'],
  }
  const dialog = page.getByRole('dialog', { name: '同步设置', exact: true })
  const card = dialog.getByRole('region', { name: '当前连接' })
  const home = page.locator('.orbit-hero')
  const status = (kind) => card.getByText(kind, { exact: true })
  const text = async () => (await card.innerText()).replace(/\s+/g, ' ')
  const writes = []
  let current = data
  await page.route('**/api/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.slice(5)
    if (path === 'info') return route.fulfill({ json: current })
    if (path === 'board') return route.fulfill({ json: { ...board, view: current.view } })
    if (path === 'collab/summary') return route.fulfill({ json: { projects: [] } })
    if (path === 'control/summary')
      return route.fulfill({
        json: {
          hub: true,
          projects: [
            {
              project: board.projects[0].id,
              enabled: true,
              canExecute: true,
              waiting: 0,
              running: 0,
              queued: 0,
              rev: '1',
            },
          ],
        },
      })
    if (req.method() === 'POST' || /^(?:control|remote|maintenance|collab|relay)\//.test(path)) {
      writes.push(path)
      return path === 'logout' ? route.fulfill({ json: { ok: true } }) : route.abort()
    }
    return route.fallback()
  })
  const storage = () =>
    page.evaluate(() => [localStorage, sessionStorage].map((s) => Object.entries(s).sort()))
  async function show(overrides = {}) {
    current = { ...data, ...overrides }
    await page.reload()
    await home.waitFor()
    const before = await storage()
    await button(page, '同步设置').press('Enter')
    await card.waitFor()
    assert.equal(await card.getByRole('button').count(), 0)
    assert.equal(await card.getByRole('link').count(), 0)
    const html = await card.innerHTML()
    for (const id of [data.view, board.projects[0].id, data.device, data.label, data.url, data.addresses[0]])
      assert(!html.includes(id))
    assert.doesNotMatch(html, /private-|https?:\/\/(?!www\.w3\.org)|已获授权|已开启控制|已获得控制/)
    assert.match(await text(), /主对话.*轮任务/)
    assert.deepEqual(await storage(), before)
    assert.deepEqual(writes, [])
  }
  async function layout(width, height, name = '') {
    await page.setViewportSize({ width, height })
    await dialog.evaluate((el) => (el.scrollTop = 0))
    await inspect(page)
    assert.deepEqual(
      await dialog.evaluate((el) =>
        [el, ...el.querySelectorAll('*')]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
      ),
      [],
    )
    if (height >= 730) assert(await card.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
    if (folder && name) {
      await card.getByRole('heading', { name: '当前连接' }).click()
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(folder + '/mobile' + name + '750.webp')
    }
  }
  async function outside(requirement) {
    await status('Tailscale').waitFor()
    await status(requirement).waitFor()
    assert.match(await text(), /当前账号与工作区.*任务、回复和图片/)
    assert.match(await text(), /需项目授权.*远程控制/)
    assert.match(await text(), /仅结束本次会话.*撤销设备授权.*手机访问.*外出访问/)
    assert.doesNotMatch(await text(), /已配对|局域网|全部任务/)
  }
  await button(pc, '同步设置').click()
  const desktop = pc.getByRole('dialog', { name: '同步设置' })
  await desktop.locator('.data-info').getByText('当前 Codex 账号', { exact: true }).waitFor()
  assert.equal(await desktop.getByRole('region', { name: '当前连接' }).count(), 0)
  await button(desktop, '停止本地服务').waitFor()
  await pc.keyboard.press('Escape')
  await show()
  await outside('需设备验证')
  await status('v' + version).waitFor()
  await layout(390, 884, 'device')
  await layout(320, 568)
  await layout(704, 320)
  await button(dialog, '退出当前设备').click()
  await dialog.getByText(/退出后本次会话失效/).waitFor()
  await button(dialog, '取消').click()
  assert.deepEqual(writes, [])
  await layout(390, 884)
  await dialog.getByRole('switch', { name: '夜间模式' }).click()
  await show({ verification: 'chatgpt' })
  await outside('需 ChatGPT 验证')
  await layout(390, 884, 'chatgpt')
  await layout(320, 636)
  await layout(845, 390)
  await dialog.getByRole('switch', { name: '夜间模式' }).click()
  console.log(
    '✓ desktop intact, phone verification requirements, project permissions independent, keyboard and night mode',
  )

  const lan = { transport: 'lan', verification: undefined }
  await show(lan)
  await status('局域网配对').waitFor()
  assert.match(await text(), /仅限可信网络.*当前账号与工作区.*HTTP 未加密/)
  assert.match(await text(), /局域网仅供查看.*项目授权.*重新配对.*关闭访问.*所有局域网配对/)
  await layout(390, 946, 'lan')
  await layout(320, 600)
  await button(dialog, '退出当前设备').click()
  await dialog.getByText('退出后需要在电脑上重新配对。').waitFor()
  await button(dialog, '取消').click()
  await show({ ...lan, view: undefined })
  assert.match(await text(), /全部任务.*其他账号/)
  assert.doesNotMatch(await text(), /当前账号与工作区/)
  await layout(320, 844)
  console.log(
    '✓ trusted LAN only, account-limited and all-computer scopes, distinct re-pair and shutdown guidance',
  )

  for (const values of [
    { verification: 'private-mode' },
    { view: undefined },
    { view: 'private-device' },
    { transport: 'lan', verification: 'device' },
    { transport: 'private-protocol' },
    { app: 'private-app', version: data.url },
    { verification: undefined },
  ]) {
    await show(values)
    await status('连接状态未核实').waitFor()
    assert.match(await text(), /查看范围待确认.*重新连接.*项目授权/)
    assert.doesNotMatch(
      await dialog.innerText(),
      /需设备验证|需 ChatGPT 验证|局域网配对|当前账号与工作区|本机全部|全部任务|private-/,
    )
  }
  await layout(320, 896, 'unknown')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await show()
  await button(dialog, '退出当前设备').click()
  await button(dialog, '确认退出').click()
  await page.getByText('已退出当前设备', { exact: true }).waitFor()
  assert.deepEqual(writes, ['logout'])
  console.log(
    '✓ unsupported or incomplete info never claims scope, no identifiers or new storage, explicit logout only',
  )
})
