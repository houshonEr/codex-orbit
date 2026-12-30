// Exercise the same single-sheet flow on the real local showcase and a
// synthetic narrow-screen phone. Never open a physical file or the controller.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = (name) => board.projects.find((p) => p.name === name).id
  const sky = project('星图工作室'),
    sea = project('潮汐观测站')
  const base = await call('control/status', { project: sky })
  const active = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const chart = board.tasks.find((t) => t.project === sea && t.number === 3)
  const blank = board.tasks.find((t) => t.title === '定稿环月海报的青绿色夜景')
  const changes = Array.from({ length: 29 }, (_, i) => ({
    name:
      [
        'src/chart/time-axis.ts',
        'src/chart/tide-labels.ts',
        'styles/wave.css',
        'tests/mobile/rotation.test.ts',
        'legacy/old-colors.ts',
        'src/labels/coastal-station-short-names.json',
        'tests/fixtures/海岸测量站/观测点坐标和逐日变化曲线与夜间读数参考.json',
      ][i] ?? 'data/coast/sample-' + i + '.json',
    kind: ['update', 'add', 'move', 'update', 'delete'][i % 5],
    time: Date.now() - i * 60000,
    edits: 1 + (i % 3),
    add: i % 5 === 4 ? 0 : i + 3,
    del: i % 5 === 1 ? 0 : i % 11,
  }))
  const plan = [
    { text: '统一潮位轴的刻度间距', status: 'completed' },
    { text: '核对观测站标签在横屏下的位置', status: 'inProgress' },
    { text: '验证窄屏和深色模式', status: 'pending' },
  ]
  Object.assign(chart, {
    state: 'interrupted',
    rev: 'v1',
    files: changes.length,
    added: changes.reduce((sum, f) => sum + f.add, 0),
    removed: changes.reduce((sum, f) => sum + f.del, 0),
    brief: { completed: 1, total: 3, focus: plan[1].text },
  })
  Object.assign(blank, { state: 'running', rev: 'blank', files: 0, added: 0, removed: 0, brief: undefined })
  const rights = ['execute', 'approve', 'interrupt'],
    until = Date.now() + 3600000
  const reads = [],
    writes = []
  let mode = '',
    offline = false,
    limited = false,
    delay
  const detail = () => ({
    ...chart,
    plan,
    changes,
    result: 'NEVER_SHOW_REPLY',
    notes: [{ text: 'DO_NOT_RENDER_NOTE' }],
    requests: [{ text: 'PRIVATE_PROMPT' }],
  })
  async function enter(page, local) {
    // Drive transport changes explicitly. Chromium's network estimator can
    // otherwise switch effectiveType between locating and pressing a button.
    await page.addInitScript(() => {
      const link = Object.assign(new EventTarget(), { effectiveType: '4g' })
      Object.defineProperty(navigator, 'connection', { value: link, configurable: true })
    })
    await page.route('**/api/board*', (r) => r.fulfill({ json: board }))
    await page.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1]
      const send = (json) => r.fulfill({ json })
      const projects = [sky, sea].map((project) => ({
        project,
        mode: project === sky ? 'active' : 'trusted',
        until,
        rights: limited && project === sea ? ['execute'] : rights,
        reason: '',
        ticket: 'never-submit',
        tasks: [active, blank, chart]
          .filter((t) => t.project === project)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === active,
            approval: false,
            selectable: t !== active,
          })),
      }))
      if (op === 'summary')
        return send({
          hub: true,
          projects: projects.map(({ project }) => ({
            project,
            enabled: project === sky,
            trusted: true,
            desktop: project === sky,
            waiting: 0,
            queued: 0,
            running: 1,
            rev: '1',
          })),
        })
      if (op === 'hub')
        return offline && !local
          ? r.abort()
          : send({
              local,
              devices: [],
              setup: '',
              free: 0,
              projects,
              activeProject: sky,
              activeTask: active.id,
              serverTime: Date.now(),
            })
      if (op === 'status') {
        assert.equal(r.request().postDataJSON().project, sky)
        return send(
          local
            ? base
            : {
                ...base,
                project: sky,
                local: false,
                enabled: true,
                devices: [],
                device: '',
                rights,
                until,
                resumed: true,
                channel: 'readonly',
                rev: '1',
                trust: { id: 'trusted', project: sky, rights, until, device: '' },
                desktop: {
                  task: active.id,
                  token: 'none',
                  mobile: true,
                  state: 'ready',
                  supported: true,
                  selectable: true,
                  condition: 'locked',
                  lockReady: true,
                  lockAccess: true,
                  capabilities: ['steer'],
                },
              },
        )
      }
      writes.push(op)
      return r.abort()
    })
    await page.route(/\/api\/(location|archive\/file|patch)\//, (r) => {
      writes.push('unexpected file read')
      return r.abort()
    })
    await page.route('**/api/task/*', (r) => {
      const req = r.request()
      const id = new URL(req.url()).pathname.split('/').at(-1)
      assert.equal(req.method(), 'GET')
      assert.ok(req.headers()['x-orbit-view'])
      reads.push(id)
      if (id === active.id) return r.fallback() // actual demo, without a detail rev
      if (id === blank.id) return r.fulfill({ json: { ...blank, plan: [], changes: [] } })
      assert.equal(id, chart.id)
      if (delay) {
        const release = delay
        delay = undefined
        const late = { ...detail(), plan: [{ text: 'NEVER_LATE', status: 'pending' }] }
        return release(() => r.fulfill({ json: late }))
      }
      if (mode === 'denied') return r.fulfill({ status: 403, json: { error: 'PRIVATE_PROMPT' } })
      if (mode === 'wrong') return r.fulfill({ json: { ...detail(), thread: 'another-thread' } })
      if (mode === 'stale') return r.fulfill({ json: { ...detail(), rev: 'old' } })
      return r.fulfill({ json: detail() })
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.hb-current').waitFor()
  }
  const shell = (p) => p.getByRole('dialog', { name: '任务速览', exact: true })
  const progress = (p) => p.getByRole('dialog', { name: '本轮计划与改动', exact: true })
  const link = (p) => button(shell(p), '查看计划与改动')
  const rowCount = (p) => progress(p).locator('.pv-changes li').count()
  const view = async (p, task) => {
    await p.locator('.hb-card').filter({ hasText: task.title }).locator('.pv-trigger').click()
    await shell(p).getByRole('heading', { name: task.title, exact: true }).waitFor()
  }
  const records = async (p, t) => {
    await progress(p).getByText(t.title, { exact: true }).waitFor()
    await progress(p).locator('.pv-records').waitFor()
    assert.equal(await p.locator('dialog[open]').count(), 1)
    assert.doesNotMatch(await progress(p).innerText(), /PRIVATE_PROMPT|DO_NOT_RENDER|NEVER_/)
  }
  const marks = (p) =>
    p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('orbit.seen.')))
  const capture = async (p, name) => {
    await inspect(p)
    assert.deepEqual(
      await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.pv-progress,.pv-tools,.pv-steps,.pv-changes,.pv-progress-link,.pv-changes li,.pv-steps li,.pv-tools select',
          ),
        ]
          .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
          .map((e) => e.className),
      ),
      [],
    )
    if (name && process.env.ORBIT_420_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_420_SHOTS + '/progress' + name + '420.webp')
  }
  const restored = (p) =>
    p.waitForFunction(() => document.activeElement?.classList.contains('pv-progress-link'))
  await enter(pc, true)
  const prior = await marks(pc)
  await view(pc, chart)
  assert.equal(reads.length, 0)
  await link(pc).press('Enter')
  await records(pc, chart)
  await progress(pc).getByText('中断时进行到此', { exact: true }).waitFor()
  assert.equal(await rowCount(pc), 20)
  await capture(pc, 'wide')
  await button(progress(pc), '再看 9 个文件').click()
  assert.equal(await rowCount(pc), 29)
  const query = (p) => progress(p).getByLabel('查找本轮文件')
  const kind = (p) => progress(p).getByLabel('筛选改动类型')
  await query(pc).fill(' TESTS/ ')
  await query(pc).press('ArrowLeft')
  assert.equal(await rowCount(pc), 2)
  await kind(pc).selectOption('update')
  assert.equal(await rowCount(pc), 1)
  await query(pc).fill('typo')
  await progress(pc).getByText('没有匹配的文件').waitFor()
  await button(progress(pc), '重置筛选').click()
  assert.deepEqual(reads, [chart.id])
  await pc.keyboard.press('Escape')
  await restored(pc)
  await shell(pc).getByText(chart.title, { exact: true }).waitFor()
  await button(shell(pc), '定位卡片').click()
  assert.deepEqual(await marks(pc), prior)

  await enter(mobile, false)
  const before = await marks(mobile)
  await mobile.setViewportSize({ width: 390, height: 930 })
  await view(mobile, active)
  await link(mobile).scrollIntoViewIfNeeded()
  await capture(mobile, 'entry')
  assert.deepEqual(reads, [chart.id])
  const top = () =>
    shell(mobile)
      .locator('.popup-body')
      .evaluate((el) => el.scrollTop)
  const saved = await top()
  await link(mobile).click()
  await records(mobile, active)
  await progress(mobile).getByText('styles/mobile.css').waitFor()
  await progress(mobile)
    .getByText(/检查 360 至 430/)
    .waitFor()
  await capture(mobile, 'phone')
  await mobile.setViewportSize({ width: 320, height: 682 })
  await capture(mobile, 'compact')
  await mobile.setViewportSize({ width: 844, height: 390 })
  await capture(mobile)
  await mobile.setViewportSize({ width: 390, height: 930 })
  await button(progress(mobile), '返回速览').click()
  await restored(mobile)
  assert.ok(Math.abs((await top()) - saved) < 3)
  await mobile.setViewportSize({ width: 320, height: 510 })
  await link(mobile).scrollIntoViewIfNeeded()
  const scrolled = await top()
  assert.ok(scrolled > 0)
  await link(mobile).click()
  await records(mobile, active)
  await button(progress(mobile), '返回速览').click()
  await restored(mobile)
  assert.ok(Math.abs((await top()) - scrolled) < 3)
  await mobile.setViewportSize({ width: 390, height: 930 })
  await button(shell(mobile), '定位卡片').click()
  await view(mobile, blank)
  await link(mobile).click()
  await records(mobile, blank)
  await progress(mobile)
    .getByText(/暂无补丁记录/)
    .waitFor()
  await capture(mobile)
  await button(progress(mobile), '返回速览').click()
  await button(shell(mobile), '定位卡片').click()
  assert.deepEqual(await marks(mobile), before)
  await mobile.locator('.theme-btn').click()
  await mobile.locator('.hb-current').click()
  const quick = async () => {
    await button(mobile, '跨项目切换').click()
    await mobile.getByLabel('搜索可接管任务').fill('潮位')
    await mobile.getByRole('button', { name: /任务速览 · 潮汐观测站/ }).click()
    await link(mobile).waitFor()
  }
  const back = async () => {
    await button(shell(mobile), '返回列表').click()
    assert.equal(await mobile.getByLabel('搜索可接管任务').inputValue(), '潮位')
    await button(mobile, '返回控制').click()
  }
  await quick()
  const late = new Promise((resolve) => {
    delay = resolve
  })
  await link(mobile).click()
  const release = await late
  await button(progress(mobile), '返回速览').click()
  await link(mobile).click()
  await records(mobile, chart)
  await release()
  await query(mobile).fill('test')
  assert.equal(await rowCount(mobile), 2)
  await capture(mobile, 'filter')
  await button(progress(mobile), '重置筛选').click()
  await mobile.setViewportSize({ width: 390, height: 902 })
  await capture(mobile, 'dark')
  const count = reads.length
  await mobile.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  assert.equal(reads.length, count)
  assert.doesNotMatch(await progress(mobile).innerText(), /NEVER_LATE/)
  chart.rev = 'v2'
  plan[0] = { text: '完成新一轮的潮位标注校对', status: 'completed' }
  await progress(mobile).getByText(plan[0].text).waitFor()
  assert.equal(reads.length, count + 1)
  await button(progress(mobile), '返回速览').click()
  mode = 'stale'
  await link(mobile).click()
  await progress(mobile).getByRole('alert').waitFor()
  assert.equal(await rowCount(mobile), 0)
  mode = ''
  await button(progress(mobile), '重新核对').click()
  await records(mobile, chart)
  limited = true
  await shell(mobile).getByRole('alert').waitFor()
  assert.equal(await progress(mobile).count(), 0)
  await back()
  for (const failure of ['wrong', 'denied']) {
    mode = failure
    await quick()
    await link(mobile).click()
    await shell(mobile).getByRole('alert').waitFor()
    assert.doesNotMatch(await shell(mobile).innerText(), /潮位|PRIVATE_PROMPT|sample-/)
    await back()
  }
  mode = ''
  await quick()
  // A network change after the preview appears must permanently disarm
  // this preview, even after a successful check of the same project.
  const beforeNetwork = reads.length
  const rechecked = mobile.waitForResponse((r) => r.url().endsWith('/api/control/hub') && r.ok())
  await mobile.evaluate(() => {
    navigator.connection.effectiveType = '3g'
    navigator.connection.dispatchEvent(new Event('change'))
  })
  await rechecked
  await shell(mobile).getByRole('alert').waitFor()
  assert.equal(await link(mobile).count(), 0)
  assert.equal(reads.length, beforeNetwork)
  assert.doesNotMatch(await shell(mobile).innerText(), /潮位|PRIVATE_PROMPT|sample-/)
  await button(shell(mobile), '返回列表').click()
  assert.equal(await mobile.getByLabel('搜索可接管任务').inputValue(), '潮位')
  await mobile.getByRole('button', { name: /任务速览 · 潮汐观测站/ }).click()
  await link(mobile).click()
  await records(mobile, chart)
  offline = true
  await shell(mobile).getByRole('alert').waitFor()
  assert.equal(await progress(mobile).count(), 0)
  assert.deepEqual(await marks(mobile), before)
  await view(pc, chart)
  await link(pc).click()
  await records(pc, chart)
  chart.thread = 'replacement-thread'
  await shell(pc).getByRole('alert').waitFor()
  assert.equal(await progress(pc).count(), 0)
  assert.deepEqual(writes, [])
  console.log(
    '✓ exact read-only progress, plan and patch search, retry, revisions, late replies, permissions, keyboard, original position and unread marks',
  )
}, 'control')
