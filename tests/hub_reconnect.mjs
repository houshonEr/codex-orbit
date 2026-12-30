// All devices, account records, desktop states and delayed writes are synthetic.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const outside = { id: 'out-of-scope', name: '未授权的测试项目' }
  const base = await call('control/status', { project: sky })
  const first = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const tasks = [
    first,
    ...[
      '调整沿岸潮位图的夜间配色',
      '校对近岸浮标的位置',
      '核对潮汐周期和图例',
      '导出本周的观测日报',
      '整理风向标的刻度',
      '更新港口潮差曲线',
      '完善低潮观测记录',
      '复查潮汐气象图',
      '绘制沿岸测站概览',
      '汇总观测时段',
      '生成潮汐图的印刷稿',
    ].map((title, i) => ({
      ...first,
      project: sea,
      id: 'sample-' + i,
      thread: 'thread-' + i,
      title,
      number: i + 1,
      updated: Date.now() - i * 1000,
    })),
    { ...first, project: museum, id: 'gallery', title: '整理展签索引' },
    { ...first, project: outside.id, id: 'hidden', title: '不应出现的任务' },
  ]
  const rights = ['execute', 'interrupt', 'approve']
  const ticket = '1'.repeat(32),
    ref = '7'.repeat(24)
  // The computer and phone clocks deliberately disagree.
  const clock = () => Date.now() - 3600000
  const until = clock() + 7200000
  const writes = []
  let current = first,
    lastSwitch,
    lost = false,
    reads = 0,
    revoked = '',
    expiring = '',
    cutoff = 0
  const end = (id) => (id === expiring ? cutoff : until)
  const status = (project) => ({
    ...base,
    local: false,
    project,
    enabled: true,
    resumed: true,
    serverTime: clock(),
    rights,
    channel: 'demo-only',
    rev: 'synthetic',
    devices: [],
    device: '',
    until,
    trust: { id: 'sample', project, device: '', rights, until },
    auto: null,
    pick: null,
    desktop: {
      state: 'ready',
      task: current.id,
      token: 'example',
      mobile: true,
      selectable: true,
      supported: true,
      condition: 'locked',
      lockReady: true,
      lockAccess: true,
      capabilities: ['steer', 'suspend'],
    },
  })
  const hub = () => {
    const now = clock()
    if (expiring && !cutoff) cutoff = now + 760
    const members = [sky, sea, museum, outside.id].filter((id) => id !== revoked && end(id) > now)
    const active = members.includes(current.project)
    return {
      local: false,
      serverTime: now,
      devices: [],
      setup: '',
      free: 0,
      activeProject: active ? current.project : '',
      activeTask: active ? current.id : '',
      lastSwitch,
      temporaryProject: members.includes(museum) ? museum : '',
      temporaryUntil: members.includes(museum) ? end(museum) : 0,
      readiness: {
        installed: true,
        listener: true,
        selectable: true,
        lockAccess: true,
        desktop: active
          ? {
              state: 'ready',
              condition: 'locked',
              mobile: true,
              lockReady: true,
              capabilities: ['steer', 'suspend'],
            }
          : null,
      },
      projects: members.map((project) => ({
        project,
        rights,
        until: end(project),
        reason: '',
        ticket,
        switchRef: ref,
        mode:
          project === outside.id
            ? 'available'
            : project === museum
              ? 'temporary'
              : project === current.project
                ? 'active'
                : 'trusted',
        tasks: tasks
          .filter((t) => t.project === project)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === current,
            approval: false,
            selectable: t !== current,
          })),
      })),
    }
  }
  // A response may already be decoded by the time a suspended tab gets
  // a network event. Keep that response around even after its signal aborts.
  await page.addInitScript(() => {
    const link = Object.assign(new EventTarget(), { type: 'wifi' })
    Object.defineProperty(navigator, 'connection', { value: link, configurable: true })
    const send = window.fetch.bind(window)
    const probe = (window.probe = { pending: {}, aborted: [], hold: '' })
    window.fetch = async (input, init) => {
      const isHub = String(input).endsWith('/control/hub')
      // A scheduled poll can legitimately replace an expired snapshot before
      // the expiry notice paints. Hold all subsequent replies to exercise the
      // timer itself, including when the poll and grant expire on the same tick.
      if (isHub && probe.renewal) await probe.renewal
      const name = isHub ? probe.hold : String(input).endsWith('/control/trust/switch') ? 'write' : ''
      if (!name) return send(input, init)
      probe.hold = ''
      if (name === 'grant') {
        probe.renewal = new Promise((resolve) => {
          probe.pending.renew = () => {
            delete probe.renewal
            resolve()
          }
        })
      }
      init.signal.addEventListener('abort', () => probe.aborted.push(name), { once: true })
      if (name === 'write') {
        await new Promise((resolve) => {
          probe.pending.write = resolve
        })
        return send(input, init)
      }
      const response = await send(input, { ...init, signal: undefined })
      await new Promise((resolve) => {
        probe.pending[name] = resolve
      })
      return response
    }
  })
  await page.route('**/api/board*', (r) =>
    r.fulfill({ json: { ...board, projects: [...board.projects, outside], tasks } }),
  )
  await page.route('**/api/control/**', (r) => {
    const req = r.request(),
      op = req.url().split('/api/control/')[1],
      fields = req.postDataJSON()
    if (op === 'summary')
      return r.fulfill({ json: { hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } } })
    if (op === 'status') return r.fulfill({ json: status(fields.project) })
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      reads++
      return lost ? r.abort() : r.fulfill({ json: hub() })
    }
    writes.push({ op, fields })
    if (op === 'trust/switch') {
      current = tasks.find((t) => t.id === fields.task)
      lastSwitch = { ref, task: current.id, project: current.project, received: clock() }
    }
    return r.abort()
  })
  const click = (name) => button(page, name).click()
  const arm = (name) => page.evaluate((name) => (window.probe.hold = name), name)
  const held = (name) => page.waitForFunction((name) => !!window.probe.pending[name], name, { timeout: 2500 })
  const release = (name) =>
    page.evaluate(async (name) => {
      window.probe.pending[name]()
      delete window.probe.pending[name]
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, name)
  const hasAborted = (name) => page.evaluate((name) => window.probe.aborted.includes(name), name)
  const visibility = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperties(document, {
        hidden: { value: hidden, configurable: true },
        visibilityState: { value: hidden ? 'hidden' : 'visible', configurable: true },
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  const cache = (name) =>
    page.evaluate((name) => window.dispatchEvent(new PageTransitionEvent(name, { persisted: true })), name)
  const online = () => page.evaluate(() => window.dispatchEvent(new Event('online')))
  const panel = page.locator('.hb-page')
  const quick = page.getByRole('dialog', { name: '跨项目切换' })
  const state = async (kind, root = panel) =>
    kind === 'expired'
      ? page.waitForFunction(() => document.querySelector('.hb-page .hy-sync[data-sync=expired]'), null, {
          timeout: 3000,
        })
      : root.locator('.hy-sync[data-sync=' + kind + ']').waitFor({ timeout: 3000 })
  const shot = async (label, width = 390, height = 844) => {
    await page.setViewportSize({ width, height })
    await inspect(page)
    assert.doesNotMatch(
      await ((await quick.isVisible()) ? quick : panel).innerText(),
      /未授权的测试项目|不应出现的任务|1111111111111111/,
    )
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('.hy-sync,.hb-hero .ct-line,.qs-switch,.hb-grid,.popup-body')]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_SYNC_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_SYNC_SHOTS + '/sync' + label + '410.webp')
  }
  const start = async (name) => {
    // Arm and request this exact read in one turn; a poll cannot take its slot.
    await page.evaluate((name) => {
      window.probe.hold = name
      document.querySelector('button[aria-label="同步任务台"]').click()
    }, name)
    await held(name)
  }
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  const search = page.getByLabel('搜索全项目任务')
  const museumCard = panel.locator('.hb-card').filter({ hasText: '整理展签索引' })
  await museumCard.waitFor()
  await start('old')
  await state('slow')
  await shot('slow', 390, 923)
  await visibility(true)
  assert(await hasAborted('old'))
  revoked = museum
  await arm('fresh')
  await visibility(false)
  await held('fresh')
  await state('returning')
  assert.equal(await panel.locator('.hb-entry').count(), 0)
  await release('fresh')
  await state('restored')
  await release('old')
  assert.equal(await museumCard.count(), 0)
  await shot('restored', 390, 730)

  await search.fill('潮汐观测站')
  await click('进行中')
  await page.evaluate(() => window.scrollTo(0, 710))
  await page.waitForTimeout(90)
  const pos = await page.evaluate(() => window.scrollY)
  assert(pos > 400)
  await arm('transport')
  await page.evaluate(() => {
    navigator.connection.type = 'cellular'
    navigator.connection.dispatchEvent(new Event('change'))
  })
  await held('transport')
  await state('returning')
  await release('transport')
  await state('restored')
  assert.equal(await search.inputValue(), '潮汐观测站')
  assert.equal(await button(page, '进行中').getAttribute('aria-pressed'), 'true')
  assert(Math.abs((await page.evaluate(() => window.scrollY)) - pos) < 4)
  await search.clear()
  await click('全部')
  const choose = panel.locator('.hb-card').filter({ hasText: tasks[1].title }).locator('.hb-entry')
  await choose.click()
  await button(page, '确认接管').waitFor()
  await cache('pagehide')
  await cache('pageshow')
  await page.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(page, '确认接管').count(), 0)
  await click('返回')
  await page.evaluate(() => window.scrollTo(0, 0))
  lost = true
  await click('同步任务台')
  await state('offline')
  await shot('offline', 390, 720)
  lost = false
  revoked = ''
  await online()
  await museumCard.waitFor()

  const expire = async (id, inTransit = false) => {
    expiring = id
    cutoff = 0
    await start('grant')
    const n = reads
    assert(cutoff > 0)
    if (inTransit) await page.waitForTimeout(Math.max(0, cutoff - clock()) + 100)
    await release('grant')
    await state('expired')
    assert.equal(await panel.locator('.hb-entry,.hb-current,.hb-member,.kp-banner').count(), 0)
    assert.equal(await button(page, '确认接管').count(), 0)
    await release('renew')
    await state('restored')
    assert(reads > n)
    assert(!(await panel.innerText()).includes(tasks.find((t) => t.project === id).title))
    if (id === sea) assert.equal(await panel.locator('.hb-entry').count(), 2)
    expiring = ''
    await click('同步任务台')
    await museumCard.waitFor()
    await choose.waitFor()
    await panel.locator('.hb-current').waitFor()
  }
  // Expire active, temporary, and long-term access between two normal polls.
  for (const id of [sky, museum, sea]) await expire(id)
  // Even a valid response cannot restore permissions that expired in transit.
  await expire(sea, true)
  await page.locator('.theme-btn').click()
  await panel.locator('.hb-current').click()
  await click('跨项目切换')
  const q = quick.getByLabel('搜索可接管任务')
  await q.fill('潮汐观测站')
  const scroller = quick.locator('.popup-body')
  await scroller.evaluate((el) => {
    el.scrollTop = 285
  })
  await page.waitForTimeout(80)
  const before = await scroller.evaluate((el) => el.scrollTop)
  assert(before > 100)
  await arm('quick')
  await online()
  await held('quick')
  await state('slow', quick)
  await shot('quick', 390, 690)
  await release('quick')
  await state('restored', quick)
  assert.equal(await q.inputValue(), '潮汐观测站')
  assert(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - before) < 4)
  await scroller.evaluate((el) => {
    el.scrollTop = 0
  })
  await shot('switch', 390, 832)
  assert.deepEqual(writes, [])

  // An explicitly confirmed write stays in flight across lifecycle changes.
  // A lost response may be reconciled by reading hub, never by another write.
  await quick.locator('.qs-card').filter({ hasText: tasks[1].title }).locator('.qs-row').click()
  await click('确认接管')
  await held('write')
  const n = reads
  await visibility(true)
  await visibility(false)
  await online()
  assert.equal(reads, n)
  assert(!(await hasAborted('write')))
  await release('write')
  await page.locator('.sr-check[data-state=received]').waitFor()
  await online()
  await page.locator('.sr-check[data-state=received]').waitFor()
  assert.deepEqual(writes, [
    { op: 'trust/switch', fields: { project: sea, task: tasks[1].id, confirm: true, ticket } },
  ])
  console.log(
    '✓ foreground recovery, late reads, network changes, permission cutoffs, scroll, lost response, exactly one explicit switch',
  )
}, 'control')
