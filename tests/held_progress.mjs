// Only simulated grants on an isolated, loopback fixture. A blocked task
// must never need a second API for its read-only counters.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const p = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((x) => x.name === name),
  )
  const [sky, sea, museum] = projects.map((x) => x.id)
  const status = await call('control/status', { project: sky })
  const now = Date.now(),
    until = now + 3600000
  const rights = ['execute', 'interrupt', 'approve']
  const current = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const secret = 'SYNTHETIC-PRIVATE'
  const task = {
    ...current,
    id: 'tide-2',
    thread: 'tide',
    number: 7,
    project: sea,
    title: '核对夜间潮位图的标尺与配色',
    started: now - 1200000,
    updated: now - 30000,
    files: 4,
    added: 81,
    removed: 16,
    cover: null,
    brief: { completed: 3, total: 5, stage: secret, focus: secret },
    step: secret,
    summary: 'D:/' + secret + '/input.png',
  }
  const paused = {
    ...task,
    id: 'guide-1',
    thread: 'guide',
    project: museum,
    number: 4,
    title: '完善展厅导览的双语索引',
    state: 'interrupted',
    updated: now - 210000,
    files: 2,
    added: 19,
    removed: 7,
    brief: { ...task.brief, completed: 2, total: 6 },
  }
  const turns = [current, task, paused]
  const state = structuredClone(task)
  const queue = '此项目仍有控制任务或队列。'
  let reason = queue,
    access = rights,
    offline = false,
    deadline = until,
    revoked = false,
    duplicate = false,
    extras = [],
    clock = true
  const hub = () => ({
    local: false,
    activeProject: sky,
    activeTask: current.id,
    serverTime: clock ? Date.now() : undefined,
    devices: [],
    setup: '',
    free: 4,
    projects: projects
      .filter((m) => !revoked || m.id !== sea)
      .map(({ id }) => {
        const rows = turns
          .filter((t) => t.project === id)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === current,
            selectable: t === task && !reason,
            approval: false,
          }))
        if (duplicate && id === sea) rows.push({ ...rows[0] })
        return {
          project: id,
          mode: id === sky ? 'active' : 'trusted',
          rights: id === sea ? access : rights,
          until: id === sea ? deadline : until,
          tasks: rows,
          ticket: id === sea && !reason ? '1'.repeat(32) : '',
          reason: id === sea ? reason : id === museum ? '电脑指定的对话不能由手机替换。' : '',
        }
      }),
  })
  const locked = {
    ...status,
    local: false,
    enabled: true,
    resumed: true,
    project: sky,
    devices: [],
    device: '',
    rights,
    channel: 'test',
    rev: '1',
    until,
    trust: { project: sky, id: 'example', device: '', rights, until },
    pick: {
      ticket: '',
      phase: 'ready',
      target: current.id,
      fromProject: sky,
      fromTask: current.id,
      tasks: [],
    },
    desktop: {
      state: 'ready',
      task: current.id,
      token: 'example',
      supported: true,
      mobile: true,
      condition: 'locked',
      selectable: true,
      lockReady: true,
      lockAccess: true,
      capabilities: ['steer', 'suspend'],
    },
  }
  const forbidden = []
  await p.route('**/api/board*', (r) =>
    r.fulfill({ json: { ...board, projects, tasks: [current, state, paused, ...extras] } }),
  )
  await p.route('**/api/control/**', (r) => {
    const req = r.request(),
      op = req.url().split('/api/control/')[1]
    if (op === 'hub') {
      assert.deepEqual(req.postDataJSON(), {})
      return offline ? r.abort() : r.fulfill({ json: hub() })
    }
    if (op === 'status') {
      assert.equal(req.postDataJSON().project, sky)
      return r.fulfill({ json: { ...locked, serverTime: Date.now() } })
    }
    if (op === 'summary')
      return r.fulfill({
        json: {
          hub: true,
          projects: projects.map(({ id: project }) => ({
            project,
            hub: true,
            enabled: project === sky,
            trusted: true,
            desktop: project === sky,
            waiting: 0,
            queued: 0,
            running: 1,
            rev: '1',
          })),
        },
      })
    forbidden.push(op)
    return r.abort()
  })
  await p.addInitScript(() => {
    const timer = window.setInterval
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 4000) window.reloadBoard = fn
      return timer(fn, ms, ...args)
    }
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: Object.assign(new EventTarget(), { type: 'wifi' }),
    })
  })
  const list = p.getByRole('dialog', { name: '跨项目切换', exact: true })
  const line = list.locator('.qs-held').filter({ hasText: task.title })
  const progress = line.locator('.qh-progress')
  const other = list.locator('.qs-held').filter({ hasText: paused.title })
  const open = async () => {
    await button(p, '跨项目切换').click()
    await progress.waitFor()
  }
  const refresh = async (type = 'hub') => {
    const response = p.waitForResponse((r) =>
      r.url().includes(type === 'hub' ? '/api/control/hub' : '/api/board'),
    )
    if (type === 'hub') await button(list, '重新核对').click()
    else await p.evaluate(() => window.reloadBoard())
    await (await response).finished()
    await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  const missing = () => progress.waitFor({ state: 'detached' })
  const check = async (width, height, name) => {
    await p.setViewportSize({ width, height })
    await list.locator('.popup-body').evaluate((el) => {
      el.scrollTop = 0
    })
    await inspect(p)
    const bad = await list.evaluate((root) =>
      [
        ...root.querySelectorAll(
          '.qs-held,.qs-identity,.qh-progress,.qh-progress>div,.sw-watch,.qs-switch,.popup-body,.hp-pin',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
    )
    assert.deepEqual(bad, [], JSON.stringify(bad))
    assert(!(await list.innerHTML()).includes(secret))
    assert.equal(
      await list
        .locator('.qs-held :is(img,a,.qs-row,.qs-peek),.qh-progress :is(button,input,summary,[tabindex])')
        .count(),
      0,
    )
    if (name && process.env.ORBIT_HELD_SHOTS) {
      await p.mouse.move(0, 0)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_HELD_SHOTS + '/held' + name + '830.webp')
    }
  }
  await p.reload()
  await p.locator('.mobile-nav .command-nav').click()
  await p.locator('.hb-current').click()
  await button(p, '跨项目切换').waitFor()
  p.on('request', (req) => {
    if (/\/api\/(?:task|archive|image)\//.test(req.url())) forbidden.push(req.url().split('/api/')[1])
  })
  await open()
  assert.match(await line.innerText(), /控制任务或队列/)
  assert.match(await other.innerText(), /手机不能替换/)
  assert.equal(await progress.locator('time').getAttribute('datetime'), new Date(task.updated).toISOString())
  assert.equal(await progress.locator('progress').getAttribute('max'), '5')
  assert.equal(await progress.locator('progress').getAttribute('value'), '3')
  assert.match(await progress.textContent(), /进行中.*计划 3 \/ 5 步.*4 个文件.*\+81.*−16/)
  assert.match(await other.locator('.qh-progress').textContent(), /已中断.*计划 2 \/ 6 步/)
  await check(390, 944, 'phone')
  await line.locator('.hp-pin').press('Enter')
  await list.locator('.qs-held[data-pinned=true] .qh-progress').waitFor()
  await line.locator('.sw-watch').press('Enter')
  await list.locator('.sw-bar[data-state=waiting]').waitFor()
  await button(list, '仅看固定').click()
  await check(320, 844, 'narrow')
  state.updated += 5000
  state.brief.completed = 4
  state.added += 17
  await refresh('board')
  await progress.getByText(/计划 4 \/ 5 步/).waitFor()
  assert.match(await progress.innerText(), /\+98/)
  assert.equal(await progress.locator('time').getAttribute('datetime'), new Date(state.updated).toISOString())
  assert.equal(await line.locator('.sw-watch').getAttribute('aria-pressed'), 'true')
  await button(list, '返回控制').click()
  await p.locator('.theme-btn').click()
  await open()
  await check(430, 1050, 'night')
  await check(824, 395)
  await check(320, 744)
  console.log(
    '✓ numeric only, queue and assigned window reasons, pin and watch, live update, keyboard and narrow layouts',
  )
  state.title = task.title + '示例'.repeat(44)
  Object.assign(state, {
    added: Number.MAX_SAFE_INTEGER,
    removed: Number.MAX_SAFE_INTEGER,
    files: Number.MAX_SAFE_INTEGER,
  })
  state.brief = { ...task.brief, total: Number.MAX_SAFE_INTEGER }
  await refresh('board')
  await check(320, 720)
  Object.assign(state, { files: -7, updated: 0, brief: { ...task.brief, completed: 6 } })
  await refresh('board')
  assert.equal(await progress.locator('time,.qh-plan,.qh-files').count(), 0)
  assert.equal(await progress.locator('strong').innerText(), '进行中')
  Object.assign(state, structuredClone(task))
  await refresh('board')
  await progress.locator('time').waitFor()
  for (const extra of [{ ...task }, { ...task, id: 'same-thread-next', number: 8 }]) {
    extras = [extra]
    await refresh('board')
    await missing()
    extras = []
    await refresh('board')
    await progress.waitFor()
  }
  state.thread = 'another-thread'
  await refresh('board')
  await missing()
  state.thread = task.thread
  await refresh('board')
  await progress.waitFor()
  duplicate = true
  await refresh()
  await missing()
  duplicate = false
  access = ['approve']
  await refresh()
  await missing()
  access = rights
  clock = false
  await refresh()
  await missing()
  clock = true
  await refresh()
  await progress.waitFor()
  reason = ''
  await refresh()
  await missing()
  await list.locator('.qs-card').filter({ hasText: task.title }).waitFor()
  assert.equal(await list.locator('.qs-card .qh-progress').count(), 0)
  reason = queue
  await refresh()
  await progress.waitFor()
  offline = true
  await button(list, '重新核对').click()
  await list.getByText(/重新连线后/).waitFor()
  assert.equal(await list.locator('.qh-progress').count(), 0)
  offline = false
  await refresh()
  await progress.waitFor()
  const visibility = (hidden) =>
    p.evaluate((value) => {
      Object.defineProperties(document, {
        hidden: { configurable: true, value },
        visibilityState: { configurable: true, value: value ? 'hidden' : 'visible' },
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visibility(true)
  await missing()
  await visibility(false)
  await progress.waitFor()
  deadline = Date.now() + 1500
  await refresh()
  await progress.waitFor()
  await missing()
  await other.waitFor()
  deadline = until
  await refresh()
  await progress.waitFor()
  revoked = true
  await refresh()
  await missing()
  assert(!(await list.textContent()).includes(task.title))
  assert.deepEqual(forbidden, [])
  console.log(
    '✓ no extra task reads or control writes, stale and ambiguous data hidden, background, expiry and revocation',
  )
}, 'control')
