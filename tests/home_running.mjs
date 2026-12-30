// Synthetic projects in a disposable dashboard. No Codex connection is needed.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, inspect, button } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const twin = { id: 'second-museum', name: museum.name }
  const projects = [sky, sea, museum, twin]
  const now = Date.now()
  const original = board.tasks.find((t) => t.state === 'running' && t.project === sky.id)
  const history = board.tasks.filter((t) => t.state !== 'running')
  const firstNames = [
    '整理北天星表的校对进度',
    '更新沿海观测站的潮汐概览',
    '整理南厅藏品索引',
    '对照古地图标注航线',
  ]
  const titles = [
    '检查图例与观测刻度',
    '核对图像中的亮度层次',
    '调整夜间背景的明暗分区',
    '逐项校对移动端布局',
  ]
  const prompts = [
    '需要用哪一版北天星表核对图例？',
    '是否给高潮和低潮分别标上时间？',
    '显微镜按年代还是展区排列？',
    '请确认航线的起点和终点。',
    '刻度按一度还是五度显示？',
  ]
  const progress = [
    '已对齐轨道标记，正在校对星图。',
    '已复核曲线，正在核对潮高区间。',
    '已处理暗部，正在校对展签。',
    '已核对样张，正在检查窄屏布局。',
  ]
  const running = Array.from({ length: 27 }, (_, i) => {
    const project = projects[i % 4]
    const question = [0, 1, 2, 4].includes(i)
    const updated = now - (26 - i) * 2000
    return {
      ...original,
      id: i ? 'demo-' + i : original.id,
      thread: 'run-' + i,
      project: project.id,
      title: i < 4 ? firstNames[i] : titles[i % 4] + ' · 第 ' + (i + 1) + ' 轮',
      number: i + 1,
      started: updated - 1200000 + i * 30000,
      updated,
      summary: question ? prompts[i] : progress[i % 4],
      brief: undefined,
      step: null,
      news: { kind: question ? 'question' : 'progress', rev: 'event-' + i, time: updated },
      cover:
        i % 4 === 3
          ? null
          : (board.archive.items.filter((item) => item.project === project.id && item.role === 'result')[
              Math.floor(i / 4) % 3
            ] ?? null),
    }
  })
  const unread = new Set([0, 2, 6, 8, 13, 24].map((i) => running[i].id))
  const order = (rows) =>
    [...rows].sort(
      (a, b) =>
        Number(b.news.kind === 'question') - Number(a.news.kind === 'question') || b.updated - a.updated,
    )
  const snapshots = async (p) =>
    p.evaluate(() =>
      [localStorage, sessionStorage].map((store) =>
        Object.entries(store)
          .filter(([k]) => !k.startsWith('orbit.recap.'))
          .sort(),
      ),
    )
  const toolbar = (p) => p.locator('.live-section')
  const ids = (live) => live.locator('.task').evaluateAll((cards) => cards.map((t) => t.dataset.id))
  const expected = (rows) => order(rows).map((t) => t.id)
  const select = (p) => toolbar(p).getByLabel('筛选进行中项目')
  const click = (p, name) => button(p, name).click()
  const question = (p) => button(toolbar(p), '仅看等你回复')
  const news = (p) => button(toolbar(p), '仅看未读更新')
  const clear = (p) => button(toolbar(p), '清除进行中筛选')
  const area = (p) => toolbar(p).locator('.rn-tools')
  const global = async (p) => ({
    top: await p.locator('.counters b').allTextContents(),
    attention: await p.locator('.attention-label b').allTextContents(),
    finished: await ids(p.locator('.recent-finish')),
    badge: await toolbar(p).locator('.section-head .count').innerText(),
  })
  const fixtureFor = async (p) => {
    const data = { ...board, projects, tasks: [...running, ...history] }
    const marks = Object.fromEntries(
      data.tasks.filter((t) => !unread.has(t.id)).map((t) => [t.id, t.news.rev]),
    )
    await p.evaluate(
      ([k, values]) => localStorage.setItem(k, JSON.stringify(values)),
      ['orbit.seen.' + board.view, marks],
    )
    await p.route('**/api/board*', (route) => route.fulfill({ json: data }))
    await p.reload()
    await area(p).waitFor()
    return async (rows, visible = projects) => {
      data.tasks = [...rows, ...history]
      data.projects = visible
      const response = p.waitForResponse((r) => r.url().includes('/api/board'))
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await response
      await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
  }
  async function shot(p, tag, width, height) {
    await p.setViewportSize({ width, height })
    await p.mouse.move(0, 0)
    await toolbar(p).evaluate((el) =>
      window.scrollTo(
        0,
        Math.max(
          0,
          el.getBoundingClientRect().top +
            scrollY -
            (document.querySelector('.topbar')?.offsetHeight || 70) -
            18,
        ),
      ),
    )
    await inspect(p)
    const overflow = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.rn-toolbar,.rn-flags,.rn-tools,.rn-tools button,.rn-empty,.rn-more,.live-section,.live-section .tasks',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(overflow, [])
    if (tag && process.env.ORBIT_RUNNING_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(process.env.ORBIT_RUNNING_SHOTS + '/running' + tag + '550.webp')
  }
  const refresh = await fixtureFor(pc)
  const live = toolbar(pc)
  const summary = await global(pc)
  assert.equal(summary.badge, '27')
  assert(summary.attention.length > 0 && summary.finished.length > 0)
  const originalPrefs = await snapshots(pc)
  assert.equal(await select(pc).locator('option').count(), 5)
  assert.equal(await live.locator('option').filter({ hasText: '同名' }).count(), 2)
  assert.deepEqual(await ids(live), expected(running).slice(0, 6))
  assert.match(await question(pc).innerText(), /4/)
  assert.match(await news(pc).innerText(), /6/)
  const more = live.locator('.rn-more')
  await more.press('Enter')
  assert.deepEqual(await ids(live), expected(running).slice(0, 12))
  assert(
    await live
      .locator('.task .stretch')
      .nth(6)
      .evaluate((el) => document.activeElement === el),
  )
  await more.click()
  await more.click()
  await more.click()
  assert.equal(await more.count(), 0)
  assert.deepEqual(await ids(live), expected(running))
  await question(pc).press('Enter')
  assert.deepEqual(await ids(live), expected(running.filter((t) => t.news.kind === 'question')))
  await select(pc).selectOption(sky.id)
  const skyRows = running.filter((t) => t.project === sky.id)
  assert.deepEqual(await ids(live), expected(skyRows.filter((t) => t.news.kind === 'question')))
  await news(pc).press('Space')
  assert.equal(await question(pc).getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await ids(live), expected(skyRows.filter((t) => unread.has(t.id))))
  assert.deepEqual(await global(pc), summary)
  assert.deepEqual(await snapshots(pc), originalPrefs)
  await clear(pc).press('Enter')
  assert.deepEqual(await ids(live), expected(running).slice(0, 6))
  await shot(pc, 'wide', 1440, 1010)
  await select(pc).selectOption(museum.id)
  await question(pc).click()
  assert.deepEqual(await ids(live), [running[2].id])
  await click(live, '列表视图')
  assert.equal(await live.locator('.row').count(), 1)
  await click(pc, '自定义主页')
  const custom = pc.getByRole('dialog', { name: '自定义主页' })
  await click(custom, '进行中切换分栏')
  await click(custom, '完成')
  await pc.locator('.mission-rail .live-section').waitFor()
  assert.equal(await select(pc).inputValue(), museum.id)
  assert.equal(await question(pc).getAttribute('aria-pressed'), 'true')
  await shot(pc, '', 1190, 800)
  await click(pc, '自定义主页')
  await click(custom, '恢复默认')
  await click(custom, '完成')
  await refresh(running, [...projects].reverse())
  assert.equal(await select(pc).inputValue(), museum.id)
  assert.deepEqual(await ids(live), [running[2].id])
  const removed = running.filter((t) => t.project !== museum.id)
  await refresh(removed)
  await live.getByText(/此项目暂无/).waitFor()
  await refresh(
    removed,
    projects.filter((p) => p.id !== museum.id),
  )
  await live.getByText(/所选项目已不在/).waitFor()
  assert.deepEqual(await ids(live), [])
  await click(live, '查看全部进行中')
  assert.deepEqual(await ids(live), expected(removed).slice(0, 6))
  await refresh(running)
  await select(pc).selectOption(twin.id)
  await news(pc).click()
  await live.getByText(/没有未读/).waitFor()
  await select(pc).selectOption(sky.id)
  assert.deepEqual(await ids(live), expected(skyRows.filter((t) => unread.has(t.id))))
  await shot(pc, 'list', 1330, 885)
  const detail = await call('task/' + original.id)
  await pc.route('**/api/task/' + original.id, (route) =>
    route.fulfill({ json: { ...detail, ...running[0] } }),
  )
  await live.locator('[data-id="' + original.id + '"] .stretch').click()
  await live.locator('[data-id="' + original.id + '"]').waitFor({ state: 'detached' })
  await pc.locator('.panel-bar .close').click()
  assert.equal(await news(pc).getAttribute('aria-pressed'), 'true')
  await clear(pc).click()
  await refresh(skyRows.slice(0, 2))
  await area(pc).waitFor({ state: 'hidden' })
  assert.equal((await ids(live)).length, 2)
  await refresh(skyRows.slice(0, 1))
  await live.locator('.tasks.n1').waitFor()
  assert.equal(await area(pc).count(), 0)
  await refresh(skyRows.slice(0, 3))
  await area(pc).waitFor()
  await question(pc).click()
  await refresh([])
  await live.waitFor({ state: 'detached' })
  await refresh(running.slice(0, 2))
  await area(pc).waitFor()
  assert.equal(await question(pc).getAttribute('aria-pressed'), 'false')
  assert.equal(await select(pc).inputValue(), '')
  console.log(
    '✓ dashboard priority, scoped counts and unread, keyboard batches, relayout, same-name disappearance, empty and reset',
  )

  const change = await fixtureFor(mobile)
  await select(mobile).selectOption(sea.id)
  await question(mobile).tap()
  await shot(mobile, 'phone', 390, 850)
  await select(mobile).selectOption(twin.id)
  await shot(mobile, 'empty', 390, 795)
  const many = Array.from({ length: 70 }, (_, i) => ({
    id: 'opt-' + i,
    name: '工作室 · ' + (i + 1) + ' 号观测站与手机导览界面适配和成果整理',
  }))
  const rows = many.map(({ id }, i) => ({
    ...running[5],
    project: id,
    id: 'card-' + i,
    thread: 'extra-' + i,
  }))
  await change([...running, ...rows], [...projects, ...many])
  await select(mobile).selectOption('opt-30')
  assert.equal(await select(mobile).locator('option').count(), 75)
  for (const w of [320, 345, 390, 430, 490, 520, 575, 618, 744, 850, 1040]) await shot(mobile, '', w, 820)
  await clear(mobile).tap()
  await mobile.locator('.theme-btn').click()
  await change(running)
  await click(toolbar(mobile), '列表视图')
  await news(mobile).tap()
  await shot(mobile, 'night', 390, 900)
  await mobile.reload()
  await area(mobile).waitFor()
  assert.equal(await news(mobile).getAttribute('aria-pressed'), 'false')
  assert.equal(await select(mobile).inputValue(), '')
  console.log('✓ 75 choices, long names, 320–1440 px touch dashboard, night mode and visit-only state')
})
