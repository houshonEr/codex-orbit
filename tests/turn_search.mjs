// All projects, grants and desktop switches are synthetic. No search leaves the page.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const [sky, sea, museum] = projects.map((p) => p.id)
  const base = await call('control/status', { project: sky })
  const first = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = Date.now(),
    until = now + 3600000
  const turn = (project, number, title, state = 'running') => ({
    ...first,
    project,
    number,
    title,
    state,
    thread: 'thread-' + project + number,
    id: 'turn-' + project + number,
    updated: now - number * 25000,
    step: '已完成草图，正在复核版面。',
    brief: { completed: 2, total: 4, focus: '整理参考图' },
    summary: '样张背面',
    cover: null,
  })
  const source = turn(sea, 4, '制作月相与潮位海报')
  const target = turn(sky, 3, '校对夏季观星海报 · A4')
  target.step = '正在检查网格和印刷边距。'
  target.brief.focus = '对齐坐标轴'
  const similar = turn(sky, 13, '按照第3轮的配色调整星云海报')
  const paused = turn(sky, 30, '检查竖版海报的图注', 'interrupted')
  const blocked = turn(museum, 3, '排版藏品展览海报')
  const hidden = { ...turn(sky, 7, '未授权海报'), archived: true }
  const tasks = [source, target, similar, paused, blocked, hidden]
  const rights = ['execute', 'interrupt']
  const writes = []
  let active = source
  const hub = (local) => ({
    local,
    serverTime: Date.now(),
    activeProject: active.project,
    activeTask: active.id,
    setup: '',
    devices: [],
    free: 0,
    projects: projects.map(({ id: project }) => ({
      project,
      rights,
      until,
      mode: active.project === project ? 'active' : 'trusted',
      ticket: local || project === museum ? '' : 'sample-ticket',
      reason: project === museum ? '此项目仍有控制任务或队列。' : '',
      tasks: tasks
        .filter((t) => t.project === project && t.state !== 'done')
        .map((t) => ({
          task: t.id,
          state: t.state,
          current: t === active,
          approval: false,
          selectable: !local && project !== museum && t !== active,
        })),
    })),
  })
  const status = (project, local) => ({
    ...base,
    local,
    project,
    serverTime: Date.now(),
    until,
    rights,
    enabled: true,
    resumed: true,
    channel: 'sample',
    device: '',
    devices: [],
    rev: active.id,
    trust: { project, id: 'sample', rights, device: '', until },
    desktop: {
      task: active.id,
      state: 'ready',
      mobile: true,
      supported: true,
      selectable: true,
      lockAccess: true,
      lockReady: true,
      condition: 'locked',
      token: 'selected',
      capabilities: ['steer'],
    },
    pick: null,
    auto: null,
  })
  async function setup(page, local) {
    await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, projects, tasks } }))
    await page.route('**/api/control/**', (r) => {
      const req = r.request(),
        op = req.url().split('/api/control/')[1],
        payload = req.postDataJSON()
      const send = (json) => r.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: projects.map(({ id: project }) => ({
            project,
            trusted: true,
            enabled: project === active.project,
            desktop: project === active.project,
            running: 1,
            waiting: 0,
            queued: 0,
            rev: active.id,
          })),
        })
      if (op === 'hub') {
        assert.deepEqual(payload, {})
        return send(hub(local))
      }
      if (op === 'status') return send(status(payload.project, local))
      writes.push({ op, payload })
      if (local || op !== 'trust/switch' || payload.task !== target.id || !payload.confirm) return r.abort()
      active = target
      return send(status(target.project, false))
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
  }
  const dialog = (name) => mobile.getByRole('dialog', { name, exact: true })
  const list = dialog('跨项目切换')
  const titles = (page) => page.locator('.hl-row h2,.hb-card h2')
  const query = (p) => p.getByLabel('搜索全项目任务')
  const quick = list.getByLabel('搜索可接管任务')
  const cards = list.locator('.qs-card,.qs-held,.qa-finished')
  const exact = '海报 星图 第 ３ 轮'
  async function results(input, rows, text, expected) {
    await input.fill(text)
    assert.equal(await rows.count(), expected.length, text)
    for (const t of expected) assert.equal(await rows.filter({ hasText: t.title }).count(), 1, text)
  }
  async function shot(page, label, width, height) {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await page.evaluate(() => {
      document.activeElement?.blur()
      const tools = document.querySelector('.qs-tools')
      if (tools) {
        const body = tools.closest('.popup-body')
        body.scrollTop =
          innerWidth > innerHeight
            ? body.scrollTop + tools.getBoundingClientRect().top - body.getBoundingClientRect().top - 8
            : 0
      } else window.scrollTo(0, 0)
    })
    await inspect(page)
    if (!label || !process.env.ORBIT_820_SHOTS) return
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(process.env.ORBIT_820_SHOTS + '/' + label + '820.webp')
  }

  for (const p of [pc, mobile]) {
    await setup(p, p === pc)
    const find = (q, ...expected) => results(query(p), titles(p), q, expected)
    await titles(p).first().waitFor()
    assert.match(await query(p).getAttribute('placeholder'), /空格/)
    await find(exact, target)
    await find('星图　坐标轴  印刷  海报', target)
    await find('第3轮 星图 第13轮')
    await find('星图 海报 背面')
    await find('未授权 海报')
    // A word cannot straddle a project name, title or progress field.
    await find('工作室校对')
    await find('A4正在检查')
    await find('工作室 校对', target)
    await find('第 １ ３ 轮 星图', similar)
    await find('星图 第03轮', target)
    await find(' 第 ３ 轮 · 星图工作室 · 校对夏季观星海报 · A 4 ', target)
    await button(p, '列表视图').click()
    await find('星图 海报', target, similar, paused)
    if (p === pc) await shot(p, 'searchwide', 1440, 780)
    await query(p).press('Escape')
    assert.equal(await query(p).inputValue(), '')
    await find('展览 博物馆 第3轮', blocked)
    await find('Ａ４ 观星 星图', target)
    if (p === mobile) await p.locator('.hl-row .hp-pin').click()
  }
  await mobile.locator('.hb-current').click()
  await button(mobile, '跨项目切换').click()
  const find = (q, ...expected) => results(quick, cards, q, expected)
  await find(exact, target)
  assert.equal(await list.locator('section[aria-label="已固定"] .qs-card').count(), 1)
  await find('海报 星图', target, similar, paused)
  await shot(mobile, 'searchmobile', 390, 980)
  await button(list, '仅看固定').click()
  await find('星图 海报', target)
  await find('印刷 星图')
  await find('星图 坐标轴')
  await find('星图 背面')
  await button(list, '仅看固定').click()
  await find('海报　博物馆  第 ３ 轮', blocked)
  assert.equal(await list.locator('.qs-row').count(), 0)
  await find('星图 海报 第30轮', paused)
  await shot(mobile, '', 320, 640)
  await find('未授权 海报')
  await find('海报 星图 第3轮', target)
  await button(list, '返回控制').click()
  await mobile.locator('.theme-btn').click()
  await button(mobile, '跨项目切换').click()
  await find('海报 星图 第3轮', target)
  await shot(mobile, 'searchland', 932, 480)
  await mobile.setViewportSize({ width: 390, height: 900 })
  await quick.press('Enter')
  assert.equal(await dialog('确认接管任务').count(), 0)
  assert.deepEqual(writes, [])
  await list.locator('.qs-row').click()
  assert.deepEqual(writes, [])
  await button(dialog('确认接管任务'), '确认接管').click()
  await mobile.locator('.dt-card').getByText(target.title, { exact: true }).waitFor()
  assert.deepEqual(writes, [
    {
      op: 'trust/switch',
      payload: { project: sky, task: target.id, ticket: 'sample-ticket', confirm: true },
    },
  ])
  source.state = 'done'
  source.rev = 'finished'
  await button(mobile, '跨项目切换').click()
  await list.locator('.qa-finished').waitFor()
  await find('海报 第 ４ 轮 潮汐', source)
  assert.equal(await list.locator('.qs-row').count(), 0)
  await find('潮汐 背面')
  await find('潮汐 第3轮')
  assert.equal(writes.length, 1)
  console.log(
    '✓ unordered local search, exact rounds, progress scope, pins, blocked and completed turns, explicit switch only',
  )
}, 'control')
