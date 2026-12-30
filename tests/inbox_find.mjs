// Simulated inbox only. No approval text, tokens or drafts are available
// through the hub. One intercepted desktop receipt exercises InboxNext.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const base = board.tasks.find((t) => t.state === 'running')
  const initial = await call('control/status', { project: base.project })
  const a = 'studio-a',
    b = 'studio-b',
    c = 'log'
  const projects = [
    { id: b, name: '海岸图册' },
    { id: a, name: '海岸图册' },
    { id: c, name: '远航日志' },
  ]
  const one = '同名 1 · 海岸图册',
    two = '同名 2 · 海岸图册'
  const title = '调整 Atlas 图例'
  const secret = '只在核对页出现的请求'
  const task = (id, project, number, title, step) => ({
    ...base,
    id,
    thread: id,
    project,
    title,
    step,
    number,
    summary: '通过摘要不能匹配',
  })
  const tasks = [
    task('map-a', a, 3, title, '绘制坐标'),
    task('map-b', b, 13, title, '绘制坐标'),
    task('chart', c, 30, '复核第3轮的配色方案', '确认边界'),
    task('command', c, 7, '导出海岸图例', '核对周报'),
    task('question', b, 3, '选择春季海报的主色', '检查月相'),
    task('shell', a, 4, '更新港口观测汇总', '编排潮汐图表'),
    task('background', c, 8, '整理航线与观测站的标注', '比较底图'),
    task('letter', b, 9, '检查海报小标题', '核对日期'),
  ]
  const clock = Date.now()
  const until = clock + 3600000
  const item = (n, source, action, age) => ({
    id: 'item-' + n,
    project: tasks[n].project,
    task: tasks[n].id,
    source,
    kind: action === 'answer' || n === 6 ? 'input' : 'approval',
    action,
    created: clock - age * 60000,
  })
  const samples = [
    item(0, 'desktop', 'approve', 14),
    item(1, 'desktop', 'approve', 10),
    item(2, 'desktop', 'approve', 8),
    item(3, 'control', 'approve', 12),
    item(4, 'control', 'answer', 7),
    item(5, 'terminal', 'join', 5),
    item(6, 'background', 'join', 4),
  ]
  const dialogue = {
    id: 'letter-item',
    project: b,
    task: 'letter',
    created: clock - 60000,
    serverTime: clock,
    until: clock + 200000,
  }
  const writes = []
  async function check(page, width, shot = '') {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 982 })
    await inspect(page)
    const issues = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '.ib-tabs,.ib-summary,.ib-tools,.ct-select,.ib-item,.ib-foot,.ib-context,.ib-hero,.ib-columns,.ib-main',
        ),
      )
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
        .map((e) => e.className),
    )
    assert.deepEqual(issues, [])
    if (shot && process.env.ORBIT_INBOX_FIND_SHOTS) {
      await page.mouse.move(0, 0)
      await page.evaluate(() => {
        document.activeElement?.blur()
        window.scrollTo(0, 0)
      })
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_INBOX_FIND_SHOTS + '/' + shot + '991.webp')
    }
  }
  for (const page of [mobile, pc]) {
    const local = page === pc
    let rows = samples
    let rev = 0
    const receipts = []
    const reads = []
    const status = (project) => {
      const inbox = rows.filter((r) => r.project === project)
      const approval = inbox.find((r) => r.source === 'desktop')
      return {
        ...initial,
        project,
        local,
        inbox,
        enabled: true,
        rights: ['approve', 'execute'],
        until,
        serverTime: Date.now(),
        channel: 'sample-' + project,
        devices: [],
        rev: 'review-' + rev++,
        receipts: receipts.filter((r) => r.project === project),
        jobs: [],
        desktop: approval
          ? {
              supported: true,
              mobile: true,
              selectable: true,
              lockReady: true,
              lockAccess: true,
              task: approval.task,
              state: 'ready',
              condition: 'locked',
              capabilities: ['approve'],
              token: 'sample-' + approval.id,
              approval: { id: 'sample-' + approval.id, detail: secret },
            }
          : null,
      }
    }
    await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks, projects } }))
    await page.route('**/api/control/**', (r) => {
      const req = r.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => r.fulfill({ json })
      if (op === 'summary')
        return send({ hub: true, projects: [], dialogue, inbox: { approve: 4, answer: 1, join: 2 } })
      if (op === 'hub')
        return send({
          local,
          serverTime: Date.now(),
          dialogue,
          inbox: rows,
          devices: [],
          setup: '',
          free: 0,
          activeProject: a,
          activeTask: 'map-a',
          projects: projects.map(({ id }) => ({
            project: id,
            mode: id === a ? 'active' : 'available',
            until,
            rights: ['execute', 'approve'],
            tasks: [],
            ticket: '',
            reason: '',
          })),
        })
      if (op === 'status') {
        reads.push(fields.project)
        return send(status(fields.project))
      }
      writes.push({ op, fields })
      assert.ok(local)
      assert.equal(op, 'desktop/decide')
      assert.equal(fields.project, a)
      assert.equal(fields.request, 'sample-item-0')
      rows = rows.filter((r) => r.id !== 'item-0')
      receipts.push({
        op,
        id: fields.track,
        task: 'map-a',
        project: a,
        state: 'confirmed',
        created: clock,
        updated: clock,
      })
      return send(status(a))
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '审批与待办').click()
    const list = page.locator('.ib-item')
    const input = page.getByLabel('搜索待办')
    const source = page.getByLabel('筛选待办来源')
    const project = page.getByLabel('筛选待办项目')
    const view = button(page, '查看审批 · ' + title)
    const find = async (q, count) => {
      await input.fill(q)
      assert.equal(await list.count(), count, q)
    }
    await list.first().waitFor()
    assert.equal(await list.count(), 8)
    assert.equal(await list.first().getAttribute('data-source'), 'dialogue')
    const baseline = reads.length
    assert.equal(await view.count(), 2)
    for (const [i, label] of [one, two].entries()) {
      const details = await view.nth(i).evaluate((el) =>
        el
          .getAttribute('aria-describedby')
          .split(' ')
          .map((id) => document.getElementById(id).innerText)
          .join(' '),
      )
      assert.ok(
        details.includes(label) &&
          details.includes('Codex 桌面') &&
          details.includes(i ? '第 13 轮' : '第 3 轮'),
      )
    }
    if (local) await check(page, 1440, 'inboxwide')
    else await check(page, 390, 'inboxphone')
    await find('第 ００３ 轮 · ＡＴＬＡＳ　待审批・坐标 海岸 ｃｏｄｅｘ', 1)
    assert.equal(await list.locator('.hb-project').innerText(), one)
    await find('第3轮', 2)
    await find('３轮', 2)
    await find('００３ 轮', 2)
    await find('3 桌面', 2) // A bare digit also occurs in a title on turn 30.
    await find('第3轮 桌面', 1)
    await find('第3轮 方案', 0)
    await find('需接入 终端 审批 第 04 轮', 1)
    await find('答复·后台·航线', 1)
    await find('共享终端待办', 0)
    await find('册调整', 0)
    await find('图例绘制', 0)
    await find('坐标codex', 0)
    await find('桌面待审批', 0)
    await find('同名 1', 0)
    await find('通过摘要不能匹配', 0)
    await find(secret, 0)
    await find('调整atlas图例', 2)
    await find('·   ·', 8)
    await button(page, '重置筛选').click()
    assert.equal(await input.inputValue(), '')
    await source.selectOption('dialogue')
    assert.equal(await list.count(), 1)
    await list.locator('.dl-countdown').waitFor()
    await source.selectOption('control')
    await project.selectOption(b)
    await button(page, '待答复').click()
    await find('海报 月相', 1)
    assert.equal(await source.locator('option:checked').textContent(), '星轨控制 · 1')
    await find('不会出现', 0)
    assert.equal(await source.locator('option:checked').textContent(), '星轨控制 · 0')
    await input.press('Escape')
    assert.equal(await input.inputValue(), '')
    assert.equal(await list.count(), 1)
    await button(page, '重置筛选').click()
    assert.equal(await project.inputValue(), '')
    assert.equal(await source.inputValue(), '')
    assert.equal(await button(page, '全部').getAttribute('aria-pressed'), 'true')

    await button(page, '待审批').click()
    await source.selectOption('desktop')
    await find('图例 · 海岸', 2)
    assert.equal(await source.locator('option[value=control]').textContent(), '星轨控制 · 1')
    if (!local) {
      await button(page, '切换到夜间模式').click()
      for (const width of [320, 360, 430, 768]) await check(page, width)
      await check(page, 390, 'inboxfilter')
    }
    assert.equal(reads.length, baseline)
    assert.equal(writes.length, 0)
    await input.press('ArrowUp')
    assert.ok(await view.last().evaluate((el) => document.activeElement === el))
    await page.keyboard.press('ArrowUp')
    assert.ok(await view.first().evaluate((el) => document.activeElement === el))
    await page.keyboard.press('ArrowUp')
    assert.ok(await input.evaluate((el) => document.activeElement === el))
    await input.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.locator('.ib-detail .ct-command').getByText(secret).waitFor()
    assert.equal(reads.at(-1), a)
    if (local) {
      await button(page, '核对并批准').click()
      await button(page, '仅允许这一次').click()
      const next = page.locator('.in-next')
      await next.getByText(/另有 1 项/).waitFor()
      assert.ok((await next.innerText()).includes(two))
      await button(page, '核对下一项').press('Enter')
      await page.locator('.ib-detail .ct-route').getByText(two).waitFor()
      await page.locator('.ib-detail .ct-command').getByText(secret).waitFor()
      assert.equal(reads.at(-1), b)
    }
    await button(page, '返回待办').click()
    await list.first().waitFor()
    assert.equal(await source.inputValue(), 'desktop')
    assert.equal(await input.inputValue(), '图例 · 海岸')
    assert.equal(await button(page, '待审批').getAttribute('aria-pressed'), 'true')
    assert.equal(await list.count(), local ? 1 : 2)
    assert.equal(writes.length, local ? 1 : 0)
    rows = rows.filter((r) => r.source !== 'desktop')
    await button(page, '同步待办').click()
    await list.first().waitFor({ state: 'detached' })
    assert.equal(await source.inputValue(), 'desktop')
    assert.equal(await source.locator('option:checked').textContent(), 'Codex 桌面 · 0')
    await button(page, '重置筛选').click()
    assert.equal(await list.count(), 5)
  }
}, 'control')
console.log('Inbox search, source filters, keyboard navigation, descriptions and next-review scope passed.')
