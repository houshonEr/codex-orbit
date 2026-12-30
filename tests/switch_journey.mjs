// Browser, both HTTP listeners, grants, queue and desktop selection run together.
// Only the disposable app's Codex, private network and windows are doubles.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call, advance }) => {
  const page = await phone()
  const board = await call('board')
  const [a, b, c] = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) => {
    const project = board.projects.find((p) => p.name === name)
    return board.tasks.find((t) => t.project === project.id && t.state === 'running')
  })
  const pc = (op, body = {}) => call('control/' + op, body)
  const source = new URL(page.url()).origin
  assert.match(source, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(!source.endsWith(':43127'))
  const read = async (op, data = {}) => {
    const response = await page.request.post(source + '/api/control/' + op, {
      headers: { 'X-Orbit': '1', 'X-Orbit-View': board.view },
      data,
    })
    assert.equal(response.status(), 200, op)
    return response.json()
  }
  const hub = await pc('hub')
  const device = hub.devices[0].id
  const grant = { device, confirm: true }
  await pc('trust/batch', {
    ...grant,
    projects: [b.project, c.project],
    ticket: hub.setup,
    days: 30,
    rights: ['execute'],
  })
  const rights = ['execute', 'interrupt']
  const project = a.project
  await pc('enable', { ...grant, project, minutes: 30, rights })
  const { until, channel } = await pc('status', { project })
  const act = (op, fields) => pc(op, { project, channel, nonce: randomUUID().replaceAll('-', ''), ...fields })
  for (const op of ['desktop/allow', 'desktop/locked']) await act(op, { ...grant, allowed: true, until })
  await act('pause', { paused: true })
  const initial = await read('status', { project })
  assert.ok(initial.channel && initial.enabled && initial.paused)
  assert.deepEqual(initial.rights, rights)
  assert.deepEqual(initial.jobs, [])
  const writes = []
  page.on('request', (req) => {
    const op = req.url().split('/api/control/')[1]
    if (op && !['summary', 'hub', 'status'].includes(op)) writes.push(op)
  })
  const click = (name) => button(page, name).click()
  const review = page.getByRole('dialog', { name: '确认接管任务' })
  const list = page.getByRole('dialog', { name: '跨项目切换' })
  const projectSelect = page.getByLabel('切换控制项目')
  const banner = (state) => page.locator('.kp-banner[data-state=' + state + ']')
  const prompt = '确认星图图例的字号与阅读距离'
  const expiries = new Map()
  let jobs = initial.jobs
  async function check(active) {
    for (const data of [await pc('hub'), await read('hub')]) {
      assert.equal(data.temporaryProject, a.project)
      assert.equal(data.temporaryUntil, until)
      assert.equal(data.activeProject, active?.project ?? a.project)
      assert.equal(data.activeTask, active?.id ?? '')
      const turns = data.projects.flatMap((p) => p.tasks)
      assert.deepEqual(
        turns.filter((t) => t.current).map((t) => t.task),
        active ? [active.id] : [],
      )
      assert.deepEqual(
        turns
          .filter((t) => t.state === 'running')
          .map((t) => t.task)
          .sort(),
        [a.id, b.id, c.id].sort(),
      )
    }
    for (const t of [a, b, c]) {
      const status = await read('status', { project: t.project })
      if (t === a) {
        assert.ok(status.enabled && status.paused && status.channel === initial.channel)
        assert.equal(status.parked, !!active && active !== a)
        assert.equal(status.until, until)
        assert.deepEqual(status.rights, rights)
        assert.deepEqual(status.jobs, jobs)
        assert.ok(status.desktop.lockAccess && status.desktop.selectable)
      } else {
        assert.equal(status.enabled, t === active)
        assert.deepEqual(status.trust.rights, ['execute'])
        // The confirmation id rotates on resume, the policy and its deadline do not.
        assert.equal(status.trust.project, t.project)
        if (!expiries.has(t)) expiries.set(t, status.trust.until)
        assert.equal(status.trust.until, expiries.get(t))
        assert.deepEqual(status.jobs, [])
      }
      if (t === active) {
        assert.equal(status.desktop.task, t.id)
        assert.equal(status.desktop.state, 'ready')
        assert.ok(status.desktop.lockReady && status.desktop.mobile)
      } else assert.equal(status.desktop.state, 'off')
    }
    if (active) {
      const selections = writes.filter((op) => op === 'trust/switch').length
      await advance('bound ' + selections + ' ' + active.id)
    }
  }
  async function shot(name, width, height) {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await page.evaluate(() => {
      window.scrollTo(0, 0)
      document.querySelector('dialog[open] .popup-body')?.scrollTo(0, 0)
    })
    await inspect(page)
    if (process.env.ORBIT_JOURNEY_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_JOURNEY_SHOTS + '/journey' + name + '920.webp')
  }
  async function take(target, fromHub = false) {
    const before = writes.length
    if (fromHub) await click('接管任务 · ' + target.title)
    else {
      await click('跨项目切换')
      await list.locator('.qs-card').filter({ hasText: target.title }).locator('.qs-row').click()
    }
    await review.getByText(target.title, { exact: true }).waitFor()
    if (target === b && !jobs.length) await shot('phone', 390, 810)
    if (target === a && !fromHub) {
      await review.getByText(/沿用原临时授权/).waitFor()
      await shot('return', 390, 810)
    }
    assert.equal(writes.length, before)
    await click('确认接管')
    await page
      .locator('.dt-card')
      .filter({ hasText: target.title })
      .getByRole('button', { name: '追加指令' })
      .waitFor()
    assert.equal(await projectSelect.inputValue(), target.project)
    assert.deepEqual(writes.slice(before), ['trust/switch'])
    await check(target)
  }

  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  await banner('current').waitFor()
  await check()
  // A paused, empty queue does not prevent explicitly selecting A's original desktop turn.
  await take(a, true)
  await take(b)
  await take(c)
  await take(a)
  await click('断开接管')
  await click('确认断开')
  await button(page, '新建任务').waitFor()
  await advance('released')
  await check()

  // Once work is queued, A may be viewed but cannot become the desktop target.
  await click('新建任务')
  await page.getByLabel('任务要求').fill(prompt)
  await click('加入队列')
  await click('确认加入队列')
  await page.locator('[data-queued]').filter({ hasText: prompt }).waitFor()
  jobs = (await read('status', { project })).jobs
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].state, 'queued')
  await check()
  await take(b)
  await click('全项目任务台')
  await banner('retained').waitFor()
  await shot('wide', 1440, 1190)
  await page.locator('.hb-current').click()
  await take(c)
  await click('跨项目切换')
  await list.getByRole('button', { name: /^项目概览/ }).click()
  await list
    .getByRole('group', { name: '按授权项目查看任务' })
    .getByRole('button', { name: /星图工作室/ })
    .click()
  await list
    .locator('.qs-held')
    .filter({ hasText: a.title })
    .getByText(/仍有控制任务或队列/)
    .waitFor()
  assert.equal(await list.locator('.qs-row').count(), 0)
  await click('返回控制')
  await page.setViewportSize({ width: 390, height: 920 })
  await page.locator('.theme-btn').click()
  await click('全项目任务台')
  await banner('retained').waitFor()
  await shot('night', 390, 1024)
  await click('查看临时控制')
  await banner('parked').waitFor()
  await page.locator('[data-queued]').filter({ hasText: prompt }).waitFor()
  assert.equal(await projectSelect.inputValue(), a.project)
  await check(c)
  await click('全项目任务台')
  await page.locator('.hb-current').click()
  await click('结束本次接管')
  await click('确认结束')
  await button(page, '确认结束').waitFor({ state: 'detached' })
  await advance('released')
  await check()
  await click('全项目任务台')
  await banner('current').waitFor()
  assert.equal(await page.locator('.hb-current').count(), 0)
  assert.deepEqual(writes, [
    'trust/switch',
    'trust/switch',
    'trust/switch',
    'trust/switch',
    'desktop/disconnect',
    'preview',
    'send',
    'trust/switch',
    'trust/switch',
    'trust/end',
  ])
  console.log(
    '✓ Real loopback A→B→C→A, retained grant, locked windows, paused queue, read-only return and release',
  )
}, 'journey')
