// Synthetic loopback only. Opening an inspection is never consent to a switch.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const source = board.tasks.find((t) => t.state === 'running')
  const names = [
    '星图工作室',
    '潮汐观测站',
    '微型博物馆',
    '轨迹模拟器',
    '数据图表集',
    '网页实验室',
    '视频剪辑台',
  ]
  const projects = names.map(
    (name, i) => board.projects.find((p) => p.name === name) ?? { name, id: String(i).repeat(24) },
  )
  const [sky, sea, museum, orbit, chart, web, video] = projects.map((p) => p.id)
  const add = (project, n, title, state = 'running') => ({
    ...source,
    id: 'turn-' + n,
    thread: 'thread-' + n,
    project,
    title,
    state,
  })
  const a = add(sky, 1, '优化星图的移动端阅读体验')
  const tasks = [
    a,
    add(sea, 2, '校对潮位曲线分段'),
    add(sea, 3, '核对近岸浮标位置', 'interrupted'),
    add(museum, 4, '整理展签索引'),
    add(orbit, 5, '核对轨道参数', 'interrupted'),
    add(chart, 6, '整理气象数据'),
  ]
  const writes = []
  const token = 'demo-never-rendered'
  const base = Date.now()
  const all = ['execute', 'interrupt', 'approve']
  let revoked = '',
    offline = false,
    expired = '',
    deadline = 0,
    ticket = true,
    locked = true,
    current = true,
    blocked = false
  const hub = (local) => {
    const serverTime = Date.now()
    const until = base + 3600000
    return {
      local,
      serverTime,
      activeProject: sky,
      activeTask: a.id,
      devices: local ? [{ id: token, name: '演示手机', os: 'iOS' }] : [],
      setup: '',
      free: 3,
      inbox: [],
      temporaryProject: museum,
      temporaryUntil: until,
      readiness: {
        installed: true,
        listener: true,
        lockAccess: true,
        selectable: true,
        desktop: {
          mobile: true,
          state: blocked ? 'blocked' : 'ready',
          condition: blocked ? 'draft' : 'locked',
          lockReady: locked && !blocked,
          capabilities: blocked ? [] : ['steer', 'suspend'],
        },
      },
      projects: projects
        .filter(({ id }) => id !== revoked)
        .map(({ id }) => {
          const canSelect = !local && ticket && [sea, orbit].includes(id)
          return {
            project: id,
            mode:
              id === sky ? 'active' : id === museum ? 'temporary' : id === video ? 'available' : 'trusted',
            until:
              id === video
                ? 0
                : id === expired
                  ? serverTime - 1
                  : id === sea && deadline
                    ? deadline
                    : [museum, sky].includes(id)
                      ? until
                      : base + 30 * 86400000,
            rights: id === video ? [] : all,
            reason: id === museum ? '此项目仍有控制任务或队列。' : '',
            ticket: canSelect ? token : '',
            tasks: tasks
              .filter((t) => t.project === id)
              .map((t) => ({
                task: t.id,
                state: t.state,
                current: current && t === a,
                approval: false,
                selectable: canSelect,
              })),
          }
        }),
    }
  }
  const row = (page, id) =>
    page.locator('.rm-row').filter({ hasText: projects.find((p) => p.id === id).name })
  const tab = (page, kind) => page.locator('.rm-filter[data-kind=' + kind + ']')
  const verify = async (page, id, state) => assert.equal(await row(page, id).getAttribute('data-kind'), state)
  const reload = async (page = mobile) => {
    const response = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(page, '重新检查').click()
    await response
    await page
      .locator('.rd-page button:disabled')
      .filter({ hasText: '重新检查' })
      .waitFor({ state: 'hidden' })
  }
  const shot = async (page, width, height, label = '') => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    await inspect(page)
    const panel = page.locator('.rd-page')
    assert(!(await panel.textContent()).includes(token))
    assert.deepEqual(
      await panel.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.rm-panel,.rm-filter,.rm-list,.rm-row,.rm-project,.rm-kind,.rd-summary,.rd-grid',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_MATRIX_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_MATRIX_SHOTS + '/matrix' + label + '380.webp')
  }
  async function enter(page, local) {
    await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, projects, tasks } }))
    await page.route('**/api/control/**', (r) => {
      const request = r.request()
      const op = request.url().split('/api/control/')[1]
      if (op === 'summary')
        return r.fulfill({ json: { hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } } })
      if (op === 'status') return r.fallback()
      if (op === 'hub') {
        assert.deepEqual(request.postDataJSON(), {})
        return offline && !local ? r.abort() : r.fulfill({ json: hub(local) })
      }
      writes.push(op)
      return r.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '接管检查').click()
    await row(page, sky).waitFor()
    await verify(page, sky, 'live')
    await verify(page, sea, 'choose')
    await verify(page, museum, 'busy')
    await verify(page, web, 'empty')
    assert.equal(await tab(page, 'all').locator('b').innerText(), local ? '7' : '6')
    assert.equal(await tab(page, 'choose').locator('b').innerText(), local ? '3' : '2')
  }
  await enter(pc, true)
  await verify(pc, video, 'setup')
  assert.match(await row(pc, sea).innerText(), /待手机核对/)
  assert(!/已核实|已就绪/.test(await row(pc, sea).innerText()))
  for (const width of [768, 1024, 1280]) await shot(pc, width, 950)
  await shot(pc, 1440, 942, 'wide')
  await tab(pc, 'setup').click()
  assert.equal(await pc.locator('.rm-row').count(), 1)
  await row(pc, video).click()
  await pc.locator('.rd-summary[data-state=setup]').waitFor()
  await button(pc, '返回项目概览').click()
  assert.equal(await tab(pc, 'setup').getAttribute('aria-pressed'), 'true')

  await enter(mobile, false)
  const panel = mobile.locator('.rd-page')
  assert(!(await panel.textContent()).includes(names[6]))
  await verify(mobile, chart, 'blocked')
  for (const width of [320, 360, 430, 768]) await shot(mobile, width, 844)
  await shot(mobile, 390, 1088, 'phone')
  await tab(mobile, 'choose').click()
  assert.equal(await mobile.locator('.rm-row').count(), 2)
  assert.equal(await mobile.locator('.rd-summary').isVisible(), false)
  assert.match(await row(mobile, orbit).innerText(), /另行确认恢复/)
  await shot(mobile, 390, 801, 'choice')
  await row(mobile, sea).click()
  const select = mobile.getByLabel('切换检查项目')
  assert.equal(await select.inputValue(), sea)
  assert.match(await mobile.locator('.rd-window').innerText(), /均未核实/)
  await button(mobile, '返回项目概览').click()
  assert.equal(await tab(mobile, 'choose').getAttribute('aria-pressed'), 'true')
  await tab(mobile, 'all').click()
  await mobile.locator('.theme-btn').click()
  await shot(mobile, 390, 1088, 'night')
  await row(mobile, sky).click()
  await shot(mobile, 390, 1190, 'detail')
  await button(mobile, '返回项目概览').click()
  locked = false
  await reload()
  await verify(mobile, sky, 'blocked')
  locked = true
  current = false
  await reload()
  await verify(mobile, sky, 'blocked')
  assert(!/窗口已就绪|原对话已核实/.test(await panel.innerText()))
  current = true
  blocked = true
  ticket = false
  await reload()
  await verify(mobile, sea, 'blocked')
  await verify(mobile, sky, 'blocked')
  assert.match(await row(mobile, sky).innerText(), /草稿/)
  await tab(mobile, 'choose').click()
  await mobile.locator('.rm-none').waitFor()
  ticket = true
  blocked = false
  await reload()
  await row(mobile, sea).click()
  revoked = sea
  await reload()
  await mobile
    .locator('.rd-summary')
    .getByText(/原项目已不在当前授权范围/)
    .waitFor()
  assert(!(await panel.textContent()).includes(names[1]))
  await button(mobile, '返回项目概览').click()
  await tab(mobile, 'all').click()
  expired = orbit
  await reload()
  assert(!(await panel.textContent()).includes(names[3]))
  revoked = ''
  deadline = Date.now() + 950
  await reload()
  await mobile.locator('.rd-offline').waitFor({ timeout: 2000 })
  assert.equal(await mobile.locator('.rm-row,.rd-summary').count(), 0)
  deadline = 0
  expired = ''
  await reload()
  await row(mobile, sea).waitFor()
  offline = true
  await button(mobile, '重新检查').click()
  await mobile.locator('.rd-offline').getByText('连接中断').waitFor()
  assert.equal(await mobile.locator('.rm-panel,.rd-summary').count(), 0)
  const offlineText = await panel.innerText()
  assert(!names.some((name) => offlineText.includes(name)))
  await shot(mobile, 390, 844, 'offline')
  offline = false
  await reload()
  await row(mobile, museum).click()
  await button(mobile, '定位到任务台').click()
  assert.equal(await mobile.getByLabel('筛选任务项目').inputValue(), museum)
  assert.deepEqual(writes, [])
  console.log(
    '✓ readiness overview and details, scoped counts, lock verification, expiry, revocation, offline, zero writes',
  )
}, 'control')
