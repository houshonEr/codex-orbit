// All identities, grants and desktop turns are generated in the loopback fixture.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const [sky, sea, museum] = projects.map((p) => p.id)
  const status = await call('control/status', { project: sky })
  const now = Date.now(),
    until = now + 3600000
  const first = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const turn = (project, number, title, state = 'running') => ({
    ...first,
    id: 'pin-task-' + number,
    thread: 'pin-thread-' + number,
    number,
    project,
    title,
    state,
    step: '已完成首轮复核，正在检查排版。',
    cover: null,
    updated: now - number * 60000,
  })
  const b = turn(sea, 2, '调整潮汐图的夜间标尺')
  const c = turn(sea, 3, '核查潮位表月相注释', 'interrupted')
  const d = turn(museum, 4, '整理展厅藏品索引')
  const e = turn(sky, 5, '复核北斗星图中的方位标记')
  const f = turn(museum, 7, '制作展品介绍和移动端导览卡片')
  const long = turn(
    sea,
    8,
    '对照上月采集的各站点潮汐变化数据，逐项核实潮高异常的原因并撰写观测周报' + 'Z'.repeat(82),
  )
  const tasks = [first, b, c, d, e, f, long]
  const outside = { id: 'view-only', name: '仅可查看的项目' }
  const rights = ['execute', 'interrupt', 'approve']
  let current = first,
    revision = 1,
    revoked = '',
    blocked = '',
    offline = false,
    expired = '',
    unknown = ''
  const writes = []
  const ticket = () => revision.toString(16).padStart(32, '0')
  const hub = () => ({
    local: false,
    activeProject: current.project,
    activeTask: current.id,
    devices: [],
    setup: '',
    free: 0,
    serverTime: Date.now(),
    projects: projects
      .filter((p) => p.id !== revoked)
      .map(({ id: project }) => ({
        project,
        rights,
        ticket: ticket(),
        mode: project === unknown ? 'unknown' : project === current.project ? 'active' : 'trusted',
        until: project === expired ? now - 10 : until,
        reason: project === blocked ? '此项目仍有控制任务或队列。' : '',
        tasks: tasks
          .filter((t) => t.project === project && t.state !== 'done')
          .map((t) => ({
            task: t.id,
            current: t === current,
            approval: false,
            state: t.state,
            selectable: t !== current && project !== blocked,
          })),
      })),
  })
  const live = () => ({
    ...status,
    enabled: true,
    local: false,
    resumed: true,
    project: current.project,
    devices: [],
    device: '',
    channel: 'grant-' + current.project,
    rev: String(revision),
    serverTime: Date.now(),
    until,
    rights,
    trust: { project: current.project, id: 'sample', rights, until, device: '' },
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
      token: 'sample',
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
    r.fulfill({ json: { ...board, projects: [...projects, outside], tasks } }),
  )
  await page.route('**/api/control/**', (r) => {
    const request = r.request(),
      op = request.url().split('/api/control/')[1],
      fields = request.postDataJSON()
    const send = (json) => r.fulfill({ json })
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
          rev: String(revision),
        })),
      })
    if (op === 'status') return send(live())
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      return offline ? r.abort() : send(hub())
    }
    writes.push({ op, fields })
    if (op !== 'trust/switch') return r.abort()
    current = tasks.find((t) => t.id === fields.task)
    revision++
    return send(live())
  })
  const list = page.getByRole('dialog', { name: '跨项目切换' })
  const modal = page.getByRole('dialog', { name: '确认接管任务' })
  const preview = page.getByRole('dialog', { name: '任务速览' })
  const choice = list.getByLabel('筛选切换项目')
  const only = button(list, '仅看固定')
  const query = list.getByLabel('搜索可接管任务')
  const section = list.locator('section[aria-label="已固定"]')
  const card = (t) => list.locator('.qs-card,.qs-held,.qs-from').filter({ hasText: t.title })
  const pin = (t) => card(t).locator('.hp-pin')
  const select = (t) => card(t).locator('.qs-row')
  const pinned = async (t) => assert.equal(await pin(t).getAttribute('aria-pressed'), 'true')
  const row = (t) => page.locator('.hb-card').filter({ hasText: t.title })
  const hubPin = (t) => row(t).locator('.hp-pin')
  const enter = async () => {
    await page.reload()
    await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.hb-current').waitFor()
  }
  const open = async () => {
    await button(page, '跨项目切换').click()
    await choice.waitFor()
  }
  const refresh = async () => {
    const next = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(list, '重新核对').click()
    await next
  }
  const shot = async (width, height, tag = '', dashboard = false) => {
    await page.setViewportSize({ width, height })
    await page.mouse.move(1, 1)
    if (dashboard) await page.evaluate(() => window.scrollTo(0, 0))
    else
      await list.locator('.popup-body').evaluate((el) => {
        el.scrollTop = 0
      })
    await inspect(page)
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.qs-switch,.qs-card,.qs-from,.qs-meta,.qs-only,.qs-tools,.qs-tools .ct-choice,.qs-tabs,.qs-head,.qs-pin,.qs-identity,.qs-held,.qs-switch button,.popup-body',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
    )
    assert.deepEqual(overflow, [])
    if (!tag || process.env.ORBIT_430_SHOTS !== '1') return
    const dir = '.local/v430'
    await mkdir(dir, { recursive: true })
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(dir + '/' + tag + '430.webp')
  }
  // Keep the simulated link stable until the explicit network change below.
  await page.addInitScript(() => {
    const link = Object.assign(new EventTarget(), { effectiveType: '4g' })
    Object.defineProperty(navigator, 'connection', { value: link, configurable: true })
  })
  await enter()
  await hubPin(b).click()
  await hubPin(c).click()
  await page.locator('.hb-current').click()
  await open()
  assert.deepEqual(await choice.locator('option').allTextContents(), [
    '全部项目',
    ...projects.map((p) => p.name),
  ])
  await pinned(b)
  await pinned(c)
  assert.equal(await section.locator('.qs-row').count(), 2)
  assert.equal(await select(first).count(), 0)
  await shot(390, 902, 'pinquick')
  await shot(912, 1002, 'pinwide')
  for (const width of [320, 350, 360, 375, 428, 620, 844]) await shot(width, width === 844 ? 390 : 740)
  await shot(390, 844)
  await only.click()
  await choice.selectOption(sea)
  await button(list, '已中断').click()
  await query.fill('第 3 轮')
  await query.blur()
  assert.equal(await list.locator('.qs-row').count(), 1)
  await shot(390, 758, 'pinscope')
  await card(c).locator('.qs-peek').press('Enter')
  await preview.getByText(c.title, { exact: true }).waitFor()
  assert.ok(await button(preview, '下一项任务').isDisabled())
  await page.keyboard.press('Escape')
  assert.equal(await choice.inputValue(), sea)
  await select(c).click()
  await button(page.getByRole('dialog', { name: '定位已中断的任务' }), '返回').click()
  assert.equal(await only.getAttribute('aria-pressed'), 'true')
  await choice.selectOption(museum)
  await button(list, '清除筛选').click()
  assert.equal(await only.getAttribute('aria-pressed'), 'false')
  assert.equal(await query.inputValue(), '')
  assert.equal(await choice.inputValue(), '')
  await pin(d).press('Enter')
  await pinned(d)
  assert.ok(await pin(d).evaluate((el) => el === document.activeElement))
  await pin(first).click()
  assert.ok(await pin(e).isDisabled())
  assert.equal(await list.locator('.hp-pin[aria-pressed=true]').count(), 4)
  await button(list, '返回控制').click()
  await button(page, '全项目任务台').click()
  await page.locator('.hp-shelf').waitFor()
  assert.equal(await page.locator('.hp-open').count(), 4)
  assert.ok(await hubPin(e).isDisabled())
  await shot(390, 930, 'pinback', true)
  await page.locator('.hp-cell[data-current=true] .hp-open').click()
  await open()
  assert.deepEqual(writes, [])
  const original = ticket()
  await select(b).click()
  await button(modal, '确认接管').click()
  await modal.waitFor({ state: 'hidden' })
  await open()
  const expected = [
    { op: 'trust/switch', fields: { project: sea, task: b.id, ticket: original, confirm: true } },
  ]
  assert.deepEqual(writes, expected)
  assert.equal(await card(first).count(), 1)
  assert.equal(await select(b).count(), 0)
  await pinned(b)
  await pinned(first)
  first.messages += 3
  first.files += 2
  first.updated = Date.now()
  first.rev = 'changed'
  await section.locator('.qs-delta').getByText('消息 +3').waitFor()
  await card(first).getByText('最近接管', { exact: true }).waitFor()
  await pin(c).click()
  await pin(d).click()
  await shot(320, 692)
  await shot(390, 809, 'pinrecent')
  await pin(first).click()
  await list.locator('section[aria-label="最近接管"] .qs-delta').waitFor()
  await pin(first).click()
  assert.equal(await card(first).count(), 1)
  await button(list, '清空最近').click()
  await shot(320, 680)
  await button(list, '确认清空').click()
  assert.equal(await list.locator('.qs-delta').count(), 0)
  await pinned(first)
  await pin(d).click()
  blocked = museum
  await refresh()
  await section.locator('.qs-held').waitFor()
  assert.equal(await select(d).count(), 0)
  assert.equal(await card(d).locator('.qs-peek').count(), 0)
  await button(list, '返回控制').click()
  await page.locator('.theme-btn').click()
  await open()
  await only.click()
  await card(d).getByText('暂不可接管', { exact: true }).waitFor()
  await shot(320, 692)
  await shot(390, 845, 'pindark')
  await only.click()
  blocked = ''
  await refresh()
  await select(d).waitFor()
  await choice.selectOption(museum)
  revoked = museum
  await refresh()
  await list.getByText('该项目已不在当前授权范围').waitFor()
  assert.equal(await list.locator('.qs-card,.qs-held').count(), 0)
  assert.doesNotMatch(await list.textContent(), /微型博物馆|展厅藏品索引|仅可查看的项目/)
  await button(list, '清除筛选').click()
  revoked = ''
  await refresh()
  await select(d).waitFor()
  assert.equal(await pin(d).getAttribute('aria-pressed'), 'false')
  expired = museum
  await refresh()
  await select(d).waitFor({ state: 'hidden' })
  assert.equal(await choice.locator('option').filter({ hasText: '微型博物馆' }).count(), 0)
  expired = ''
  await refresh()
  await select(d).waitFor()
  unknown = museum
  await refresh()
  await select(d).waitFor({ state: 'hidden' })
  assert.equal(await choice.locator('option').filter({ hasText: '微型博物馆' }).count(), 0)
  unknown = ''
  await refresh()
  await select(d).waitFor()
  assert.equal(await pin(d).getAttribute('aria-pressed'), 'false')
  await pin(d).click()
  await select(d).click()
  await button(modal, '确认接管').waitFor()
  // Losing the link invalidates the review, not the still-identical pin.
  await page.evaluate(() => {
    navigator.connection.effectiveType = '3g'
    navigator.connection.dispatchEvent(new Event('change'))
  })
  await modal.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(modal, '确认接管').count(), 0)
  await button(modal, '返回').click()
  await pinned(d)
  await select(d).click()
  await button(modal, '确认接管').waitFor()
  // A reused task ID with unchanged project and round must not inherit a pin
  // or carry forward a review made on a different conversation.
  // A network change can also invalidate the review. Wait for the board
  // containing this specific replacement before checking the pin.
  const replaced = page.waitForResponse(async (reply) => {
    if (new URL(reply.url()).pathname !== '/api/board' || !reply.ok()) return false
    const update = await reply.json()
    return update.tasks.some((t) => t.id === d.id && t.thread === 'changed-thread' && t.rev === 'new-thread')
  })
  d.thread = 'changed-thread'
  d.updated = Date.now()
  d.rev = 'new-thread'
  await replaced
  await modal.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(modal, '确认接管').count(), 0)
  await button(modal, '返回').click()
  await card(d).locator('.hp-pin[aria-pressed="false"]').waitFor()
  assert.equal(await pin(d).getAttribute('aria-pressed'), 'false')
  await pin(d).click()
  d.state = 'done'
  await refresh()
  await card(d).waitFor({ state: 'hidden' })
  offline = true
  await button(list, '重新核对').click()
  await list.getByText(/重新连线后才能选择/).waitFor()
  assert.equal(await list.locator('.hp-pin,.qs-row').count(), 0)
  assert.equal(await choice.count(), 0)
  offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await pinned(first)
  await pinned(b)
  assert.deepEqual(writes, expected)
  assert.deepEqual(
    await page.evaluate(() =>
      [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((k) => /pin/i.test(k))),
    ),
    [],
  )
  await enter()
  assert.equal(await page.locator('.hp-shelf').count(), 0)
  await page.locator('.hb-current').click()
  await open()
  assert.ok(await only.isDisabled())
  assert.equal(await list.locator('.hp-pin[aria-pressed=true]').count(), 0)
  assert.deepEqual(writes, expected)
  console.log(
    '✓ Shared turn pins, scoped cross-project search, keyboard, recent deltas, permission loss, identity change, reconnect and exactly one confirmed switch',
  )
}, 'control')
