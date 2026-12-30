// Two isolated projects and a third view with no current desktop. All operations
// use the disposable fixture or the intercepted hub below.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const base = await call('control/status', { project: sky })
  const live = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const turn = (project, number, title, step, state = 'running') => ({
    ...live,
    project,
    number,
    title,
    step,
    state,
    id: 'demo-turn-' + number,
    thread: 'thread-' + number,
  })
  const a = turn(sky, 2, '校准观测星图', '正在核对图例色彩。')
  const b = turn(sea, 4, '绘制潮汐周期曲线', '正在统一昼夜标尺的刻度。')
  const c = turn(sea, 6, '校对月相和涨潮时间', '已核对潮位记录，待检查月相图例。', 'interrupted')
  const d = turn(sky, 8, '复核星空图注', '正在检查星座名称。')
  const e = turn(museum, 5, '检查展品索引', '正在补齐展品编号。')
  const turns = [a, b, c, d, e]
  const boardTurns = [...turns]
  const ticket = '1'.repeat(32)
  // Use an independent server clock. Never infer the new approval deadline
  // from the phone's wall clock or conflate it with the trust expiry.
  const now = Date.UTC(2026, 11, 29, 6, 30)
  const temporary = now + 2 * 3600_000,
    lease = now + 8 * 3600_000,
    trust = now + 30 * 86400_000
  const original = ['execute', 'approve'],
    remembered = ['execute', 'interrupt']
  let current = a,
    tempRights = original,
    seaRights = remembered,
    hidden = '',
    retained = true
  const writes = []
  function hub() {
    return {
      local: false,
      serverTime: now,
      activeProject: current?.project ?? '',
      activeTask: current?.id ?? '',
      devices: [],
      setup: '',
      free: 0,
      temporaryProject: retained ? sky : '',
      temporaryUntil: retained ? temporary : 0,
      projects: [sky, sea, museum]
        .filter((p) => p !== hidden && (retained || p !== sky))
        .map((project) => {
          const active = project === current?.project
          const temp = project === sky
          const trustedRights = project === sea ? seaRights : temp ? remembered : ['execute']
          return {
            project,
            mode: temp ? 'temporary' : active ? 'active' : 'trusted',
            rights: temp ? tempRights : trustedRights,
            until: temp ? temporary : active ? lease : trust,
            trustedUntil: trust,
            trustedRights,
            ticket,
            reason: '',
            tasks: turns
              .filter((t) => t.project === project)
              .map((t) => ({
                task: t.id,
                state: t.state,
                current: t === current,
                selectable: t !== current,
                approval: false,
              })),
          }
        }),
    }
  }
  function status() {
    return {
      ...base,
      local: false,
      project: sea,
      enabled: true,
      rights: seaRights,
      temporaryProject: sky,
      temporaryUntil: temporary,
      serverTime: now,
      until: lease,
      devices: [],
      device: '',
      resumed: true,
      channel: 'sample',
      rev: '1',
      trust: { project: sea, rights: seaRights, until: trust, id: 'demo', device: '' },
      desktop: {
        task: b.id,
        state: 'ready',
        token: 'demo',
        mobile: true,
        supported: true,
        selectable: true,
        condition: 'locked',
        lockReady: true,
        lockAccess: true,
        capabilities: ['steer', 'suspend'],
      },
    }
  }
  await page.addInitScript(() => {
    if (navigator.connection)
      Object.defineProperty(navigator, 'connection', {
        value: Object.assign(new EventTarget(), { effectiveType: '4g' }),
        configurable: true,
      })
  })
  await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks: boardTurns } }))
  await page.route('**/api/control/**', (r) => {
    const op = r.request().url().split('/api/control/')[1]
    const send = (json) => r.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: hub().projects.map((m) => ({
          project: m.project,
          enabled: m.mode !== 'trusted',
          trusted: true,
          desktop: m.project === current?.project,
          parked: m.project === sky && current === b,
          temporaryUntil: temporary,
          activeThread: current?.thread ?? '',
          rev: '1',
          running: 1,
          queued: 0,
          waiting: 0,
        })),
      })
    if (op === 'hub') return send(hub())
    if (op === 'status') return send(status())
    writes.push({ op, fields: r.request().postDataJSON() })
    if (op !== 'trust/switch') return r.abort()
    current = b
    return send(status())
  })
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  const modal = page.getByRole('dialog', { name: /^(确认接管任务|定位已中断的任务)$/ })
  const card = modal.getByRole('region', { name: '本次可用权限', exact: true })
  const chosen = modal.getByRole('button', { name: /^确认(接管|定位)$/ })
  const stale = modal.getByRole('alert')
  const quick = page.getByRole('dialog', { name: '跨项目切换', exact: true })
  const openQuick = () => button(page, '跨项目切换').click()
  const nextRead = () => page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  async function choose(t, fromList = false) {
    const entry = fromList
      ? quick.locator('.qs-card').filter({ hasText: t.title }).locator('.qs-row')
      : page.locator('.hb-card').filter({ hasText: t.title }).locator('.hb-entry')
    await entry.first().press('Enter')
    await modal.getByText(t.title, { exact: true }).waitFor()
    await card.waitFor()
  }
  async function check(labels, deadline, kind) {
    assert.deepEqual(await card.locator('dt').allTextContents(), [
      '选取 · 追加 · 恢复',
      '暂停本轮',
      '单次审批',
    ])
    assert.deepEqual(await card.locator('dd').allTextContents(), labels)
    assert.equal(await card.locator('.xr-head span').innerText(), kind)
    assert.equal(await card.locator('time').getAttribute('datetime'), new Date(deadline).toISOString())
    assert.equal(await card.getByRole('button').count(), 0)
    assert.equal(await chosen.count(), 1)
    assert.deepEqual(writes, [])
  }
  async function layout(width, height, name) {
    await page.setViewportSize({ width, height })
    await inspect(page)
    assert.deepEqual(
      await modal.evaluate((root) =>
        [
          ...root.querySelectorAll(
            '.popup-body,.xr-effects,.xr-target,.xr-card,.xr-head,dd,dt,.ct-actions,.xr-limit',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className || el.tagName),
      ),
      [],
    )
    assert(await chosen.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 1))
    if (height >= 840)
      assert(
        await card.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <= el.closest('.popup-body').getBoundingClientRect().bottom + 1,
        ),
      )
    if (name && process.env.ORBIT_500_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_500_SHOTS + '/rights' + name + '500.webp')
  }
  async function invalid() {
    await stale.filter({ hasText: /任务或授权已变化/ }).waitFor()
    assert.equal(await card.count(), 0)
    assert.equal(await chosen.count(), 0)
    assert.deepEqual(writes, [])
  }
  const back = () => button(modal, '返回').click()
  // Only the board sees the successor. The original row, ticket, permissions
  // and independently polled hub remain unchanged through confirmation.
  async function supersede(t) {
    boardTurns.unshift({ ...t, id: t.id + '-next', number: t.number + 1, state: 'running' })
    await invalid()
    await back()
  }
  await choose(b)
  await check(['可用', '新增可用', '不再可用'], trust, '长期信任')
  await card.getByText(/最长 8 小时/).waitFor()
  await modal.getByText(/保留原临时授权/).waitFor()
  await layout(390, 865, 'change')
  await layout(320, 650)
  await layout(844, 390, 'land')
  // Reordering is not a permission change. Dropping a right invalidates the
  // open confirmation even if both the offer ticket and target are unchanged.
  seaRights = [...remembered].reverse()
  await nextRead()
  await check(['可用', '新增可用', '不再可用'], trust, '长期信任')
  seaRights = ['execute']
  await invalid()
  seaRights = remembered
  await nextRead()
  await invalid()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 895 })
  await choose(d)
  await check(['可用', '未授权', '可用'], temporary, '临时控制')
  await card.getByText(/仅沿用临时控制权限/).waitFor()
  assert.equal(await modal.locator('.kp-note').count(), 0)
  await layout(390, 840, 'same')
  await supersede(d)
  await choose(b)
  // A source change alone invalidates the old comparison.
  tempRights = ['execute']
  await invalid()
  tempRights = original
  await nextRead()
  await invalid()
  await back()
  await choose(b)
  await check(['可用', '新增可用', '不再可用'], trust, '长期信任')
  await chosen.press('Enter')
  await page.locator('.dt-card').getByText(b.title, { exact: true }).waitFor()
  assert.deepEqual(writes.splice(0), [
    { op: 'trust/switch', fields: { task: b.id, project: sea, ticket, confirm: true } },
  ])
  await page.locator('.theme-btn').click()
  await openQuick()
  await choose(a, true)
  await check(['可用', '不再可用', '新增可用'], temporary, '临时控制')
  await modal.getByText(/沿用原临时授权/).waitFor()
  await layout(390, 930, 'return')
  await layout(1440, 960)
  await back()
  await choose(c, true)
  await modal.getByText(/不会恢复执行/).waitFor()
  await check(['可用', '可用', '未授权'], lease, '长期信任 · 沿用接管')
  await layout(390, 955, 'pause')
  await supersede(c)
  await choose(e, true)
  await check(['可用', '不再可用', '未授权'], trust, '长期信任')
  // Source scopes must invalidate the stale review even for a non-temporary grant.
  seaRights = ['execute', 'interrupt', 'approve']
  await invalid()
  await back()
  await choose(e, true)
  await check(['可用', '不再可用', '不再可用'], trust, '长期信任')
  hidden = museum
  await invalid()
  await back()
  await button(quick, '返回控制').click()
  hidden = ''
  retained = false
  current = undefined
  await button(page, '全项目任务台').click()
  await choose(e)
  await check(['可用', '未授权', '未授权'], trust, '长期信任')
  assert.deepEqual(writes, [])
  console.log(
    '✓ effective switch rights only, change in either direction, temporary and resumed deadlines, stale same-ticket review, no implicit grants, keyboard and 320–1440 px',
  )
}, 'control')
