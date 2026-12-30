// Synthetic, isolated mobile client. Never send a command to an executor.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const [sky, sea, museum] = projects.map((p) => p.id)
  const base = await call('control/status', { project: sky })
  const a = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const b = {
    ...a,
    id: 'coast',
    thread: 'thread-coast',
    project: sea,
    title: '调整潮位图的夜间标尺',
    number: 7,
  }
  const c = {
    ...a,
    id: 'guide',
    thread: 'thread-guide',
    project: museum,
    title: '整理展厅藏品索引',
    number: 2,
    state: 'interrupted',
  }
  const outside = { id: 'other', name: '未授权的示例项目' }
  const hidden = {
    ...a,
    project: outside.id,
    id: 'other-task',
    thread: 'other-thread',
    title: '未授权的示例任务',
  }
  const tasks = [a, b, c, hidden]
  const rights = ['execute', 'interrupt', 'approve']
  const until = Date.now() + 3600000
  const blocked = '此项目仍有控制任务或队列。'
  const assigned = '电脑指定的对话不能由手机替换。'
  const reasons = { [sea]: blocked, [museum]: assigned }
  const writes = []
  let current = a,
    offline = false,
    revoked = false,
    rev = 1,
    deadline = until,
    access = rights,
    extra = []
  const ticket = () => rev.toString(16).padStart(32, '0')
  const hub = () => ({
    local: false,
    activeTask: current.id,
    activeProject: current.project,
    serverTime: Date.now(),
    devices: [],
    setup: '',
    free: 0,
    projects: [...projects, outside]
      .filter((p) => !revoked || p.id !== sea)
      .map(({ id }) => ({
        project: id,
        rights: id === sea ? access : rights,
        until: id === sea ? deadline : until,
        mode: id === outside.id ? 'blocked' : id === current.project ? 'active' : 'trusted',
        ticket: reasons[id] ? '' : ticket(),
        reason: reasons[id] || '',
        tasks: tasks
          .filter((t) => t.project === id)
          .map((t) => ({
            task: t.id,
            current: t === current,
            state: t.state,
            selectable: t !== current && !reasons[id],
            approval: false,
          })),
      })),
  })
  const live = () => ({
    ...base,
    local: false,
    enabled: true,
    resumed: true,
    project: current.project,
    devices: [],
    device: '',
    channel: 'demo',
    rev: String(rev),
    serverTime: Date.now(),
    until,
    rights,
    trust: { project: current.project, id: 'demo', rights, until, device: '' },
    pick: {
      ticket: '',
      phase: 'ready',
      target: current.id,
      fromProject: current.project,
      fromTask: current.id,
      tasks: [],
    },
    desktop: {
      state: 'ready',
      task: current.id,
      token: 'example',
      mobile: true,
      supported: true,
      selectable: true,
      condition: 'locked',
      lockReady: true,
      lockAccess: true,
      capabilities: ['steer', 'suspend'],
    },
  })
  await page.route('**/api/board*', (r) =>
    r.fulfill({ json: { ...board, projects: [...projects, outside], tasks: [...tasks, ...extra] } }),
  )
  await page.route('**/api/control/**', (r) => {
    const req = r.request()
    const op = req.url().split('/api/control/')[1]
    const fields = req.postDataJSON()
    const send = (json) => r.fulfill({ json })
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      return offline ? r.abort() : send(hub())
    }
    if (op === 'status') return send(live())
    if (op === 'summary')
      return send({
        hub: true,
        projects: projects.map(({ id: project }) => ({
          project,
          hub: true,
          enabled: project === current.project,
          trusted: true,
          desktop: project === current.project,
          waiting: 0,
          queued: 0,
          running: 1,
          rev: String(rev),
        })),
      })
    writes.push({ op, fields })
    if (op !== 'trust/switch') return r.abort()
    current = tasks.find((t) => t.id === fields.task)
    return send(live())
  })
  await page.addInitScript(() => {
    // Keep the simulated transport fixed. A real effectiveType change
    // invalidates the panel just like backgrounding the device below.
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: Object.assign(new EventTarget(), { type: 'wifi' }),
    })
    window.calls = []
    const schedule = window.setInterval
    window.setInterval = function (fn, delay, ...args) {
      if (delay === 4000) window.boardPoll = fn
      window.calls.push(['interval', delay])
      return schedule(fn, delay, ...args)
    }
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: class {
        static permission = 'granted'
        static requestPermission() {
          window.calls.push('request')
          return Promise.resolve('granted')
        }
        constructor() {
          window.calls.push('notify')
        }
      },
    })
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, v) {
      window.calls.push(['storage', k])
      return set.call(this, k, v)
    }
  })

  const list = page.getByRole('dialog', { name: '跨项目切换' })
  const bar = list.locator('.sw-bar')
  const waiting = list.locator('.sw-bar[data-state=waiting]')
  const ready = list.locator('.sw-bar[data-state=ready]')
  const modal = page.getByRole('dialog', { name: '确认接管任务' })
  const choice = list.getByLabel('筛选切换项目')
  const query = list.getByLabel('搜索可接管任务')
  const card = (t) => list.locator('.qs-held').filter({ hasText: t.title })
  const watch = (t) => card(t).locator('.sw-watch')
  const click = (root, name) => button(root, name).click()
  const watchless = () => bar.waitFor({ state: 'detached' })
  const controls = async () => {
    await click(page, '跨项目切换')
    await choice.waitFor()
    await watchless()
  }
  const refresh = async () => {
    const next = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await click(list, '重新核对')
    await next
  }
  const boardUpdate = async () => {
    const next = page.waitForResponse((r) => r.url().includes('/api/board'))
    await page.evaluate(() => window.boardPoll())
    await next
  }
  const show = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperties(document, {
        hidden: { value: hidden, configurable: true },
        visibilityState: { value: hidden ? 'hidden' : 'visible', configurable: true },
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  const shot = async (tag = '', width = 390, height = 892) => {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await list.locator('.popup-body').evaluate((el) => {
      el.scrollTop = 0
    })
    await inspect(page)
    assert.doesNotMatch(await list.textContent(), /未授权的示例|thread-coast|000000000000000/)
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            '.qs-held,.qs-switch,.sw-bar,.sw-watch,.qs-switch button,.qs-identity,.qs-tools,.popup-body',
          ),
        )
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map((el) => el.className),
      ),
      [],
    )
    if (tag && process.env.ORBIT_WATCH_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_WATCH_SHOTS + '/watch' + tag + '510.webp')
  }
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  await page.locator('.hb-current').click()
  await controls()
  await shot('choose')
  assert.equal(await list.locator('.sw-watch').count(), 2)
  await page.evaluate(() => {
    window.calls = []
  })
  await watch(b).press('Enter')
  await waiting.waitFor()
  assert.match(await waiting.textContent(), /第 7 轮.*夜间标尺/)
  await shot('waiting')
  await watch(c).click()
  assert.equal(await list.locator('.sw-watch[aria-pressed=true]').count(), 1)
  assert.match(await waiting.textContent(), /展厅藏品/)
  await watch(b).click()
  await query.fill('展厅')
  await query.blur()
  await button(bar, '查看目标').waitFor()
  assert.doesNotMatch(await bar.innerText(), /潮位图|潮汐观测站/)
  assert.equal(await button(bar, '核对任务').count(), 0)
  await shot('filtered', 360, 820)
  await click(bar, '查看目标')
  assert.equal(await choice.inputValue(), sea)
  assert.equal(await query.inputValue(), '')
  await button(bar, '取消提醒').press('Enter')
  await watchless()
  await watch(b).click()
  reasons[sea] = '正在核对上一次操作。'
  await refresh()
  await card(b)
    .getByText(/不要重复提交/)
    .waitFor()
  await waiting.waitFor()
  // The existing foreground poll releases the target, without a manual read.
  reasons[sea] = ''
  rev++
  await ready.waitFor()
  assert.equal(await modal.count(), 0)
  await shot('ready')
  for (const [w, h] of [
    [320, 700],
    [360, 690],
    [430, 864],
    [834, 390],
    [980, 890],
  ])
    await shot('', w, h)
  assert.deepEqual(writes, [])
  // The ordinary board refresh maintains this profile's unread recap.
  const recap = 'orbit.recap.' + board.view
  assert.deepEqual(
    await page.evaluate(
      (key) => window.calls.filter((call) => !(call[0] === 'storage' && call[1] === key)),
      recap,
    ),
    [],
  )
  await button(ready, '核对任务').press('Enter')
  await button(modal, '确认接管').waitFor()
  assert.deepEqual(writes, [])
  rev++
  await modal.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(modal, '确认接管').count(), 0)
  await click(modal, '返回')
  await watchless()
  await click(list, '返回控制')
  await page.locator('.theme-btn').click()
  await controls()
  await choice.selectOption(museum)
  await card(c).locator('.hp-pin').click()
  await click(list, '仅看固定')
  await watch(c).click()
  await waiting.waitFor()
  await shot('night', 390, 925)
  reasons[museum] = ''
  await refresh()
  await click(ready, '核对任务')
  const paused = page.getByRole('dialog', { name: '定位已中断的任务' })
  await button(paused, '确认定位').waitFor()
  await click(paused, '返回')
  assert.deepEqual(writes, [])
  console.log(
    '✓ one foreground reminder, reassignment, filters, pinned and interrupted turns, keyboard and narrow views',
  )

  await click(list, '仅看固定')
  await choice.selectOption(sea)
  reasons[sea] = blocked
  await refresh()
  await watch(b).click()
  await click(list, '返回控制')
  await controls()
  await choice.selectOption(sea)
  await watch(b).click()
  await show(true)
  await watchless()
  await show(false)
  await watch(b).waitFor()
  await watchless()
  await watch(b).click()
  await page.evaluate(() => {
    navigator.connection.type = 'cellular'
    navigator.connection.dispatchEvent(new Event('change'))
  })
  await watchless()
  await watch(b).click()
  offline = true
  await click(list, '重新核对')
  await list.getByText(/重新连线后/).waitFor()
  await watchless()
  offline = false
  await click(list, '重新核对')
  await watch(b).waitFor()
  await watchless()
  await watch(b).click()
  revoked = true
  await refresh()
  await list.getByText('该项目已不在当前授权范围').waitFor()
  await watchless()
  assert.doesNotMatch(await list.textContent(), /潮汐观测站|夜间标尺/)
  revoked = false
  await refresh()
  await watch(b).waitFor()
  await watchless()
  await watch(b).click()
  access = ['approve']
  await refresh()
  await watchless()
  assert.equal(await watch(b).count(), 0)
  access = rights
  await refresh()
  await watch(b).click()
  // Board changes first. The hub still claims the same task is present.
  extra = [{ ...b, id: 'later-same-name', number: b.number + 1 }]
  await boardUpdate()
  await watchless()
  assert.equal(await watch(b).count(), 0)
  extra = []
  await boardUpdate()
  await watch(b).click()
  b.thread = 'new-same-name'
  await boardUpdate()
  await watchless()
  await watch(b).click()
  deadline = Date.now() + 1600
  await refresh()
  await watchless()
  await watch(b).click()
  await waiting.waitFor()
  await watchless()
  await list.getByText('该项目已不在当前授权范围').waitFor()
  deadline = until
  await refresh()
  await watch(b).waitFor()
  await watchless()
  assert.deepEqual(writes, [])
  await watch(b).click()
  reasons[sea] = ''
  rev++
  await refresh()
  await click(ready, '核对任务')
  await click(modal, '确认接管')
  await modal.waitFor({ state: 'detached' })
  assert.deepEqual(writes, [
    { op: 'trust/switch', fields: { project: sea, task: b.id, ticket: ticket(), confirm: true } },
  ])
  console.log(
    '✓ background, close, loss of access, offline, replacement and deadline clear the reminder. One explicit switch only.',
  )
}, 'control')
