// Local, synthetic account only. No updates, grants or real background tasks.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture } from './studio110.mjs'

const idle = {
  running: 0,
  waiting: 0,
  queued: 0,
  paused: 0,
  terminal: false,
  desktop: false,
  grants: 0,
  messages: 0,
  unknown: false,
}
const active = {
  ...idle,
  running: 5,
  waiting: 2,
  queued: 7,
  paused: 2,
  terminal: true,
  desktop: true,
  grants: 3,
  messages: 4,
}

await fixture(async ({ pc: p, call }) => {
  const base = {
    ...(await call('maintenance/info')),
    free: 120 * 1024 ** 3,
    warning: false,
    devices: 2,
    online: true,
  }
  delete base.upgrade
  const d = p.getByRole('dialog', { name: '维护中心' })
  const panel = d.getByRole('region', { name: '升级前检查' })
  const refresh = button(panel, '重新核对')
  let next = null,
    delayed
  const reads = []
  await p.route('**/api/maintenance/**', async (r) => {
    const path = r.request().url().split('/api/maintenance/').at(-1)
    reads.push(r.request().method() + ' ' + path)
    if (path !== 'info' || !next)
      return r.fulfill({ status: 503, json: { error: 'private simulated failure' } })
    const data = next
    if (delayed) await delayed
    return r.fulfill({ json: data })
  })
  const open = async () => {
    if (await button(p, '打开侧栏').isVisible()) {
      await button(p, '打开侧栏').click()
      await p.locator('.sync-state:visible').click()
    } else await button(p, '同步设置').click()
    await p.getByRole('button', { name: /维护中心/ }).click()
    await d.waitFor()
  }
  const state = async (name) => {
    await d.locator('.ur-panel[data-state="' + name + '"]').waitFor()
    assert.doesNotMatch(await panel.innerText(), /安全升级|放心退出|没有风险|private/)
  }
  const read = async (upgrade, name, options = {}) => {
    const count = reads.length
    next = { ...base, upgrade, ...options }
    const response = p.waitForResponse('**/api/maintenance/info')
    await refresh.click()
    await response
    await state(name)
    await panel.locator('button:enabled').waitFor()
    assert.equal(reads.length, count + 1)
  }
  const inspect = async (label = '') => {
    await p.evaluate(() => document.fonts.ready)
    const overflow = await d.evaluate((el) =>
      [document.documentElement, el, ...el.querySelectorAll('*')]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.tagName, n.className, n.scrollWidth, n.clientWidth]),
    )
    assert.deepEqual(overflow, [], label + ' ' + JSON.stringify(overflow))
    if (label && process.env.ORBIT_UPGRADE_SHOTS) {
      await sharp(await d.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_UPGRADE_SHOTS + '/upgrade' + label + '710.webp')
    }
  }
  await p.setViewportSize({ width: 1440, height: 1100 })
  await open()
  await d.getByText(/无法读取本机状态，请先保留旧服务/).waitFor()
  assert.doesNotMatch(await d.innerText(), /private/)
  next = base
  await button(d, '重试').click()
  await state('legacy')
  assert.match(await panel.innerText(), /手动核对/)
  await read(idle, 'clear')
  assert.match(await panel.innerText(), /另行确认电脑上的 Codex 任务/)
  assert.match(await panel.locator('time').innerText(), /本机采样 \d\d:\d\d:\d\d/)
  assert.equal(await panel.locator('.ur-groups').count(), 0)
  await inspect('clear')
  await d.getByText('如何安装更新').click()
  await d.getByText(/回到「升级前检查」重新核对/).waitFor()
  await d.getByText('如何安装更新').click()
  console.log('✓ unavailable and pre-upgrade servers, explicit retry, idle sample, installation guidance')

  next = { ...base, upgrade: active }
  await refresh.focus()
  await p.keyboard.press('Enter')
  await state('active')
  assert.equal(await panel.locator('button').count(), 1)
  assert.deepEqual(await panel.locator('.ur-metrics span').allInnerTexts(), [
    '执行中 5 项',
    '其中待审批或答复 2 项',
    '排队 7 项',
    '暂停队列 2 个项目',
    '共享终端',
    '桌面接管',
    '临时授权 3 项',
    '待核对 4 条',
  ])
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await inspect('active')
  for (const v of [
    { terminal: true },
    { desktop: true },
    { paused: 1 },
    { queued: 1 },
    { messages: 1 },
    { grants: 1 },
    { running: 1 },
  ]) {
    await read({ ...idle, ...v }, 'active')
    assert.equal(await panel.locator('.ur-metrics span').count(), 1)
  }
  await read({ ...idle, unknown: true, terminal: true, queued: 2 }, 'unknown')
  assert.deepEqual(await panel.locator('.ur-metrics span').allInnerTexts(), ['排队 2 项', '共享终端'])
  await inspect('unknown')
  const note = panel.locator('.ur-terminal')
  const connection = { ...idle, terminal: true, unknown: true }
  async function checkTerminal(reason, message, shot = '') {
    await read({ ...connection, terminalReview: reason }, 'unknown')
    assert.equal(await note.locator('strong').innerText(), message)
    assert.equal(await panel.locator('button').count(), 1)
    await inspect()
    if (shot && process.env.ORBIT_TERMINAL_REVIEW_SHOTS) {
      await p.mouse.move(1, 1)
      await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await sharp(await panel.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_TERMINAL_REVIEW_SHOTS + '/' + shot + '943.webp')
    }
  }
  await checkTerminal('offline', '共享终端已离线', 'checkoffline')
  assert.match(await note.innerText(), /任务可能仍在执行/)
  await checkTerminal('opening', '共享终端正在启动')
  await checkTerminal('closing', '正在关闭终端共享')
  await checkTerminal('stale', '共享终端状态未更新')
  await checkTerminal('unverified', '无法核实共享终端')
  await read({ ...connection, terminalReview: 'private-note' }, 'unknown')
  assert.equal(await note.count(), 0)
  await read({ ...idle, terminalReview: 'offline' }, 'unknown')
  assert.equal(await note.count(), 0)
  await read(idle, 'clear')
  assert.equal(await note.count(), 0)
  for (const v of [
    null,
    {},
    0,
    { ...idle, unknown: true },
    { ...idle, running: -1 },
    { ...idle, desktop: 'false' },
    { ...idle, grants: undefined },
    { ...idle, queued: 1.5 },
    { ...idle, waiting: 1 },
    { ...idle, messages: 'private' },
  ]) {
    await read(v, 'unknown')
  }
  await read(idle, 'unknown', { warning: true })
  await read(active, 'active')
  next = null
  await refresh.click()
  await state('failed')
  assert.equal(await panel.locator('.ur-groups').count(), 0)
  console.log('✓ known counters, partial and inconsistent results, failed refresh clears old activity')

  await read(active, 'active')
  let before = reads.length
  await p.evaluate(() => window.dispatchEvent(new Event('offline')))
  await state('stale')
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await state('stale')
  assert.equal(await panel.locator('.ur-groups').count(), 0)
  assert.equal(reads.length, before)
  // Losing only the local board does not dispatch the browser's offline event.
  await read(idle, 'clear')
  const failBoard = (r) => r.fulfill({ status: 503, json: { error: 'unavailable' } })
  await p.route('**/api/board*', failBoard)
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await state('unavailable')
  assert.ok(await refresh.isDisabled())
  await p.unroute('**/api/board*', failBoard)
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await state('stale')
  assert.equal(await panel.locator('.ur-groups').count(), 0)
  assert.equal(reads.length, before + 1)
  await read(active, 'active')
  before = reads.length
  let release
  delayed = new Promise((resolve) => {
    release = resolve
  })
  await refresh.click()
  await state('reading')
  assert.ok(await refresh.isDisabled())
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await state('stale')
  release()
  await panel.locator('button:enabled').waitFor()
  delayed = undefined
  await state('stale')
  assert.equal(await panel.locator('.ur-groups').count(), 0)
  assert.equal(reads.length, before + 1)
  await read(idle, 'clear')
  await p.evaluate(() => window.dispatchEvent(new Event('blur')))
  await state('stale')
  await inspect('stale')
  console.log('✓ network change, foreground loss, delayed response never revives prior data')

  await button(d, '关闭').click()
  await d.waitFor({ state: 'detached' })
  await p.locator('.theme-btn').click()
  await p.setViewportSize({ width: 390, height: 844 })
  next = { ...base, upgrade: active }
  await open()
  await state('active')
  await d.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await inspect('night')
  await checkTerminal('stale', '共享终端状态未更新', 'checkstale')
  await p.setViewportSize({ width: 320, height: 740 })
  await checkTerminal('closing', '正在关闭终端共享', 'checkclosing')
  await p.setViewportSize({ width: 390, height: 844 })
  const large = Number.MAX_SAFE_INTEGER
  await read(
    {
      ...active,
      running: large,
      queued: large,
      waiting: large,
      paused: large,
      grants: large,
      messages: large,
    },
    'active',
  )
  for (const [width, height] of [
    [320, 650],
    [720, 320],
  ]) {
    await p.setViewportSize({ width, height })
    await inspect()
  }
  await p.clock.install()
  await read(active, 'active')
  // A delayed reply cannot start a fresh 30-second window at receipt time.
  delayed = new Promise((resolve) => {
    release = resolve
  })
  next = { ...base, upgrade: idle }
  await refresh.click()
  await state('reading')
  assert.equal(await panel.locator('.ur-metrics').count(), 0)
  await p.clock.fastForward(31000)
  release()
  await panel.locator('button:enabled').waitFor()
  delayed = undefined
  const late = await panel.getAttribute('data-state')
  // The browser can also abort a slow request before delivering its response.
  assert.ok(late === 'failed' || late === 'stale', 'late reply produced ' + late)
  assert.equal(await panel.locator('.ur-metrics').count(), 0)
  assert.match(await panel.innerText(), /重新核对/)
  await read(active, 'active')
  before = reads.length
  await button(d, '私有备份').click()
  await p.clock.fastForward(31000)
  await button(d, '状态与更新').click()
  await state('stale')
  assert.match(await panel.innerText(), /已过期/)
  assert.equal(reads.length, before)
  assert.equal(await panel.locator('.ur-metrics').count(), 0)
  await read(idle, 'clear')
  assert.ok(
    reads.every((op) => op === 'GET info'),
    JSON.stringify(reads),
  )
  console.log('✓ 320 px and landscape, night mode, 30-second expiration and manual recheck only')

  // Either read can be the first response from a replacement server.
  const changed = d.getByRole('alert').filter({ hasText: '版本已变化' })
  next = { ...base, upgrade: idle, version: '25.6.1' }
  await refresh.click()
  await changed.waitFor()
  assert.equal(await panel.count(), 0)
  await button(d, '关闭并返回看板').click()
  next = { ...base, upgrade: idle }
  await open()
  await state('clear')
  const current = await p.request.get(new URL('/api/info', p.url()).href).then((r) => r.json())
  let version = '25.6.2'
  await p.route('**/api/info', (r) => r.fulfill({ json: { ...current, version } }))
  const poll = async () => {
    const response = p.waitForResponse('**/api/info')
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await response
  }
  await poll()
  await changed.waitFor()
  assert.equal(await panel.count(), 0)
  assert.equal(await button(d, '私有备份').count(), 0)
  version = current.version
  await poll()
  await changed.waitFor()
  await button(d, '关闭并返回看板').click()
  assert.ok(reads.every((op) => op === 'GET info'))
  console.log('✓ replacement in either info stream invalidates the review until explicitly reopened')
})
