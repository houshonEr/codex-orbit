// Disposable, isolated Studio fixture. Locating a preview must never invoke control.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const modal = (p, name) => p.getByRole('dialog', { name, exact: true })
const view = (p) => modal(p, '任务速览')
const quick = (p) => modal(p, '跨项目切换')
const row = (p, t) => p.locator('.qs-card').filter({ has: p.getByText(t.title, { exact: true }) })
const peek = (p, t) => row(p, t).locator('.qs-peek')
const hub = (p, t) => p.locator('.pv-trigger').filter({ hasText: t.title })
const next = (p) => button(view(p), '下一项任务')
const locate = (p) => button(view(p), '定位当前行')
const readScroll = (p) =>
  quick(p)
    .locator('.popup-body')
    .evaluate((el) => el.scrollTop)

async function verifyTarget(p, which) {
  await p.locator('button[data-located=true]:focus').waitFor()
  assert.equal(await p.locator('[data-located=true]').count(), 1)
  assert.equal(await which.evaluate((el) => el === document.activeElement), true)
  assert.ok(
    await which.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        box = el.closest('.popup-body')?.getBoundingClientRect()
      return r.top >= (box?.top ?? 0) - 2 && r.bottom <= (box?.bottom ?? window.innerHeight) + 2
    }),
  )
  assert.equal(await p.locator('.qs-row:focus,.hb-entry:focus,.pk-preview').count(), 0)
}
async function check(p, label) {
  await inspect(p)
  const over = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.pv-nav,.pv-nav button,.ct-actions,.popup-body,.qs-card,.qs-meta,.qs-switch,.hb-card,.hl-row',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
  )
  assert.deepEqual(over, [], label)
  if (label && process.env.ORBIT_LOCATE_SHOTS)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_LOCATE_SHOTS + '/locate' + label + '660.webp')
}

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const [sky, sea, museum] = projects
  const base = await call('control/status', { project: sky })
  const current = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = Date.now(),
    until = now + 3600000
  const picture = board.archive.items.find((p) => p.project === sea && p.role === 'result')
  const sample = (project, n, title, step, state = 'running') => ({
    ...current,
    id: 'demo-' + n,
    thread: 'thread-' + n,
    number: n,
    project,
    title,
    step,
    state,
    updated: now - n * 60000,
    started: now - n * 65000 - 600000,
    cover: project === sea ? picture : null,
    imageCount: project === sea ? 1 : 0,
    files: 3,
    added: 26,
    removed: 10,
    summary: '',
    brief: { focus: step, completed: 2, total: 3, stage: '核对' },
  })
  const tide = sample(sea, 2, '核对潮汐图的刻度', '核对近岸站点的月相图例。')
  const marker = sample(sea, 3, '调整夜间标尺与潮高图例', '已统一标注间距，正在复核手机上的潮汐曲线。')
  const orbit = sample(sky, 4, '检查星图的明暗层次', '对齐天区标记，检查视图留白。')
  const twin = sample(sea, 5, '北岸潮位校对', '已校对河口测站。')
  const other = { ...sample(sea, 6, twin.title, '已校对北岸外海测站。'), number: twin.number }
  const paused = sample(museum, 7, '复核展厅导览贴', '核对展签编号。', 'interrupted')
  const blocked = sample(museum, 8, '受限展签', '等待队列清空。')
  const extras = Array.from({ length: 22 }, (_, i) =>
    sample(sea, 9 + i, '汇总月度潮位记录 · ' + (i + 1) + ' 号站', '校对长序列与站点编号。'),
  )
  const turns = [current, tide, marker, orbit, twin, other, paused, blocked, ...extras]
  const writes = []
  const rights = ['execute', 'interrupt', 'approve']
  let restricted = false,
    offline = false
  const session = (p, local) => ({
    ...base,
    project: p,
    local,
    serverTime: Date.now(),
    enabled: p === sky,
    resumed: p === sky,
    rights,
    until,
    rev: '1',
    device: '',
    devices: [],
    channel: 'demo',
    auto: null,
    trust: { project: p, id: 'trust-' + p, rights, device: '', until },
    pick:
      p === sky
        ? { phase: 'ready', target: current.id, ticket: '', tasks: [], fromProject: '', fromTask: '' }
        : null,
    desktop:
      p === sky
        ? {
            state: 'ready',
            task: current.id,
            token: 'demo',
            mobile: true,
            supported: true,
            selectable: true,
            lockAccess: true,
            condition: 'locked',
            lockReady: true,
            capabilities: ['steer', 'suspend'],
          }
        : null,
  })
  async function enter(p, local) {
    // Keep the simulated link stable until the explicit network change below.
    await p.addInitScript(() => {
      const link = Object.assign(new EventTarget(), { effectiveType: '4g' })
      Object.defineProperty(navigator, 'connection', { value: link, configurable: true })
    })
    await p.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks: turns } }))
    await p.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1]
      const data = r.request().postDataJSON()
      if (op === 'summary')
        return r.fulfill({
          json: {
            hub: true,
            projects: projects.map((project) => ({
              project,
              hub: true,
              enabled: project === sky,
              trusted: true,
              desktop: project === sky,
              waiting: 0,
              queued: 0,
              running: 1,
              rev: '1',
            })),
          },
        })
      if (op === 'status') return r.fulfill({ json: session(data.project, local) })
      if (op === 'hub') {
        assert.deepEqual(data, {})
        if (offline && !local) return r.abort()
        return r.fulfill({
          json: {
            local,
            serverTime: Date.now(),
            activeProject: sky,
            activeTask: current.id,
            devices: [],
            setup: '',
            free: 0,
            projects: projects
              .filter((project) => !restricted || project !== sea)
              .map((project) => ({
                project,
                rights,
                until,
                mode: project === sky ? 'active' : 'trusted',
                ticket: local ? '' : '1'.repeat(32),
                reason: '',
                tasks: turns
                  .filter((t) => t.project === project)
                  .map((t) => ({
                    task: t.id,
                    state: t.state,
                    current: t === current,
                    approval: false,
                    selectable: !local && t !== current && t !== blocked,
                  })),
              })),
          },
        })
      }
      writes.push(op)
      return r.abort()
    })
    await p.reload()
    if (local) {
      await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(p, '全项目任务台').click()
    } else await p.locator('.mobile-nav .command-nav').click()
    await p.locator('.hb-current').waitFor()
  }
  await enter(pc, true)
  await hub(pc, tide).press('Enter')
  await next(pc).click()
  await view(pc).getByText(marker.title, { exact: true }).waitFor()
  await button(view(pc), '定位卡片').click()
  await verifyTarget(pc, hub(pc, marker))
  await button(pc, '列表视图').click()
  await pc.getByLabel('搜索全项目任务').fill('潮汐观测站')
  await hub(pc, extras[7]).press('Enter')
  await view(pc).getByText(extras[7].title, { exact: true }).waitFor()
  await pc.keyboard.press('ArrowRight')
  await view(pc).getByText(extras[8].title, { exact: true }).waitFor()
  await locate(pc).press('Enter')
  await verifyTarget(pc, hub(pc, extras[8]))
  assert.equal(await pc.getByLabel('搜索全项目任务').inputValue(), '潮汐观测站')
  await check(pc, 'desk')
  await pc.locator('[data-located=true]').waitFor({ state: 'detached' })
  assert.ok(await hub(pc, extras[8]).evaluate((el) => el === document.activeElement))
  await hub(pc, extras[8]).press('Enter')
  await locate(pc).waitFor()
  await pc.evaluate(() => {
    navigator.connection.effectiveType = '3g'
    navigator.connection.dispatchEvent(new Event('change'))
  })
  await view(pc).getByRole('alert').waitFor()
  assert.equal(await locate(pc).count(), 0)
  await button(view(pc), '返回任务台').click()
  assert.deepEqual(writes, [])
  console.log('✓ Hub cards and list locate exactly the read-only preview trigger and retire the highlight')

  await enter(mobile, false)
  const p = mobile
  const list = quick(p),
    viewer = view(p)
  const query = list.getByLabel('搜索可接管任务')
  const scope = list.getByLabel('筛选切换项目')
  await p.locator('.hb-current').click()
  await button(p, '跨项目切换').click()
  await peek(p, tide).waitFor()
  await peek(p, tide).tap()
  await next(p).tap()
  await viewer.getByText(marker.title, { exact: true }).waitFor()
  await check(p, 'phone')
  await locate(p).tap()
  await verifyTarget(p, peek(p, marker))
  await check(p, 'focus')
  await query.fill('北岸')
  await peek(p, twin).first().tap()
  await next(p).tap()
  await viewer.getByText(other.step, { exact: true }).waitFor()
  await locate(p).tap()
  await verifyTarget(p, peek(p, twin).nth(1))
  await p.keyboard.press('Enter')
  await viewer.getByText(other.step, { exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await list.waitFor()
  assert.equal(await query.inputValue(), '北岸')
  await query.clear()
  await scope.selectOption(sea)
  await button(list, '进行中').click()
  await query.fill('月度')
  await button(list, '显示更多任务').click()
  const from = extras[17],
    to = extras[18]
  await peek(p, from).scrollIntoViewIfNeeded()
  const top = await readScroll(p)
  assert.ok(top > 0)
  await peek(p, from).click()
  await next(p).click()
  await viewer.getByText(to.title, { exact: true }).waitFor()
  await button(viewer, '返回列表').click()
  await list.waitFor()
  assert.ok(Math.abs((await readScroll(p)) - top) < 3)
  assert.ok(await peek(p, from).evaluate((el) => el === document.activeElement))
  assert.equal(await list.locator('[data-located=true]').count(), 0)
  // A board poll changes sort order while browsing. The deck must retain its
  // order, but locating must use the live list position for this exact turn.
  await peek(p, from).press('Enter')
  await next(p).press('Enter')
  await viewer.getByText(to.title, { exact: true }).waitFor()
  to.updated = now + 4000
  to.step = '已完成最新一批观测记录的校对。'
  await viewer.getByText(to.step, { exact: true }).waitFor()
  await locate(p).press('Enter')
  await verifyTarget(p, peek(p, to))
  assert.ok((await readScroll(p)) < top)
  assert.equal(await list.locator('.qs-peek').count(), extras.length)
  assert.equal(await scope.inputValue(), sea)
  assert.equal(await query.inputValue(), '月度')
  assert.equal(await button(list, '进行中').getAttribute('aria-pressed'), 'true')
  console.log('✓ Duplicate titles, return vs locate, filtered long list, retained scroll and poll reordering')
  await query.clear()
  await scope.selectOption('')
  await button(list, '全部').click()
  await row(p, orbit).locator('.hp-pin').click()
  await button(list, '已中断').click()
  await row(p, paused).locator('.hp-pin').click()
  await button(list, '全部').click()
  await button(list, '仅看固定').click()
  await peek(p, orbit).click()
  await next(p).click()
  await viewer.getByText(paused.title, { exact: true }).waitFor()
  for (const [width, height] of [
    [320, 700],
    [360, 820],
    [375, 800],
    [844, 390],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    await check(p)
  }
  await locate(p).click()
  await verifyTarget(p, peek(p, paused))
  assert.equal(await button(list, '仅看固定').getAttribute('aria-pressed'), 'true')
  assert.equal(await modal(p, '定位已中断的任务').count(), 0)
  await button(list, '返回控制').click()
  await p.locator('.theme-btn').click()
  await button(p, '跨项目切换').click()
  await peek(p, orbit).click()
  await next(p).click()
  await viewer.getByText(paused.title, { exact: true }).waitFor()
  await locate(p).click()
  await verifyTarget(p, peek(p, paused))
  await check(p, 'night')
  await peek(p, marker).click()
  marker.thread = 'replacement'
  await viewer.getByRole('alert').waitFor()
  assert.equal(await locate(p).count(), 0)
  await button(viewer, '返回列表').click()
  await list.waitFor()
  await peek(p, tide).click()
  restricted = true
  await viewer.getByRole('alert').waitFor()
  assert.equal(await locate(p).count(), 0)
  assert.equal(await viewer.locator('.pv-topic').count(), 0)
  await button(viewer, '返回列表').click()
  await list.waitFor()
  assert.equal(await peek(p, tide).count(), 0)
  await peek(p, orbit).click()
  offline = true
  await viewer.getByRole('alert').waitFor()
  assert.equal(await locate(p).count(), 0)
  assert.equal(await viewer.locator('img').count(), 0)
  await button(viewer, '返回列表').click()
  await list.waitFor()
  assert.equal(await list.locator('[data-located=true],.qs-peek').count(), 0)
  assert.deepEqual(writes, [])
  console.log(
    '✓ Pinned and interrupted turns, narrow, landscape and dark mode, replacement, revocation and offline. No writes',
  )
}, 'control')
