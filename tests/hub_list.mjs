// A private loopback fixture with synthetic identities. Never touch real desktop tasks.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone(),
    board = await call('board')
  const names = ['星图工作室', '潮汐观测站', '微型博物馆']
  const projects = names.map((name) => board.projects.find((p) => p.name === name).id)
  const [sky, sea, museum] = projects
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const baseline = await call('control/status', { project: sky })
  const start = Date.now()
  const sample = (project, n, title, step, minute, state = 'running') => ({
    ...source,
    id: 'demo-list-' + minute,
    thread: 'demo-thread-' + minute,
    project,
    number: n,
    title,
    state,
    step,
    cover: null,
    updated: start - 60000 * minute,
    brief: { completed: (minute % 4) + 1, total: 5, focus: step, stage: '执行中' },
  })
  const tide = sample(sea, 4, '核对潮汐图夜间标尺', '对齐潮高刻度，复核月相注释', 1)
  const exhibit = sample(museum, 7, '整理展厅藏品索引', '核查展签编号与缩略图顺序', 2)
  const star = sample(sky, 3, '调整暗色星图的图例', '已核对暗色背景，等待检查标注', 3, 'interrupted')
  const waiting = sample(sea, 9, '汇总沿岸观测周报', '对照七日潮高趋势与观测时间', 4)
  const long = sample(
    sky,
    128,
    '逐项核对南北两片星空的观测记录与参考图，生成适合手机和大屏阅读的完整季节变化图例' + 'A'.repeat(80),
    '核验说明与图例顺序' + 'B'.repeat(120),
    15,
  )
  const missing = sample(museum, 14, '处理展品年代不明的记录', '核对归档批次', 16)
  missing.brief = undefined
  long.brief = { ...long.brief, completed: 999, total: 1000 }
  const turns = [
    tide,
    exhibit,
    star,
    waiting,
    sample(museum, 1, '重排导览页的章节顺序', '完成序言，正在校对索引', 5),
    sample(sky, 12, '更新观测地点清单', '对齐时区和地理坐标', 6),
    sample(sea, 8, '回看盐度数据缺口', '读取观测日志，核对遗漏日期', 7, 'interrupted'),
    sample(sky, 2, '制作北斗星轨示意图', '正在标注方位', 8),
    sample(museum, 6, '检查新增展品的详情卡片', '核对藏品来源与入馆日期', 9),
    sample(sea, 11, '改进潮位表导出', '排查导出表格的空行', 10),
    sample(museum, 2, '修订自然展厅标签', '核对中文与拉丁文名称', 11, 'interrupted'),
    sample(sky, 8, '生成亮星观测简报', '对比上一期简报', 12),
    long,
    missing,
  ]
  const all = [source, ...turns]
  const until = start + 3600000
  const rights = ['execute', 'interrupt', 'approve']
  let current = source,
    offline = false,
    hidden = false,
    old = false,
    rev = 1,
    badMode = false,
    longProject = false
  const ticket = () => rev.toString(16).padStart(32, '0')
  const writes = []
  const hub = (local) => ({
    local,
    serverTime: Date.now(),
    activeProject: current.project,
    activeTask: current.id,
    setup: '',
    free: 0,
    devices: [],
    management: local ? { ticket: '', rules: [] } : undefined,
    inbox:
      current === source
        ? [
            {
              id: 'demo-pending',
              project: sky,
              task: source.id,
              source: 'desktop',
              kind: 'approval',
              action: 'approve',
              created: start,
            },
          ]
        : [],
    readiness: { installed: true, listener: true, selectable: true, lockAccess: true, desktop: null },
    projects: projects
      .filter((id) => !hidden || id !== museum)
      .map((project) => ({
        project,
        rights,
        mode: project === current.project ? 'active' : badMode && project === museum ? 'unknown' : 'trusted',
        until: old && project === museum ? start - 1000 : until,
        ticket: local ? '' : ticket(),
        reason: '',
        tasks: all
          .filter((t) => t.project === project)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === current,
            approval: t === source && t === current,
            selectable: !local && t !== current && t !== exhibit,
          })),
      })),
  })
  const status = (project, local) => ({
    ...baseline,
    project,
    local,
    enabled: project === current.project,
    resumed: project === current.project,
    rights,
    until,
    rev: 'mock-' + rev,
    channel: 'sample',
    serverTime: Date.now(),
    devices: [],
    device: '',
    trust: { project, id: 'demo-trust', rights, device: '', until },
    auto: null,
    pick:
      project === current.project
        ? { phase: 'ready', target: current.id, ticket: '', tasks: [], fromProject: '', fromTask: '' }
        : null,
    desktop:
      project === current.project
        ? {
            task: current.id,
            state: 'ready',
            token: 'active',
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: ['steer', 'suspend'],
          }
        : null,
  })
  const search = (p) => p.getByLabel('搜索全项目任务')
  const order = (p) => p.getByLabel('列表排序')
  const list = (p) => p.locator('.hl-row')
  const row = (p, t) => list(p).filter({ hasText: t.title })
  const sync = async (p) => {
    const response = p.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(p, '同步任务台').click()
    await response
  }
  const enter = async (p, local) => {
    await p.reload()
    if (local) {
      await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(p, '全项目任务台').click()
    } else await p.locator('.mobile-nav .command-nav').click()
    await button(p, '列表视图').waitFor()
  }
  const setup = async (p, local) => {
    await p.route('**/api/board*', async (route) => {
      const headers = route.request().headers()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await route.fetch({ headers })
      if (response.status() !== 200) return route.fallback()
      const value = await response.json()
      return route.fulfill({
        response,
        json: {
          ...value,
          projects: value.projects.map((p) =>
            p.id === museum && longProject ? { ...p, name: names[2] + ' · '.repeat(50) + '展品与图录' } : p,
          ),
          tasks: [
            ...turns,
            ...value.tasks.map((t) =>
              t.id === source.id
                ? {
                    ...t,
                    updated: start - 30 * 60000,
                    brief: { completed: 3, total: 5, focus: '校对手机星图', stage: '等待审批' },
                  }
                : t,
            ),
          ],
        },
      })
    })
    await p.route('**/api/control/**', (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({ hub: true, projects: [], inbox: { approve: 1, answer: 0, join: 0 } })
      if (op === 'hub') {
        assert.deepEqual(fields, {})
        return offline && !local ? route.abort() : send(hub(local))
      }
      if (op === 'status') return send(status(fields.project, local))
      writes.push({ op, fields, local })
      if (local || op !== 'trust/switch') return route.abort()
      current = all.find((t) => t.id === fields.task)
      rev++
      return send(status(fields.project, local))
    })
    await enter(p, local)
    assert.equal(await p.locator('.hb-card').count(), all.length)
    assert.equal(await list(p).count(), 0)
    await button(p, '列表视图').click()
    assert.equal(await p.locator('.hb-card').count(), 0)
    assert.equal(await list(p).count(), all.length)
    assert.equal(await p.locator('.pv-trigger').count(), all.length)
    assert.equal(await p.locator('.hb-entry').count(), all.length)
  }
  const shot = async (p, width, height, label = '', scroll = 'top') => {
    await p.setViewportSize({ width, height })
    if (label) {
      await p.mouse.move(3, 3)
      await search(p).blur()
    }
    if (scroll === 'top') await p.evaluate(() => window.scrollTo(0, 0))
    if (scroll === 'rows')
      await p
        .locator('.hl-tools')
        .evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().y + window.scrollY - 66))
    if (scroll === 'current')
      await p
        .locator('.hb-current')
        .evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().y + window.scrollY - 82))
    await inspect(p)
    const overflow = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.hl-tools,.hl-display,.hl-display button,.hl-order,.hl-rows,.hl-row,.hl-row h2,.hl-row .pv-trigger,.hl-state,.hl-progress,.hl-time,.hl-row button.hb-entry,.hl-row .hp-pin,.hb-tabs',
        ),
      ]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
    assert.deepEqual(overflow, [])
    if (!label || process.env.ORBIT_400_SHOTS !== '1') return
    const dir = '.local/v400'
    await mkdir(dir, { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 94 })
      .toFile(dir + '/' + label + '400.webp')
  }
  await setup(pc, true)
  await setup(mobile, false)
  await shot(pc, 1440, 990, 'listwide')
  await shot(mobile, 390, 898, 'listphone', 'rows')
  assert.equal(await list(pc).first().getAttribute('data-tone'), 'ask')
  assert.equal(await row(pc, tide).locator('.hb-entry').innerText(), '项目控制')
  assert.equal(await row(mobile, missing).locator('progress').count(), 0)
  assert.equal(await row(mobile, tide).locator('progress').getAttribute('value'), '2')
  assert.equal(await row(mobile, long).locator('.hl-progress').innerText(), '99%')
  for (const width of [320, 360, 390, 420, 620, 665, 768, 844]) {
    await shot(mobile, width, width === 844 ? 390 : 830)
  }
  for (const width of [1024, 1200, 1376, 1520]) await shot(pc, width, 920)
  await order(pc).selectOption('project')
  const groups = await list(pc).locator('.hl-project b').allTextContents()
  assert.equal(groups.filter((name, i) => i === 0 || groups[i - 1] !== name).length, 3)
  assert.equal(await pc.locator('.hl-row[data-divider]').count(), 2)
  await shot(pc, 1410, 1056, 'listproject', 'current')
  await order(mobile).selectOption('latest')
  assert.equal(await list(mobile).first().locator('strong').innerText(), tide.title)
  const focused = async (locator) => assert.ok(await locator.evaluate((el) => el === document.activeElement))
  await search(mobile).press('ArrowDown')
  await focused(row(mobile, tide).locator('.hb-entry'))
  await mobile.keyboard.press('ArrowDown')
  await focused(row(mobile, exhibit).locator('.hb-entry'))
  await mobile.keyboard.press('ArrowUp')
  await mobile.keyboard.press('ArrowUp')
  await focused(search(mobile))
  await row(mobile, tide).locator('.pv-trigger').press('ArrowDown')
  await focused(row(mobile, exhibit).locator('.pv-trigger'))
  await mobile.keyboard.press('End')
  await focused(list(mobile).last().locator('.pv-trigger'))
  await mobile.keyboard.press('Home')
  await focused(row(mobile, tide).locator('.pv-trigger'))
  await mobile.keyboard.press('Enter')
  const preview = mobile.getByRole('dialog', { name: '任务速览' })
  await preview.getByText(tide.title, { exact: true }).waitFor()
  await mobile.keyboard.press('ArrowRight')
  await preview.getByText(exhibit.title, { exact: true }).waitFor()
  await button(preview, '定位当前行').click()
  // The dialog first restores its opener. Wait for the requested row's
  // scheduled focus move, which can happen on the next frame in WebKit.
  await row(mobile, exhibit).locator('.pv-trigger:focus').waitFor()
  await focused(row(mobile, exhibit).locator('.pv-trigger'))
  assert.equal(writes.length, 0)

  await row(mobile, tide).locator('.hp-pin').press('ArrowDown')
  await focused(row(mobile, exhibit).locator('.hp-pin'))
  await mobile.keyboard.press('ArrowUp')
  await focused(row(mobile, tide).locator('.hp-pin'))
  await mobile.keyboard.press('Enter')
  await row(mobile, star).locator('.hp-pin').click()
  await button(mobile, '仅看固定').click()
  assert.equal(await list(mobile).count(), 2)
  await shot(mobile, 390, 888, 'listpinned')
  await button(mobile, '已中断').click()
  assert.equal(await list(mobile).count(), 1)
  await search(mobile).fill('第3轮')
  await button(mobile, '卡片视图').click()
  assert.equal(await mobile.locator('.hb-card').count(), 1)
  assert.equal(await list(mobile).count(), 0)
  await button(mobile, '列表视图').click()
  assert.equal(await search(mobile).inputValue(), '第3轮')
  await row(mobile, star).locator('.hb-entry').click()
  await mobile.getByRole('dialog', { name: '定位已中断的任务' }).waitFor()
  await mobile.keyboard.press('Escape')
  assert.equal(writes.length, 0)
  await button(mobile, '全部').click()
  await button(mobile, '仅看固定').click()
  await search(mobile).fill('')
  await mobile.getByLabel('筛选任务项目').selectOption(museum)
  await row(mobile, exhibit).waitFor()
  await shot(mobile, 390, 888, 'listfilter', 'rows')
  await mobile.getByLabel('筛选任务项目').selectOption('')
  await mobile.locator('.theme-btn').click()
  await shot(mobile, 390, 874, 'listnight', 'rows')
  assert.deepEqual(
    await mobile.evaluate(() =>
      Object.fromEntries(
        Object.keys(localStorage)
          .filter((k) => k.startsWith('orbit.hub'))
          .map((k) => [k, JSON.parse(localStorage.getItem(k))]),
      ),
    ),
    { 'orbit.hubView': 'list', 'orbit.hubOrder': 'latest' },
  )
  longProject = true
  await enter(mobile, false)
  assert.equal(await list(mobile).count(), all.length)
  assert.equal(await order(mobile).inputValue(), 'latest')
  assert.equal(await mobile.locator('.hp-shelf').count(), 0)
  await shot(mobile, 320, 580)
  longProject = false
  await row(mobile, exhibit).locator('.pv-trigger').click()
  hidden = true
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await preview.locator('[role=alert]').waitFor()
  assert.doesNotMatch(await preview.textContent(), /整理展厅藏品索引/)
  await mobile.keyboard.press('Escape')
  assert.equal(await row(mobile, exhibit).count(), 0)
  hidden = false
  old = true
  await sync(mobile)
  assert.equal(await row(mobile, exhibit).count(), 0)
  old = false
  badMode = true
  await sync(mobile)
  assert.equal(await row(mobile, exhibit).count(), 0)
  badMode = false
  offline = true
  await button(mobile, '同步任务台').click()
  await mobile.locator('.hs-start').waitFor()
  assert.equal(await list(mobile).count(), 0)
  assert.equal(await mobile.locator('.pv-trigger').count(), 0)
  offline = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await row(mobile, exhibit).waitFor()
  const confirm = mobile.getByRole('dialog', { name: '确认接管任务' })
  await row(mobile, tide).locator('.hb-entry').click()
  rev++
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await confirm.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(confirm, '确认接管').count(), 0)
  await button(confirm, '返回').click()
  assert.equal(writes.length, 0)
  const currentTicket = ticket()
  await row(mobile, tide).locator('.hb-entry').click()
  await button(confirm, '确认接管').click()
  await button(mobile, '追加指令').waitFor()
  assert.deepEqual(writes, [
    {
      op: 'trust/switch',
      fields: { project: tide.project, task: tide.id, ticket: currentTicket, confirm: true },
      local: false,
    },
  ])
  await button(mobile, '全项目任务台').click()
  await row(mobile, tide).waitFor()
  assert.equal(await row(mobile, tide).getAttribute('data-current'), 'true')
  await pc.evaluate(() => {
    localStorage.setItem('orbit.hubView', '"unknown"')
    localStorage.setItem('orbit.hubOrder', '{"id":"not-an-enum"}')
  })
  await enter(pc, true)
  await pc.locator('.hb-card').first().waitFor()
  await button(pc, '列表视图').click()
  assert.equal(await order(pc).inputValue(), 'priority')
  await pc.addInitScript(() => {
    for (const key of ['getItem', 'setItem']) {
      const action = Storage.prototype[key]
      Storage.prototype[key] = function (name, ...args) {
        if (name.startsWith('orbit.hub')) throw new DOMException('Storage unavailable', 'SecurityError')
        return action.call(this, name, ...args)
      }
    }
  })
  await enter(pc, true)
  await pc.locator('.hb-card').first().waitFor()
  await button(pc, '列表视图').click()
  await order(pc).selectOption('project')
  assert.equal(await order(pc).inputValue(), 'project')
  assert.equal(await list(pc).count(), all.length)
  assert.equal(writes.length, 1)
  await Promise.all([pc, mobile].map((p) => p.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ compact task list, sorting, navigation, pins, preview return, expired scope, explicit switch and enum-only preferences',
  )
}, 'control')
