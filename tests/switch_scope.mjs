// The switcher is read-only here. No command is delivered to a desktop.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const peer = { ...sea, id: sea.id + '-peer' }
  const denied = { ...sea, id: 'no-access', name: '未经授权的项目' }
  const expired = { ...sky, id: 'expired', name: '授权已到期' }
  const projects = [sky, sea, museum, peer, denied, expired]
  const base = await call('control/status', { project: sky.id })
  const current = board.tasks.find((t) => t.project === sky.id && t.state === 'running')
  const now = Date.now()
  const until = now + 3600000
  const rights = ['execute', 'interrupt', 'approve']
  const turn = (p, number, title, state = 'running') => ({
    ...current,
    id: 'sample-turn-' + number,
    thread: 'sample-thread-' + number,
    project: p.id,
    number,
    title,
    state,
    updated: now - number * 10000,
    cover: null,
    step: '核对标注的显示位置。',
  })
  const target = turn(sea, 2, '核对图例与海平面刻度')
  const paused = turn(sea, 3, '核对历史潮位图', 'interrupted')
  const another = turn(peer, 4, '复查东海岸站点记录')
  const held = turn(sea, 5, '查看潮汐表的出版注释')
  const tasks = [
    current,
    target,
    paused,
    another,
    held,
    turn(museum, 6, '整理展厅藏品索引'),
    turn(denied, 7, '不可见的任务'),
    turn(expired, 8, '过期的任务'),
    { ...turn(sea, 9, '已归档的任务'), archived: true },
  ]
  let revoke = false,
    offline = false,
    reverse = false,
    missingTicket = false
  const writes = []
  const hub = () => ({
    local: false,
    devices: [],
    setup: '',
    free: 0,
    activeProject: sky.id,
    activeTask: current.id,
    temporaryProject: museum.id,
    temporaryUntil: until,
    serverTime: Date.now(),
    projects: (reverse ? [...projects].reverse() : projects)
      .filter((p) => !revoke || p !== peer)
      .map((p) => ({
        project: p.id,
        mode: p === sky ? 'active' : p === museum ? 'temporary' : p === denied ? 'blocked' : 'trusted',
        rights,
        ticket: p === museum || (p === peer && missingTicket) ? '' : 'sample-ticket',
        until: p === expired ? now - 1000 : until,
        reason: p === museum ? '此项目仍有控制任务或队列。' : '',
        tasks: tasks
          .filter((t) => t.project === p.id)
          .map((t) => ({
            task: t.id,
            state: t.state,
            approval: false,
            current: t === current,
            selectable: t !== current && t !== held && p !== museum,
          })),
      })),
  })
  await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks, projects } }))
  await page.route('**/api/control/**', (r) => {
    const op = r.request().url().split('/api/control/')[1]
    const data = r.request().postDataJSON()
    const send = (json) => r.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: projects.slice(0, 4).map((p) => ({
          project: p.id,
          hub: true,
          enabled: p === sky || p === museum,
          trusted: p !== museum,
          parked: p === museum,
          desktop: p === sky,
          queued: 0,
          running: 1,
          waiting: 0,
          rev: current.id,
        })),
      })
    if (op === 'hub') {
      assert.deepEqual(data, {})
      return offline ? r.abort() : send(hub())
    }
    if (op === 'status')
      return send({
        ...base,
        local: false,
        project: data.project,
        serverTime: Date.now(),
        channel: 'sample',
        rev: current.id,
        until,
        rights,
        enabled: true,
        resumed: true,
        devices: [],
        device: '',
        temporaryProject: museum.id,
        temporaryUntil: until,
        trust: { project: sky.id, id: 'example', until, rights, device: '' },
        desktop: {
          task: current.id,
          state: 'ready',
          token: 'selected',
          mobile: true,
          supported: true,
          selectable: true,
          condition: 'locked',
          lockReady: true,
          lockAccess: true,
          capabilities: ['steer'],
        },
        pick: null,
      })
    writes.push(op)
    return r.abort()
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: Object.assign(new EventTarget(), { type: 'wifi' }),
    })
  })
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  await page.locator('.hb-current').click()
  const list = page.getByRole('dialog', { name: '跨项目切换', exact: true })
  const overview = list.getByRole('button', { name: /^项目概览/ })
  const group = list.getByRole('group', { name: '按授权项目查看任务' })
  const tile = (name) => group.getByRole('button').filter({ hasText: name })
  const scope = list.getByLabel('筛选切换项目')
  const search = list.getByLabel('搜索可接管任务')
  const clear = button(list, '清除项目筛选')
  const first = '同名 1 · ' + sea.name
  const second = '同名 2 · ' + sea.name
  const refresh = () => button(list, '重新核对').click()
  async function check(width, height, shot) {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await list.locator('.popup-body').evaluate((el) => {
      el.scrollTop = 0
    })
    await inspect(page)
    const overflow = await list.evaluate((el) =>
      [...el.querySelectorAll('.qs-scope,.qs-scope *,.qs-tools,.qs-switch,.qs-identity')]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
    assert.deepEqual(overflow, [], width + ' px ' + JSON.stringify(overflow))
    for (const hidden of [
      denied.name,
      expired.name,
      'sample-ticket',
      sea.id,
      museum.id,
      peer.id,
      '不可见的任务',
      '过期的任务',
      '已归档的任务',
    ]) {
      assert.ok(!(await list.innerText()).includes(hidden))
    }
    assert.deepEqual(writes, [])
    if (shot && process.env.ORBIT_880_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_880_SHOTS + '/scope' + shot + '880.webp')
  }

  await button(page, '跨项目切换').click()
  await overview.waitFor()
  assert.equal(await overview.getAttribute('aria-expanded'), 'false')
  assert.match(await overview.textContent(), /项目概览 · 4.*可切换 3 · 暂不可接管 2/)
  await overview.press('Enter')
  await page.keyboard.press('Tab')
  assert.ok(await tile(sky.name).evaluate((el) => el === document.activeElement))
  assert.equal(await group.getByRole('button').count(), 4)
  assert.match(await tile(sky.name).textContent(), /当前接管.*暂无其他任务/)
  assert.match(await tile(museum.name).textContent(), /临时控制已保留.*暂不可接管 1/)
  assert.match(await tile(first).textContent(), /可切换 2.*暂不可接管 1/)
  assert.match(await tile(second).textContent(), /可切换 1/)
  await page.evaluate(() => document.activeElement?.blur())
  for (const width of [320, 360, 390, 391, 430, 568, 610, 618, 700]) await check(width, 760)
  await check(844, 390)
  await check(1440, 1060, 'wide')
  await check(390, 960, 'phone')
  await tile(first).press('Space')
  assert.ok(await overview.evaluate((el) => el === document.activeElement))
  assert.equal(await scope.inputValue(), sea.id)
  assert.equal(await list.locator('.qs-card').count(), 2)
  assert.equal(await list.getByText(another.title).count(), 0)
  await search.fill('核对')
  await button(list, '已中断').click()
  await overview.click()
  assert.equal(await tile(first).getAttribute('aria-pressed'), 'true')
  assert.match(await tile(first).textContent(), /可切换 1/)
  assert.match(await tile(second).textContent(), /没有匹配任务/)
  await clear.press('Enter')
  assert.equal(await scope.inputValue(), '')
  assert.equal(await search.inputValue(), '核对')
  assert.equal(await button(list, '已中断').getAttribute('aria-pressed'), 'true')
  await list.locator('.qs-card .hp-pin').click()
  await search.clear()
  await button(list, '全部').click()
  await button(list, '仅看固定').click()
  await overview.click()
  assert.match(await tile(first).textContent(), /可切换 1/)
  assert.match(await tile(second).textContent(), /没有匹配任务/)
  await button(list, '仅看固定').click()
  await tile(second).click()
  await list.getByText(another.title, { exact: true }).waitFor()
  assert.equal(await scope.inputValue(), peer.id)
  await list.locator('.qs-row').click()
  const review = page.getByRole('dialog', { name: '确认接管任务' })
  await review.getByText(another.title, { exact: true }).waitFor()
  await button(review, '返回').click()
  assert.equal(await scope.inputValue(), peer.id)
  await overview.click()
  missingTicket = reverse = true
  await refresh()
  await tile(second).getByText('暂不可接管 1').waitFor()
  assert.equal(await list.locator('.qs-row').count(), 0)
  assert.equal(await tile(second).getAttribute('aria-pressed'), 'true')
  assert.equal(await tile(first).getAttribute('aria-pressed'), 'false')
  revoke = true
  await refresh()
  await list.getByText('该项目已不在当前授权范围').waitFor()
  assert.equal(await tile(second).count(), 0)
  assert.equal(await tile(first).getAttribute('aria-pressed'), 'false')
  assert.equal(await list.locator('.qs-row').count(), 0)
  await check(320, 740)
  offline = true
  await refresh()
  await list.getByText(/重新连线后才能/).waitFor()
  assert.equal(await list.locator('.qs-scope').count(), 0)
  offline = false
  await refresh()
  await list.getByText('该项目已不在当前授权范围').waitFor()
  await scope.selectOption(museum.id)
  assert.equal(await scope.inputValue(), museum.id)
  await list.getByText('整理展厅藏品索引').waitFor()
  assert.equal(await list.locator('.qs-row').count(), 0)
  await button(list, '返回控制').click()
  await page.locator('.theme-btn').click()
  revoke = missingTicket = false
  await button(page, '跨项目切换').click()
  assert.equal(await scope.inputValue(), '')
  await scope.selectOption(sea.id)
  await overview.click()
  await check(320, 680)
  await check(390, 960, 'night')
  await tile(first).click()
  assert.equal(await scope.inputValue(), '')
  // The overview counts every candidate, even beyond the first page of
  // tasks. A project with a long name must remain reachable in a long list.
  const extra = Array.from({ length: 16 }, (_, i) => ({
    ...sea,
    id: 'extra-project-' + i,
    name: '沿岸气象记录 ' + i,
  }))
  const distant = extra.at(-1)
  distant.name = '南极站气象观测记录与气压图核对' + 'sample'.repeat(8)
  projects.push(...extra)
  for (let i = 10; i < 28; i++) tasks.push(turn(distant, i, '观测报告 ' + i))
  await overview.click()
  await tile(distant.name).getByText('可切换 18').waitFor()
  await check(320, 720)
  await tile(distant.name).click()
  assert.equal(await scope.inputValue(), distant.id)
  assert.equal(await list.locator('.qs-card').count(), 16)
  await button(list, '显示更多任务').click()
  assert.equal(await list.locator('.qs-card').count(), 18)
  await clear.click()
  await button(list, '返回控制').click()
  assert.equal(await page.getByLabel('切换控制项目').inputValue(), sky.id)
  assert.deepEqual(writes, [])
  console.log(
    '✓ Scope counts, retained control, namesakes, filter-only selection, revocation, offline and 320–1440 px',
  )
}, 'control')
