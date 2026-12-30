import assert from 'node:assert/strict'
import sharp from 'sharp'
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
  // Give the sample turn two real synthetic snapshots. Other project, turn
  // and input images must not be browsable even if their names match.
  const image = (v) =>
    board.archive.items.find((p) => p.project === sea && p.snapshot.version === v && p.role !== 'input')
  assert(image(3) && image(2) && image(1))
  Object.assign(b, {
    cover: image(3),
    files: 4,
    added: 32,
    removed: 7,
    messages: 5,
    imageCount: 2,
    brief: { completed: 3, total: 4, focus: b.step, stage: '执行中' },
    summary: '已保留三小时刻度，当前站点改用薄荷绿高亮。',
  })
  const archive = {
    ...board.archive,
    items: [
      ...board.archive.items,
      { ...image(2), task: b.id },
      { ...image(1), task: b.id, project: sky },
      { ...image(1), task: b.id, role: 'input' },
    ],
  }
  const rights = ['execute', 'interrupt', 'approve']
  const trustedUntil = now + 30 * 86400000
  let current = a,
    revision = 1,
    temporaryUntil = now + 7200000,
    offline = false,
    hold = false,
    nearExpiry = 0,
    changedTurn = false,
    restricted = false
  const retained = () => ({ temporaryProject: museum, temporaryUntil, serverTime: Date.now() })
  const ticket = () => revision.toString(16).padStart(32, '0')
  const writes = [],
    expected = []
  // The phone polls the board and desktop hub independently. A turn can
  // finish in either response first. Keep these two simulated feeds separate.
  const updates = new Map()
  const removed = new Set()
  let revoked = ''
  const latest = (t) => updates.get(t.id) ?? t
  const update = (t, changes) =>
    updates.set(t.id, { ...latest(t), ...changes, updated: Date.now(), rev: 'sample-' + ++revision })
  const hub = () => ({
    ...retained(),
    local: false,
    devices: [],
    setup: '',
    free: 0,
    activeProject: current.project,
    activeTask: current.id,
    projects: projects
      .filter((project) => project !== revoked)
      .map((project) => ({
        project,
        rights: restricted && project === sea ? ['execute'] : rights,
        ticket: ticket(),
        reason: project === museum && hold ? '此项目仍有控制任务或队列。' : '',
        mode: project === museum ? 'temporary' : project === current.project ? 'active' : 'trusted',
        until:
          project === museum
            ? temporaryUntil
            : project === current.project
              ? now + 28800000
              : nearExpiry || trustedUntil,
        tasks: turns
          .filter((t) => t.project === project && !removed.has(t.id))
          .map((t) => ({
            task: t.id,
            state: changedTurn && t === b ? 'interrupted' : t.state,
            current: t === current,
            approval: false,
            selectable:
              t !== current && t !== blocked && !(hold && project === museum) && !(nearExpiry && t === e),
          })),
      })),
  })
  function status(project) {
    const active = project === current.project,
      temp = project === museum
    const paused = current.state === 'interrupted'
    const sameProject = [a, b, d, e, f]
      .filter((t) => t.project === project && t !== current && !removed.has(t.id))
      .map((t) => t.id)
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
    route.fulfill({ json: { ...board, archive, tasks: [...turns.slice(1), ...board.tasks].map(latest) } }),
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
  const peek = (t, root = list) => button(root, name(t).replace('选择任务', '任务速览'))
  const viewer = sheet(page, '任务速览')
  const goBack = button(viewer, '返回列表')
  const nextTurn = button(viewer, '下一项任务')
  const scrollTop = () => list.locator('.popup-body').evaluate((el) => el.scrollTop)
  const choices = (root) => root.getByRole('button', { name: /^选择任务 · / })
  const unchanged = () => assert.deepEqual(writes, expected)
  async function backToRow(t, label) {
    const row = entry(t)
    await row.evaluate((el) => el.closest('.qs-card').scrollIntoView({ block: 'center' }))
    const top = await scrollTop()
    await row.click()
    const confirm = t.state === 'interrupted' ? paused : review
    await confirm.waitFor()
    if (t === c) await page.keyboard.press('Escape')
    else await button(confirm, '返回').click()
    await list.locator('.qs-row[data-located=true]:focus').waitFor()
    assert.equal(await row.getAttribute('data-located'), 'true')
    assert.equal(await list.locator('button[data-located=true]').count(), 1)
    assert(Math.abs((await scrollTop()) - top) < 3)
    if (process.env.ORBIT_RETURN_SHOTS) {
      await page.mouse.move(1, 1)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_RETURN_SHOTS + '/' + label + '992.webp')
    }
    unchanged()
  }
  async function view(t) {
    await peek(t).click()
    await viewer.getByRole('heading', { name: t.title, exact: true }).waitFor()
    assert.equal(await viewer.getByRole('button', { name: /确认接管|确认定位|恢复任务|接管任务/ }).count(), 0)
    unchanged()
  }
  async function checkView(label = '') {
    await inspect(page)
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'dialog[open] .popup-body,.qs-card,.qs-meta,.pv-line,.pv-topic,.pv-nav,.pv-body,.pv-sheet,.pv-stats,.pv-sequence',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_320_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_320_SHOTS + '/switch' + label + '320.webp')
    unchanged()
  }
  async function picture(version) {
    await viewer
      .locator('figcaption')
      .filter({ hasText: 'V' + version })
      .waitFor()
    // WebKit may still be switching lazy image sources when the new
    // caption appears. Verify the selected thumbnail actually decodes.
    await page.waitForFunction(async () => {
      const img = document.querySelector('dialog[open] .pv-pictures .photo-img')
      if (!img?.complete || !img.naturalWidth || img.currentSrc !== img.src) return false
      try {
        await img.decode()
        return img.isConnected && img.currentSrc === img.src
      } catch (error) {
        if (error.name === 'EncodingError') return false
        throw error
      }
    })
  }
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
    for (const t of [current, blocked, archived]) {
      assert.equal(await entry(t).count(), 0)
      assert.equal(await peek(t).count(), 0)
    }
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
  await search.fill('第')
  await peek(c).scrollIntoViewIfNeeded()
  const top = await scrollTop()
  assert(top > 0)
  await view(c)
  assert(await nextTurn.isDisabled())
  await checkView()
  await page.keyboard.press('Escape')
  await list.waitFor()
  assert.equal(await search.inputValue(), '第')
  assert(Math.abs((await scrollTop()) - top) < 3)
  assert(await peek(c).evaluate((el) => el === document.activeElement))
  await backToRow(c, 'backpaused')
  assert.equal(await search.inputValue(), '第')
  await search.clear()
  assert.equal(await list.locator('[data-located=true]').count(), 0)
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
  await list.waitFor()
  assert.equal(await list.locator('[data-located=true],.qs-row:focus').count(), 0)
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
  await list.waitFor()
  assert.equal(await list.locator('[data-located=true],.qs-row:focus').count(), 0)
  await button(list, '返回控制').click()
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 980 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await inspect(page)
    await capture('control' + width)
  }
  await open()
  await layout('list390')
  await backToRow(e, 'backrunning')
  await list.locator('[data-located=true]').waitFor({ state: 'detached' })
  assert(await entry(e).evaluate((el) => el === document.activeElement))
  await checkView('list')
  await search.fill('潮汐观测站')
  await view(b)
  await picture(3)
  await viewer.getByText(b.step, { exact: true }).waitFor()
  assert.match(await viewer.locator('.pv-stats').innerText(), /4 个文件/)
  assert.match(await viewer.locator('.pv-diff').innerText(), /新增 32 行 · 删除 7 行/)
  assert.equal(await viewer.getByRole('progressbar').getAttribute('value'), '3')
  assert.equal(await viewer.locator('.pv-nav span').innerText(), '1 / 3')
  await checkView('phone')
  await button(viewer, '下一张图片').click()
  await picture(2)
  assert(await button(viewer, '下一张图片').isDisabled())
  await button(viewer, '上一张图片').click()
  await picture(3)
  await page.setViewportSize({ width: 844, height: 390 })
  await checkView('landscape')
  await nextTurn.click()
  await viewer.getByText(e.title, { exact: true }).waitFor()
  await page.keyboard.press('ArrowRight')
  await viewer.getByText(c.title, { exact: true }).waitFor()
  assert(await nextTurn.isDisabled())
  await goBack.click()
  assert.equal(await search.inputValue(), '潮汐观测站')
  await page.setViewportSize({ width: 390, height: 980 })
  await view(b)
  restricted = true
  await viewer.getByRole('alert').waitFor()
  assert.equal(await viewer.locator('.pv-sheet,.pv-nav,img').count(), 0)
  restricted = false
  const restored = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await restored
  await checkView()
  assert.equal(await viewer.locator('.pv-sheet').count(), 0)
  await goBack.click()
  nearExpiry = Date.now() + 2100
  await button(list, '重新核对').click()
  // Wait for the committed list, not just for HTTP headers. A tap on a
  // superseded list is correctly dropped by the review guard.
  await peek(e).waitFor({ state: 'detached' })
  await view(b)
  await viewer.getByRole('alert').waitFor({ timeout: 3000 })
  assert.equal(await nextTurn.count(), 0)
  nearExpiry = 0
  await goBack.click()
  await button(list, '重新核对').click()
  await view(b)
  changedTurn = true
  await viewer.getByRole('alert').waitFor()
  assert.equal(await viewer.locator('.pv-sheet,.pv-nav,img').count(), 0)
  changedTurn = false
  await goBack.click()
  await button(list, '重新核对').click()
  await view(b)
  offline = true
  await viewer.getByRole('alert').waitFor()
  await checkView('expired')
  offline = false
  await goBack.click()
  await button(list, '重新核对').click()
  await search.clear()
  await search.fill(blocked.title)
  await list.getByText(/请在全项目任务台打开/).waitFor()
  assert.equal(await choices(list).count(), 0)
  assert.equal(await list.getByText(archived.title).count(), 0)
  hold = true
  await search.fill('微型博物馆')
  await button(list, '重新核对').click()
  await list.getByText(/此项目仍有控制任务或队列/).waitFor()
  assert.equal(await choices(list).count(), 0)
  assert.equal(await peek(held).count(), 0)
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
  await peek(a, recent).waitFor()
  await view(a)
  assert(await button(viewer, '上一项任务').isDisabled())
  await nextTurn.click()
  await viewer.getByText(d.title, { exact: true }).waitFor()
  await goBack.click()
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
  await view(b)
  await button(viewer, '下一张图片').click()
  await picture(2)
  await checkView('history')
  await page.setViewportSize({ width: 1366, height: 900 })
  await checkView('wide')
  await goBack.click()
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
  // A fresh group of four. The final B remains in control throughout all
  // the board changes, detail views, filters, loss of access and dismissal.
  await page.setViewportSize({ width: 390, height: 980 })
  for (const t of [d, e, a, b]) await switchTo(t)
  const finished = (t) => recent.locator('.qa-finished').filter({ hasText: t.title })
  const result = (t) => button(recent, name(t).replace('选择任务', t === e ? '查看记录' : '查看结果'))
  const delta = (t) => recent.locator('.qs-card').filter({ hasText: t.title }).locator('.qs-delta')
  const boardRead = () => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/board')
  const hubRead = () => page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  async function awayShot(label) {
    await checkView()
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('.qa-finished,.qs-delta,.qa-finished button')]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_340_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_340_SHOTS + '/away' + label + '340.webp')
  }
  assert.equal(await recent.locator('.qs-delta,.qa-finished').count(), 0)
  update(a, { messages: a.messages + 2, brief: { ...a.brief, completed: a.brief.completed + 1 } })
  update(e, { commands: e.commands + 3, files: e.files + 1 })
  await boardRead()
  await delta(a)
    .filter({ hasText: /消息\s*\+2/ })
    .first()
    .waitFor()
  assert.match((await delta(a).allTextContents()).join(' '), /计划\s*\+1\s*步/)
  assert.match((await delta(e).allTextContents()).join(' '), /命令\s*\+3/)
  await awayShot('delta')
  // A short gap in the live list is not a revocation. The exact result
  // arrives in the next automatic board poll, with no further interaction.
  removed.add(e.id)
  await hubRead()
  await entry(e, recent).waitFor({ state: 'detached' })
  const done = '已统一星图字号，手机和横屏预览均已核对。'
  const failed = '沿岸气象记录不完整，已保留本次检查记录。'
  update(e, { state: 'failed', hasResult: false, summary: e.title, step: failed, end: Date.now() })
  update(a, { state: 'done', hasResult: true, summary: done, step: null, end: Date.now() })
  update(d, { thread: 'different-thread', state: 'done', summary: 'mismatched-turn', end: Date.now() })
  await boardRead()
  await finished(e).getByText('未成功', { exact: true }).waitFor()
  assert.equal(await finished(a).count(), 0)
  removed.add(a.id)
  removed.add(d.id)
  await finished(a).getByText('已完成', { exact: true }).waitFor()
  await finished(a).getByText(done, { exact: true }).waitFor()
  await finished(e).getByText(failed, { exact: true }).waitFor()
  assert.equal(await recent.locator('.qa-finished').count(), 2)
  assert.equal(await list.getByText('mismatched-turn').count(), 0)
  for (const t of [a, e, d]) {
    assert.equal(await entry(t).count(), 0)
    assert.equal(await peek(t).count(), 0)
  }
  await checkView()
  await button(list, '返回控制').click()
  await page.locator('.theme-btn').click()
  await open()
  await result(a).waitFor()
  await page.setViewportSize({ width: 390, height: 1050 })
  await awayShot('done')
  await page.setViewportSize({ width: 1200, height: 980 })
  await awayShot('wide')
  await page.setViewportSize({ width: 320, height: 710 })
  await awayShot()
  for (const state of ['进行中', '已中断']) {
    await button(list, state).click()
    assert.equal(await recent.locator('.qa-finished').count(), 0)
  }
  await button(list, '全部').click()
  await search.fill('潮汐观测站')
  await result(e).waitFor()
  assert.equal(await result(a).count(), 0)
  await page.setViewportSize({ width: 390, height: 870 })
  await awayShot('failed')
  await search.fill(a.title)
  await result(a).waitFor()
  assert.equal(await result(e).count(), 0)
  await search.clear()
  const sampleDetail = await call('task/' + a.id)
  await page.route('**/api/task/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)
    const task = updates.get(id)
    assert.equal(route.request().method(), 'GET')
    assert(task && (id === a.id || id === e.id))
    return route.fulfill({
      json: {
        ...sampleDetail,
        ...task,
        result: id === a.id ? done : '',
        notes: [],
        requests: [],
        highlights: [],
        plan: [],
        images: [],
        changes: [],
        artifacts: [],
      },
    })
  })
  for (const t of [a, e]) {
    await result(t).click()
    const detail = sheet(page, '任务详情')
    await detail.getByRole('heading', { name: t.title, exact: true }).waitFor()
    await detail.locator('.result').waitFor()
    assert.equal(await list.count(), 0)
    if (t === a) {
      await detail.locator('.reply').getByText(done, { exact: true }).waitFor()
      await awayShot('result')
    }
    await button(detail, '关闭任务详情').click()
    assert.equal(current, b)
    await open()
  }
  // A snapshot can arrive after the response itself. Only count result
  // images for the exact project and turn, never a reference or a namesake.
  const photo = archive.items.find(
    (p) => p.project === sky && p.snapshot.version === 4 && p.role === 'result',
  )
  assert(photo)
  archive.items.push(
    { ...photo, task: a.id },
    { ...image(1), task: a.id },
    { ...image(2), task: a.id, project: sky, role: 'input' },
  )
  update(a, { imageCount: 1 })
  await boardRead()
  await finished(a).getByText('成果快照 +1', { exact: true }).waitFor()
  assert.equal(await finished(e).locator('.qa-photo').count(), 0)
  await search.fill(a.title)
  await finished(a)
    .getByRole('img', { name: '成果 · ' + photo.name })
    .evaluate((img) => img.decode())
  await awayShot('photo')
  await search.clear()
  offline = true
  await button(list, '重新核对').click()
  await list.getByText(/重新连线后才能/).waitFor()
  assert.equal(await list.locator('.qa-finished,.qs-delta').count(), 0)
  offline = false
  revoked = sky
  await button(list, '重新核对').click()
  await result(e).waitFor()
  assert.equal(await result(a).count(), 0)
  assert(!(await list.innerText()).includes(done))
  await button(list, '清空最近').click()
  await button(recent, '确认清空').click()
  await recent.waitFor({ state: 'detached' })
  revoked = ''
  await button(list, '重新核对').click()
  await entry(f).waitFor()
  assert.equal(await recent.count(), 0)
  unchanged()
  console.log(
    '✓ away turn deltas, independent polls, exact read-only results, failed records, revocation and clear',
  )
  await switchTo(held)
  await button(list, '返回控制').click()
  await button(page, '全项目任务台').click()
  await page.locator('.kp-banner[data-state=current]').waitFor()
  unchanged()
  console.log(
    '✓ in-page switch, filtered preview, snapshots, scroll, offline, expiry, recent turns and original grant',
  )
}, 'control')
