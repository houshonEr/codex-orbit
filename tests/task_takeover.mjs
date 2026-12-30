// Real board, project and details from an isolated showcase. Replace all
// controller requests with a synthetic phone, two projects and one ticket.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const project = (name) => board.projects.find((p) => p.name === name).id
  const sky = project('星图工作室')
  const sea = project('潮汐观测站')
  const base = await call('control/status', { project: sky })
  const a = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const older = board.tasks.find((t) => t.thread === a.thread && t.number === a.number - 1)
  const b = board.tasks.find((t) => t.project === sea && t.number === 3)
  Object.assign(b, { state: 'interrupted', hasResult: false })
  const rights = ['execute', 'approve', 'interrupt']
  const temporaryUntil = Date.now() + 7200000
  const prior = { temporaryProject: sea, temporaryUntil }
  const until = Date.now() + 86400000
  const writes = []
  const switchRef = 'ab'.repeat(12)
  let ticket = '3a'.repeat(16),
    mode = '',
    active,
    lastSwitch,
    statusReads = 0
  const summary = () => ({
    hub: true,
    projects: [sky, sea].map((project) => ({
      project,
      trusted: project === sky,
      automatic: project === sky,
      enabled: project === sea || active?.project === project,
      canExecute: project === sea,
      parked: project === sea && active === a,
      desktop: active?.project === project,
      activeThread: active?.project === project ? active.thread : '',
      waiting: project === sea ? 1 : 0,
      running: 0,
      queued: 0,
      rev: ticket,
    })),
  })
  const hub = () => ({
    local: false,
    ...prior,
    serverTime: Date.now(),
    devices: [],
    setup: '',
    free: 0,
    activeTask: active?.id || '',
    activeProject: active?.project || sea,
    lastSwitch,
    inbox: [
      {
        project: sea,
        source: 'control',
        kind: 'approval',
        action: 'approve',
        id: 'other',
        task: '',
        created: 0,
      },
    ],
    projects: [a, b]
      .filter((t) => mode !== 'revoked' || t !== a)
      .map((t) => ({
        project: t.project,
        mode: t === b ? 'temporary' : active === a ? 'active' : 'trusted',
        until:
          t === b
            ? temporaryUntil
            : mode === 'expired'
              ? Date.now() - 1
              : mode === 'expiring'
                ? Date.now() + 1200
                : until,
        rights: mode === 'limited' ? ['approve'] : rights,
        ticket,
        switchRef,
        reason: mode === 'busy' ? '此项目仍有控制任务或队列。' : '',
        tasks: [
          {
            task: t.id,
            state: mode === 'changed' ? 'interrupted' : t.state,
            current: active === t,
            approval: false,
            selectable: active !== t && !['busy', 'terminal'].includes(mode),
          },
        ],
      })),
  })
  const status = () => ({
    ...base,
    ...prior,
    local: false,
    project: active.project,
    enabled: true,
    rights,
    channel: 'original-' + active.project,
    device: '',
    devices: [],
    rev: ticket,
    until: active === a ? until : temporaryUntil,
    resumed: active === a,
    trust: active === a ? { project: sky, id: 'rule', rights, until, device: '' } : null,
    pick: {
      phase: 'ready',
      target: active.id,
      tasks: [],
      ticket: '',
      fromTask: active.id,
      fromProject: active.project,
    },
    desktop: {
      state: active === a ? 'ready' : 'paused',
      task: active.id,
      token: 'desktop',
      mobile: true,
      supported: true,
      selectable: true,
      condition: 'locked',
      lockReady: true,
      lockAccess: true,
      capabilities: active === a ? ['steer', 'suspend'] : ['recover'],
    },
  })
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const detail = dialog('任务详情')
  const review = dialog('确认接管任务')
  const locate = dialog('定位已中断的任务')
  const warning = dialog('核对本轮')
  const go = (root) => root.locator('.command-target')
  const nav = (name) => button(page.locator('.mobile-nav'), name).click()
  async function show(p = page) {
    await p.locator('.stretch').filter({ hasText: a.title }).first().click()
    await p.getByRole('dialog', { name: '任务详情' }).locator('.command-continue').waitFor()
  }
  async function capture(label) {
    await inspect(page)
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('.command-target,.turn-actions,.detail-scroll,.ct-sheet button')]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_360_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_360_SHOTS + '/target' + label + '360.webp')
  }
  for (const p of [pc, page]) {
    await show(p)
    assert.equal(await go(p).count(), 0)
    await button(p, '关闭任务详情').click()
    await inspect(p)
  }
  await page.route('**/api/board*', (route) => route.fulfill({ json: board }))
  await page.route('**/api/control/**', (route) => {
    const req = route.request()
    const op = req.url().split('/api/control/')[1]
    const fields = req.postDataJSON()
    const send = (json) => route.fulfill({ json })
    if (op === 'summary') return send(summary())
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      return mode === 'offline' ? route.abort() : send(hub())
    }
    if (op === 'status') {
      statusReads++
      assert.equal(fields.project, active?.project)
      return send(status())
    }
    writes.push({ op, fields })
    if (op !== 'trust/switch') return route.abort()
    active = [a, b].find((t) => t.id === fields.task)
    assert.deepEqual(fields, { project: active.project, task: active.id, ticket, confirm: true })
    lastSwitch = { project: active.project, task: active.id, ref: switchRef, received: Date.now() }
    ticket = '56'.repeat(16)
    return mode === 'lost' ? route.abort() : send(status())
  })
  await page.reload()
  await show()
  await button(detail, '电脑任务 · 查看控制方式').waitFor()
  await go(detail).scrollIntoViewIfNeeded()
  await capture('detail')
  await detail.getByRole('button', { name: /同一对话/ }).click()
  await detail.locator('.thread-list button').filter({ hasText: older.title }).click()
  await detail.locator('.command-continue').waitFor()
  assert.equal(await go(detail).count(), 0)
  await button(detail, '关闭任务详情').click()
  await nav('项目')
  await page.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
  await page.locator('.turn-select').filter({ hasText: a.title }).click()
  const actions = page.locator('.turn-actions')
  await go(actions).scrollIntoViewIfNeeded()
  await capture('desk')
  await page.setViewportSize({ width: 320, height: 690 })
  await go(actions).scrollIntoViewIfNeeded()
  await capture()
  await go(actions).click()
  await review.getByText(a.title, { exact: true }).waitFor()
  await review.getByText(/保留原临时授权/).waitFor()
  await capture()
  await button(review, '返回').click()
  await review.waitFor({ state: 'detached' })
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.deepEqual(writes, [])
  assert.equal(statusReads, 0)
  await page.setViewportSize({ width: 390, height: 940 })
  async function fromHome() {
    await nav('总览')
    await show()
    await go(detail).click()
    await page.waitForURL((u) => !u.hash)
    assert.equal(new URL(page.url()).search, '')
  }
  for (const [key, text] of Object.entries({
    changed: /原轮次/,
    revoked: /权限/,
    expired: /权限/,
    limited: /权限/,
    terminal: /共享终端/,
    busy: /队列/,
    offline: /重新连线/,
  })) {
    mode = key
    await fromHome()
    await warning.getByRole('alert').filter({ hasText: text }).waitFor()
    assert.equal(await review.count(), 0)
    if (mode === 'busy') await capture('blocked')
    await button(warning, '返回任务台').click()
  }
  mode = 'expiring'
  await fromHome()
  await button(review, '确认接管').waitFor()
  await review.getByRole('alert').filter({ hasText: /变化/ }).waitFor()
  assert.equal(await button(review, '确认接管').count(), 0)
  await button(review, '返回').click()
  mode = ''
  await fromHome()
  await button(review, '确认接管').waitFor()
  await capture('review')
  ticket = '45'.repeat(16)
  await review.getByRole('alert').filter({ hasText: /变化/ }).waitFor()
  assert.equal(await button(review, '确认接管').count(), 0)
  await button(review, '返回').click()
  assert.deepEqual(writes, [])
  assert.equal(statusReads, 0)
  await fromHome()
  await button(review, '确认接管').click()
  await page.getByRole('heading', { name: a.title, exact: true }).first().waitFor()
  assert.equal(writes.length, 1)
  // Re-enter directly from the active console. The previous choice and
  // approval do not reopen or bleed through into this second request.
  await button(page, '查看进度').click()
  await button(detail, '控制当前任务').waitFor()
  await go(detail).click()
  await warning.getByText(/本轮已在接管中/).waitFor()
  await button(warning, '返回任务台').click()
  assert.equal(writes.length, 1)
  await nav('项目')
  await page.locator('.project-card').filter({ hasText: '潮汐观测站' }).locator('.stretch').click()
  await page.locator('.turn-select').filter({ hasText: b.title }).click()
  await button(actions, '继续原对话').waitFor()
  await page.locator('.theme-btn').click()
  await page.setViewportSize({ width: 1180, height: 920 })
  await go(actions).scrollIntoViewIfNeeded()
  await capture()
  await page.setViewportSize({ width: 390, height: 940 })
  await go(actions).click()
  await locate.getByText(/只定位原对话/).waitFor()
  await locate.getByText(/沿用原临时授权/).waitFor()
  await capture('paused')
  mode = 'lost'
  await button(locate, '确认定位').click()
  await locate.locator('.sr-check[data-state=received]').waitFor()
  assert.equal(await button(locate, '确认定位').count(), 0)
  await capture('receipt')
  await button(locate, '重新核对').click()
  await button(locate, '查看控制').click()
  await page.getByRole('heading', { name: b.title, exact: true }).first().waitFor()
  assert.deepEqual(
    writes.map((w) => [w.op, w.fields.task]),
    [
      ['trust/switch', a.id],
      ['trust/switch', b.id],
    ],
  )
  assert.equal(await page.locator('dialog[open]').count(), 0)
  console.log(
    '✓ exact turn from detail, project and console, no fallback or implicit action, expired or occupied, original lease and lost receipt',
  )
}, 'control')
