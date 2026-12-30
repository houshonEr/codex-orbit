import assert from 'node:assert/strict'
import { fixture, button, inspect } from './studio110.mjs'

const sheet = (page, name) => page.getByRole('dialog', { name, exact: true })

// A phone with two trusted projects and an independent, retained temporary
// grant. Derive every read from one synthetic focus. Never run a desktop command.
await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const [sky, sea, museum] = projects
  const base = await call('control/status', { project: sky })
  const now = Date.now()
  const a = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const sample = (project, number, title, state = 'running') => ({
    ...a,
    project,
    number,
    title,
    state,
    step:
      project === sea
        ? '已对齐刻度间距，待核对月相注释。'
        : project === museum
          ? '已核对展签编号。'
          : '正在检查图例和导出配色。',
    id: 'sample-' + number,
    thread: 'thread-' + number,
    updated: now - number * 60000,
  })
  const b = sample(sea, 2, '调整潮汐图夜间标尺')
  const c = sample(sea, 3, '核对上弦月潮位注释', 'interrupted')
  const d = sample(sky, 4, '统一星图图例与天区标注')
  const e = sample(sea, 5, '汇总沿岸气象记录')
  const f = sample(sky, 6, '校对北极星附近的经纬线和超长的星表说明文字')
  const held = sample(museum, 7, '整理展厅藏品索引')
  const blocked = sample(sky, 8, '复核轨道注释的标点')
  const archived = { ...sample(sea, 9, '已经归档'), archived: true }
  const turns = [a, b, c, d, e, f, held, blocked, archived]
  const rights = ['execute', 'interrupt', 'approve']
  const trustedUntil = now + 30 * 86400000
  let current = a,
    revision = 1,
    temporaryUntil = now + 7200000,
    offline = false,
    hold = false
  const retained = () => ({ temporaryProject: museum, temporaryUntil, serverTime: Date.now() })
  const ticket = () => revision.toString(16).padStart(32, '0')
  const writes = [],
    expected = []
  const hub = () => ({
    ...retained(),
    local: false,
    devices: [],
    setup: '',
    free: 0,
    activeProject: current.project,
    activeTask: current.id,
    projects: projects.map((project) => ({
      project,
      rights,
      ticket: ticket(),
      reason: project === museum && hold ? '此项目仍有控制任务或队列。' : '',
      mode: project === museum ? 'temporary' : project === current.project ? 'active' : 'trusted',
      until:
        project === museum ? temporaryUntil : project === current.project ? now + 28800000 : trustedUntil,
      tasks: turns
        .filter((t) => t.project === project)
        .map((t) => ({
          task: t.id,
          state: t.state,
          current: t === current,
          approval: false,
          selectable: t !== current && t !== blocked && !(hold && project === museum),
        })),
    })),
  })
  function status(project) {
    const active = project === current.project,
      temp = project === museum
    const paused = current.state === 'interrupted'
    const sameProject = [a, b, d, e, f].filter((t) => t.project === project && t !== current).map((t) => t.id)
    return {
      ...base,
      ...retained(),
      local: false,
      project,
      rights,
      enabled: active || temp,
      parked: temp && !active,
      resumed: active && !temp,
      until: temp ? temporaryUntil : active ? now + 28800000 : 0,
      channel: temp ? 'original' : 'trusted-' + project,
      rev: String(revision),
      device: '',
      devices: [],
      trust: temp ? null : { project, id: 'trust-' + project, rights, until: trustedUntil, device: '' },
      pick: active
        ? {
            phase: 'ready',
            target: current.id,
            tasks: sameProject,
            ticket: sameProject.length ? 'single-project-' + revision : '',
            fromProject: project,
            fromTask: current.id,
          }
        : null,
      desktop: active
        ? {
            state: paused ? 'paused' : 'ready',
            task: current.id,
            token: 'selected',
            mobile: true,
            supported: true,
            selectable: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: paused ? ['recover'] : ['steer', 'suspend'],
          }
        : null,
    }
  }
  await page.route('**/api/board*', (route) =>
    route.fulfill({ json: { ...board, tasks: [...turns.slice(1), ...board.tasks] } }),
  )
  await page.route('**/api/control/**', (route) => {
    const req = route.request(),
      op = req.url().split('/api/control/')[1],
      fields = req.postDataJSON()
    const send = (json) => route.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: projects.map((project) => ({
          project,
          hub: true,
          enabled: project === museum || project === current.project,
          trusted: project !== museum,
          parked: project === museum && current.project !== museum,
          desktop: project === current.project,
          waiting: 0,
          queued: 0,
          running: 1,
          rev: String(revision),
        })),
      })
    if (op === 'status') return send(status(fields.project))
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      return offline ? route.abort() : send(hub())
    }
    writes.push({ op, fields })
    if (op !== 'trust/switch') return route.abort()
    current = turns.find((t) => t.id === fields.task)
    revision++
    return send(status(current.project))
  })
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  await page.locator('.hb-current').click()
  const list = sheet(page, '跨项目切换')
  const recent = list.locator('section[aria-label="最近接管"]')
  const search = list.getByLabel('搜索可接管任务')
  const review = sheet(page, '确认接管任务')
  const paused = sheet(page, '定位已中断的任务')
  const name = (t) =>
    ['选择任务', board.projects.find((p) => p.id === t.project).name, '第 ' + t.number + ' 轮', t.title].join(
      ' · ',
    )
  const entry = (t, root = list) => button(root, name(t))
  const choices = (root) => root.getByRole('button', { name: /^选择任务 · / })
  const unchanged = () => assert.deepEqual(writes, expected)
  async function capture(label) {
    if (process.env.ORBIT_QUICK_SHOTS && label)
      await page.screenshot({
        path: process.env.ORBIT_QUICK_SHOTS + '/' + label + '.png',
        animations: 'disabled',
      })
  }
  async function layout(label) {
    await inspect(page)
    await capture(label)
    assert.deepEqual(
      await list.evaluate((el) =>
        [el, ...el.querySelectorAll('header,footer,.popup-body,section,button')]
          .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 3)
          .map((node) => [node.className, node.clientWidth, node.scrollWidth]),
      ),
      [],
    )
  }
  async function open() {
    await page.locator('section[aria-label="桌面接管"] h3').filter({ hasText: current.title }).waitFor()
    assert.equal(await page.getByLabel('切换控制项目').inputValue(), current.project)
    await button(page, '跨项目切换').click()
    await choices(list).first().waitFor()
    for (const t of [current, blocked, archived]) assert.equal(await entry(t).count(), 0)
    unchanged()
  }
  async function switchTo(t) {
    await entry(t).click()
    const stopped = t.state === 'interrupted'
    const modal = stopped ? paused : review
    await modal.getByText(t.title, { exact: true }).waitFor()
    if (stopped) await modal.getByText(/不会恢复执行/).waitFor()
    if (t === held) await modal.getByText(/沿用原临时授权/).waitFor()
    unchanged()
    expected.push({
      op: 'trust/switch',
      fields: { project: t.project, task: t.id, ticket: ticket(), confirm: true },
    })
    await button(modal, stopped ? '确认定位' : '确认接管').click()
    await modal.waitFor({ state: 'hidden' })
    assert.equal(current, t)
    await open()
  }
  await page.setViewportSize({ width: 320, height: 680 })
  await button(page, '跨项目切换').waitFor()
  await button(page, '切换本项目任务').waitFor()
  assert.equal(await button(page, '切换任务').count(), 0)
  await capture('control320')
  await button(page, '切换本项目任务').click()
  await page.locator('.pk-switch .pk-option').filter({ hasText: d.title }).waitFor()
  assert.equal(await page.locator('.pk-switch .pk-option').filter({ hasText: b.title }).count(), 0)
  await button(page, '收起列表').click()
  await open()
  await layout('list320')
  await button(list, '重新核对').click()
  await search.fill('微型博物馆')
  assert.equal(await choices(list).count(), 1)
  await entry(held).waitFor()
  await search.fill('月潮位')
  await entry(c).waitFor()
  await search.clear()
  await button(list, '已中断').click()
  assert.equal(await choices(list).count(), 1)
  await entry(c).press('Enter')
  await button(paused, '返回').click()
  await button(list, '进行中').click()
  assert.equal(await entry(c).count(), 0)
  await button(list, '全部').click()
  await entry(b).click()
  await button(review, '确认接管').waitFor()
  await capture('confirm320')
  temporaryUntil += 60000
  await review.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(review, '确认接管').count(), 0)
  await button(review, '返回').click()
  await entry(b).click()
  await button(review, '确认接管').waitFor()
  // Drop only hub polling so we can verify the open review stays invalid.
  offline = true
  await review.getByText(/原确认已失效/).waitFor()
  await button(review, '确认接管').waitFor({ state: 'hidden' })
  offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await review.getByText(/任务或授权已变化/).waitFor()
  await button(review, '返回').click()
  await button(list, '返回控制').click()
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 980 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await inspect(page)
    await capture('control' + width)
  }
  await open()
  await layout('list390')
  await search.fill(blocked.title)
  await list.getByText(/请在全项目任务台打开/).waitFor()
  assert.equal(await choices(list).count(), 0)
  assert.equal(await list.getByText(archived.title).count(), 0)
  hold = true
  await search.fill('微型博物馆')
  await button(list, '重新核对').click()
  await list.getByText(/此项目仍有控制任务或队列/).waitFor()
  assert.equal(await choices(list).count(), 0)
  await layout('blocked390')
  hold = false
  await button(list, '重新核对').click()
  await entry(held).waitFor()
  await search.clear()
  unchanged()
  assert.equal(await recent.count(), 0)
  await switchTo(b)
  await entry(a, recent).waitFor()
  await layout('recent390')
  await button(list, '清空最近').click()
  await layout('clear390')
  await button(recent, '取消').click()
  await button(list, '已中断').click()
  await entry(c).click()
  await paused.getByText(/不会恢复执行/).waitFor()
  await capture('interrupted390')
  await button(paused, '返回').click()
  await button(list, '全部').click()
  await page.setViewportSize({ width: 1200, height: 980 })
  await layout('list1200')
  await button(list, '返回控制').click()
  await page.setViewportSize({ width: 390, height: 980 })
  await page.locator('.theme-btn').click()
  await open()
  await layout('night390')
  await entry(c).click()
  await paused.getByText(/不会恢复执行/).waitFor()
  await capture('paused390')
  await button(paused, '返回').click()
  await switchTo(c)
  await entry(b, recent).waitFor()
  await page.setViewportSize({ width: 1366, height: 900 })
  await layout('wide1366')
  for (const t of [d, e, f]) await switchTo(t)
  assert.deepEqual(
    await choices(recent).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
    [e, d, c, b].map(name),
  )
  await switchTo(c)
  await entry(f, recent).waitFor()
  const names = await choices(recent).evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('aria-label')),
  )
  assert.equal(new Set(names).size, names.length)
  await page.setViewportSize({ width: 320, height: 690 })
  await button(list, '清空最近').click()
  await layout('clear320')
  await button(recent, '取消').click()
  await entry(f, recent).waitFor()
  await button(list, '清空最近').click()
  await button(page, '确认清空').click()
  await recent.waitFor({ state: 'detached' })
  for (const t of [a, b, d, e, f, held]) await entry(t).waitFor()
  await switchTo(held)
  await button(list, '返回控制').click()
  await button(page, '全项目任务台').click()
  await page.locator('.kp-banner[data-state=current]').waitFor()
  unchanged()
  console.log('✓ in-page switch, read-only filtering, offline and expiry, recent turns and original grant')
}, 'control')
