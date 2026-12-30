// Each screen is a disposable loopback account. Fail even a read of project
// status: the home card must only open the all-project hub.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const { account } = await call('info')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const task = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const until = Date.now() + 3600000
  const focus = {
    project: sky,
    hub: true,
    enabled: true,
    trusted: true,
    automatic: true,
    parked: false,
    desktop: true,
    activeThread: task.thread,
    canExecute: false,
    waiting: 1,
    running: 0,
    queued: 0,
    paused: false,
    rev: 'focus',
  }
  // A stored trust on the same project doesn't replace its retained temporary lease.
  const kept = {
    ...focus,
    project: sea,
    parked: true,
    desktop: false,
    activeThread: '',
    canExecute: true,
    temporaryUntil: until,
    waiting: 2,
    queued: 12,
    paused: true,
    rev: 'kept',
  }
  const summary = {
    hub: true,
    projects: [kept, focus],
    inbox: { approve: 1, answer: 0, join: 0 },
    dialogue: {
      project: sea,
      task: '',
      id: 'example',
      serverTime: Date.now(),
      until: Date.now() + 289000,
      created: Date.now(),
    },
  }
  const hub = (local) => ({
    local,
    activeProject: sky,
    activeTask: task.id,
    temporaryProject: sea,
    temporaryUntil: until,
    serverTime: Date.now(),
    free: 3,
    devices: [],
    setup: '',
    inbox: [],
    readiness: { installed: true, listener: true, lockAccess: false, selectable: false, desktop: null },
    projects: [sky, sea].map((project) => ({
      project,
      mode: project === sky ? 'active' : 'temporary',
      rights: ['execute'],
      until,
      reason: '',
      ticket: '',
      tasks: [],
    })),
  })
  const operations = []
  const strip = (p) => p.getByRole('region', { name: '电脑控制', exact: true })
  const pair = (p) => p.locator('.command-strip.hc-dual')
  const badge = (p) => p.locator('.command-nav b,.main-nav .command-count')
  const refresh = (p) => p.evaluate(() => window.dispatchEvent(new Event('online')))
  const alerts = (p, enabled) =>
    p.evaluate(
      ({ view, enabled }) => {
        localStorage.setItem(
          'orbit.signals.' + view,
          JSON.stringify({
            muted: [],
            messages: enabled ? ['control'] : [],
            system: enabled,
            quiet: false,
            start: '22:00',
            end: '08:00',
          }),
        )
      },
      { view: account.stamp, enabled },
    )
  const visible = (p, value) =>
    p.evaluate((shown) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: !shown })
      document.dispatchEvent(new Event('visibilitychange'))
    }, value)
  async function start(p) {
    const state = {
      data: { ...summary, inbox: { approve: 2, answer: 1, join: 0 }, dialogue: null },
      reads: 0,
      board,
    }
    await p.route('**/api/board*', (route) => route.fulfill({ json: state.board }))
    await p.route('**/api/control/**', (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      if (op === 'summary' || op === 'hub') {
        assert.deepEqual(req.postDataJSON(), {})
        if (op === 'hub') return route.fulfill({ json: hub(p === pc) })
        state.reads++
        if (state.data === null) return route.fulfill({ status: 403, json: { error: 'denied' } })
        return route.fulfill({ json: state.data })
      }
      operations.push(op)
      return route.abort()
    })
    // Hold an already received response so even an abort can't hide a generation mix-up.
    await alerts(p, false)
    await p.addInitScript(() => {
      window.notices = []
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: class {
          static permission = 'granted'
          constructor(_, options) {
            window.notices.push(options.body)
          }
          close() {}
        },
      })
      const send = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        if (!String(input).endsWith('/control/summary') || !window.delaySummary) return send(input, init)
        window.delaySummary = false
        const response = await send(input, init)
        await new Promise((resolve) => {
          window.releaseSummary = resolve
        })
        return response
      }
    })
    await p.reload()
    await pair(p).waitFor()
    return state
  }
  async function check(p, width, height, label) {
    await p.setViewportSize({ width, height })
    await inspect(p)
    const card = pair(p)
    await card.waitFor()
    assert.deepEqual(
      await card.evaluate((el) =>
        [...el.querySelectorAll('.hc-row,.hc-pair,.hc-queue,.hc-wait,.hc-mode,button')]
          .filter((n) => n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.className),
      ),
      [],
    )
    const links = await card.locator('.hc-row button').count()
    if (label) assert.equal(links, label === 'clear' ? 0 : 3)
    assert.equal(await card.getByRole('button').count(), links + 1)
    assert.ok((await button(card, '全项目任务台').boundingBox()).height >= 40)
    if (label && process.env.ORBIT_540_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_540_SHOTS + '/twin' + label + '540.webp')
  }
  async function open(p) {
    const target = button(strip(p), '全项目任务台')
    await target.focus()
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: '全项目任务台' }).waitFor()
    await button(p, '同步任务台').waitFor()
    assert.deepEqual(operations, [])
  }
  const state = await start(mobile)
  await start(pc)
  for (const p of [mobile, pc]) {
    const rows = strip(p).getByRole('group')
    assert.equal(await rows.count(), 2)
    assert.match(await rows.first().innerText(), /桌面接管\s*星图工作室\s*排队\s*0\s*待确认\s*1/)
    assert.match(
      await rows.last().innerText(),
      /临时控制已保留\s*潮汐观测站\s*排队\s*12\s*已暂停\s*待确认\s*2/,
    )
    await badge(p).filter({ hasText: '3' }).first().waitFor({ state: 'attached' })
    assert.equal(await button(strip(p), '待确认 3').count(), 0)
  }
  await check(pc, 1440, 992, 'wide')
  await check(mobile, 390, 910, 'phone')
  await mobile.locator('.theme-btn').click()
  await check(mobile, 320, 740, 'small')
  for (const width of [360, 480, 481, 554, 640, 641, 760, 768, 900, 960, 1110])
    await check(mobile, width, 920)
  // Switch the PC library with a decoded reply still waiting in the old account.
  await pc.evaluate(() => {
    window.delaySummary = true
  })
  await refresh(pc)
  await pc.waitForFunction(() => !!window.releaseSummary)
  await button(pc, '账号与同步范围').click()
  await pc.locator('.scope-list button').nth(1).click()
  await pc.locator('.account-btn').filter({ hasText: '本机全部' }).waitFor()
  await pc.evaluate(() => window.releaseSummary())
  await pc.locator('.orbit-hero').waitFor()
  assert.equal(await badge(pc).count(), 0)
  assert.equal(await strip(pc).count(), 0)
  await button(pc, '账号与同步范围').click()
  await pc.locator('.scope-list button').first().click()
  await pair(pc).waitFor()
  await open(pc)
  await mobile.setViewportSize({ width: 390, height: 920 })
  await mobile.locator('.theme-btn').click()

  // Another device's grant must never be inferred from stored trust or a queued task.
  const old = { ...focus, enabled: false, desktop: false, activeThread: '', waiting: 0 }
  for (const projects of [
    [old, kept],
    [focus, { ...kept, enabled: false }],
    [kept, { ...focus, trusted: false }],
    [focus, { ...kept, project: sky }],
    [kept, { ...focus, desktop: false }],
    [kept, { ...focus, activeThread: '' }],
    [focus, { ...kept, temporaryUntil: undefined }],
    [focus, { ...kept, project: 'absent' }],
    [focus, { ...kept, queued: -1 }],
  ]) {
    state.data = { hub: true, projects }
    await refresh(mobile)
    await strip(mobile).locator('.command-state').waitFor()
    await strip(mobile)
      .getByText(/待确认/, { exact: false })
      .first()
      .waitFor()
    assert.equal(await pair(mobile).count(), 0)
  }
  state.data = { hub: true, projects: [{ ...focus, waiting: 0 }] }
  await refresh(mobile)
  await button(strip(mobile), '查看接管').waitFor()
  assert.equal(await badge(mobile).count(), 0)
  state.data = summary
  await refresh(mobile)
  await pair(mobile).waitFor()
  // A separate reply and a single actionable approval do not rewrite the server's
  // per-project attention totals.
  await badge(mobile).filter({ hasText: '2' }).first().waitFor({ state: 'attached' })
  assert.deepEqual(await pair(mobile).locator('.hc-wait b').allTextContents(), ['1', '2'])
  state.data = null
  const denied = mobile.waitForResponse((r) => r.url().endsWith('control/summary') && r.status() === 403)
  // Let the normal poll fail without an intervening reconnect clearing the badge.
  await denied
  await button(strip(mobile), '控制设置').waitFor()
  assert.equal(await badge(mobile).count(), 0)

  state.data = summary
  await refresh(mobile)
  await pair(mobile).waitFor()
  await mobile.evaluate(() => {
    window.delaySummary = true
  })
  await refresh(mobile)
  await mobile.waitForFunction(() => !!window.releaseSummary)
  await visible(mobile, false)
  const hiddenReads = state.reads
  await mobile.waitForTimeout(100)
  assert.equal(state.reads, hiddenReads)
  assert.equal(await badge(mobile).count(), 0)
  state.data = { hub: true, projects: [{ ...focus, waiting: 0 }] }
  await visible(mobile, true)
  await button(strip(mobile), '查看接管').waitFor()
  await mobile.evaluate(() => window.releaseSummary())
  await mobile.waitForTimeout(150)
  assert.equal(await pair(mobile).count(), 0)
  assert.equal(await badge(mobile).count(), 0)

  // Opted-in alerts still compare revisions, including across two hidden reads.
  await alerts(mobile, true)
  state.data = summary
  await refresh(mobile)
  await pair(mobile).waitFor()
  // Wait for the foreground consumer to observe the new approval, not merely
  // for the card to paint. Its notification effect runs after the render.
  await mobile.locator('.signal-toast').filter({ hasText: '待审批或答复' }).waitFor()
  const hiddenResponse = mobile.waitForResponse((r) => r.url().endsWith('control/summary'))
  await visible(mobile, false)
  await hiddenResponse
  await mobile.waitForTimeout(100)
  assert.deepEqual(await mobile.evaluate(() => window.notices), [])
  state.data = { ...summary, projects: [focus, { ...kept, rev: 'changed' }] }
  await visible(mobile, false)
  await mobile.waitForFunction(() => window.notices.length > 0)
  assert.deepEqual(await mobile.evaluate(() => window.notices), ['待审批或答复'])
  await alerts(mobile, false)
  await visible(mobile, true)
  await pair(mobile).waitFor()
  await mobile.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await pair(mobile).waitFor({ state: 'detached' })
  assert.equal(await badge(mobile).count(), 0)
  await mobile.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await pair(mobile).waitFor()

  state.data = { ...summary, projects: [focus, { ...kept, temporaryUntil: Date.now() + 1100 }] }
  await refresh(mobile)
  await pair(mobile).waitFor()
  await button(strip(mobile), '控制设置').waitFor({ timeout: 3500 })
  assert.equal(await badge(mobile).count(), 0)
  state.data = {
    ...summary,
    projects: [
      { ...focus, waiting: 0 },
      { ...kept, waiting: 0, queued: 0, paused: false },
    ],
    inbox: { approve: 0, answer: 0, join: 0 },
    dialogue: null,
  }
  state.board = {
    ...board,
    projects: board.projects.map((p) => ({ ...p, name: p.name + ' · ' + '联合观测项目'.repeat(10) })),
  }
  await refresh(mobile)
  await strip(mobile)
    .getByText(/星图工作室 · 联合/)
    .waitFor()
  await check(mobile, 320, 740)
  assert.equal(await badge(mobile).count(), 0)
  state.board = board
  await refresh(mobile)
  await strip(mobile).getByText('星图工作室', { exact: true }).waitFor()
  await mobile.locator('.signal-toast').waitFor({ state: 'hidden' })
  await check(mobile, 430, 930, 'clear')
  await open(mobile)
  console.log(
    '✓ scoped dual control, per-project counts, inbox, expiry, late replies, 320–1440px and keyboard-only read access',
  )
}, 'control')
