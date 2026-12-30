// Matching visible labels must never alter the selected turn, grant, or ticket.
// The only successful switch is an explicit confirmation against a local fixture.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const live = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const base = await call('control/status', { project: sky })
  const now = Date.UTC(2026, 11, 30, 7)
  const early = Date.UTC(2026, 11, 30, 5, 11, 8)
  const late = Date.UTC(2026, 11, 30, 6, 23, 42)
  const rights = ['execute', 'approve', 'interrupt']
  const until = now + 3600000 * 5
  const ticket = '6'.repeat(32)
  const title = '校准沿岸观测站的昼夜配色'
  const turn = (id, overrides = {}) => ({
    ...live,
    project: sky,
    title,
    number: 7,
    id: 'private-task-' + id,
    thread: 'private-thread-' + id,
    started: late,
    updated: late + 120000,
    messages: 5,
    commands: 4,
    files: 3,
    imageCount: 1,
    step: 'D:/private-workspace/sample',
    summary: ticket,
    ...overrides,
  })
  const a = turn('a', { started: early, step: '校验白天模式下的指示灯配色' })
  const b = turn('b')
  const c = turn('c', {
    project: sea,
    title: title + '。',
    state: 'interrupted',
    messages: 12,
    commands: 6,
    files: 9,
    updated: late + 600000,
  })
  const d = turn('d', { project: sea, title: '修订日落时刻', step: '调整日落刻度' })
  const e = turn('e', { title: '校准 沿岸 观测站的昼夜配色' })
  const f = turn('f', { title: title + '（印刷稿）', started: late + 183 })
  const g = turn('g', { title: title + ' D:/private-workspace/sample' })
  const h = turn('h', { title: title + '…', updated: late + 120062 })
  const blocked = turn('blocked', { project: sea, title: d.title })
  const hidden = turn('hidden', { project: sea, title: d.title, step: 'unavailable' })
  const rows = [a, b, c, d, e, f, g, h, blocked]
  let current = a,
    revoked = '',
    showSource = true,
    peer = false
  const writes = []
  const hub = () => ({
    local: false,
    devices: [],
    setup: '',
    free: 0,
    serverTime: now,
    activeProject: current.project,
    activeTask: current.id,
    projects: [sky, sea]
      .filter((id) => id !== revoked)
      .map((project) => ({
        project,
        mode: project === current.project ? 'active' : 'trusted',
        rights,
        until,
        ticket,
        reason: '',
        tasks: rows
          .filter((t) => t.project === project && (showSource || t !== current))
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === current,
            approval: false,
            selectable: t !== current && (t !== blocked || peer),
          })),
      })),
  })
  function status() {
    return {
      ...base,
      local: false,
      project: current.project,
      enabled: true,
      serverTime: now,
      until,
      rights,
      devices: [],
      device: '',
      channel: 'private-channel',
      rev: 'stable',
      resumed: true,
      trust: { project: current.project, rights, until, id: 'private-trust', device: '' },
      desktop: {
        task: current.id,
        state: 'ready',
        token: 'private-token',
        mobile: true,
        selectable: true,
        supported: true,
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
  await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks: [...rows, hidden] } }))
  await page.route('**/api/control/**', (r) => {
    const req = r.request()
    const op = req.url().split('/api/control/')[1]
    const send = (json) => r.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: hub().projects.map((m) => ({
          project: m.project,
          enabled: m.mode === 'active',
          trusted: true,
          desktop: m.mode === 'active',
          activeThread: m.mode === 'active' ? current.thread : '',
          waiting: 0,
          running: 1,
          queued: 0,
          rev: '1',
        })),
      })
    if (op === 'hub') return send(hub())
    if (op === 'status') return send(status())
    writes.push({ op, body: req.postDataJSON() })
    if (op !== 'trust/switch') return r.abort()
    current = b
    return send(status())
  })
  const review = page.getByRole('dialog', { name: /^(确认接管任务|定位已中断的任务)$/ })
  const quick = page.getByRole('dialog', { name: '跨项目切换' })
  const card = review.getByRole('region', { name: '接管对象核对' })
  const original = card.getByRole('group', { name: '当前接管' })
  const destination = card.getByRole('group', { name: '本次目标' })
  const confirm = review.getByRole('button', { name: /^确认(接管|定位)$/ })
  const back = () => button(review, '返回').click()
  const hubChoice = (t) => button(page, '接管任务 · ' + t.title).first()
  const project = (t) => board.projects.find((p) => p.id === t.project).name
  const choose = (t) =>
    button(quick, '选择任务 · ' + project(t) + ' · 第 ' + t.number + ' 轮 · ' + t.title).first()
  const read = () => page.waitForResponse((r) => r.url().endsWith('/control/hub'))
  async function verify(t, hasSource = true) {
    await card.waitFor()
    await card.getByText(/返回速览/).waitFor()
    assert.equal(await original.count(), +hasSource)
    for (const [group, row] of [...(hasSource ? [[original, current]] : []), [destination, t]]) {
      assert((await group.innerText()).includes(project(row) + ' · 第 ' + row.number + ' 轮'))
      assert.equal(await group.locator('em').innerText(), row.state === 'running' ? '进行中' : '已中断')
    }
    const markup = await review.innerHTML()
    for (const id of [ticket, sky, sea, 'private-', 'unavailable', ...rows.map((t) => t.id)])
      assert(!markup.includes(id))
    assert.equal(await card.getByRole('button').count(), 0)
    assert.equal(await confirm.count(), 1)
    await review.getByRole('region', { name: '本次可用权限' }).waitFor()
  }
  async function layout(width, height, label = '') {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await review.locator('.popup-body').evaluate((el) => (el.scrollTop = 0))
    await inspect(page)
    assert.deepEqual(
      await review.evaluate((el) =>
        [
          ...el.querySelectorAll(
            '.popup-body,.xr-target,.si-check,.si-row,.si-row > div,.xr-card,.ct-actions',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.className),
      ),
      [],
    )
    assert(await confirm.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 1))
    if (height >= 840)
      assert(
        await card.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <= el.closest('.popup-body').getBoundingClientRect().bottom + 1,
        ),
      )
    if (label && process.env.ORBIT_680_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_680_SHOTS + '/identity' + label + '680.webp')
  }
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  // Blocked or merely present on the board is not enough to infer a collision.
  await hubChoice(d).press('Enter')
  await review.locator('.pk-selected').getByText(d.title, { exact: true }).waitFor()
  assert.equal(await card.count(), 0)
  await back()
  peer = true
  await read()
  await hubChoice(d).press('Enter')
  await verify(d)
  revoked = sea
  await review.getByRole('alert').waitFor()
  assert.equal(await card.count(), 0)
  assert.equal(await confirm.count(), 0)
  await back()
  peer = false
  revoked = ''
  await read()
  await hubChoice(b).press('Enter')
  await verify(b)
  assert.equal(await original.locator('time').innerText(), '2026/12/30 13:11:08')
  assert.equal(await destination.locator('time').innerText(), '2026/12/30 14:23:42')
  await layout(390, 912, 'phone')
  await layout(320, 680)
  await layout(844, 390)
  await layout(1440, 970, 'wide')
  assert.deepEqual(writes, [])
  await confirm.press('Enter')
  await page.locator('.dt-card').waitFor()
  assert.deepEqual(writes.splice(0), [
    { op: 'trust/switch', body: { project: sky, task: b.id, ticket, confirm: true } },
  ])
  await page.setViewportSize({ width: 390, height: 955 })
  await page.locator('.theme-btn').click()
  await button(page, '跨项目切换').click()
  await choose(c).press('Enter')
  await verify(c)
  await review.getByText(/不会恢复执行/).waitFor()
  await original.getByText(/5 条进展/).waitFor()
  await destination.getByText(/12 条进展/).waitFor()
  await layout(390, 1000, 'paused')
  await layout(320, 740)
  await back()
  await choose(e).click()
  await verify(e)
  await card.getByText(/无法区分时请勿确认/).waitFor()
  await layout(320, 890, 'equal')
  await back()
  await choose(f).click()
  await verify(f)
  await destination.getByText(/14:23:42\.183/).waitFor()
  await back()
  await choose(g).click()
  await verify(g)
  await destination.getByText('标题已省略').waitFor()
  await back()
  await choose(h).click()
  await verify(h)
  await destination.getByText(/14:25:42\.062/).waitFor()
  assert.equal(await card.getByText(/无法区分时请勿确认/).count(), 0)
  await back()
  showSource = false
  await read()
  await choose(f).press('Enter')
  await verify(f, false)
  await back()
  await button(quick, '返回控制').click()
  assert.deepEqual(writes, [])
  console.log(
    '✓ source and destination timing, indistinguishable labels, visible peers only, cancelled and revoked confirmations, precise handoff in hub and quick switch',
  )
}, 'control')
