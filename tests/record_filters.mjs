// Only synthetic history from studio110's two isolated, loopback origins.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const panel = (p) => p.locator('.rf-dialog')
const count = async (p, n) => assert.equal(await panel(p).locator('.rf-total b').innerText(), String(n))
const choose = (p, name, mode) => button(panel(p).getByRole('group', { name, exact: true }), mode).click()
const period = (p) => p.getByLabel('按更新时间筛选')
const nav = (p, n) => p.locator('.main-nav').getByText(n, { exact: true }).click()
const open = (p) => button(p, '更多筛选').click()
const apply = (p) => button(panel(p), '应用筛选').click()
const readIds = async (p) =>
  p.locator('.records .task').evaluateAll((els) => els.map((x) => x.dataset.id).sort())
const verify = async (p, ...expected) => {
  assert.equal(await p.locator('.records h1 .count').textContent(), String(expected.length))
  assert.deepEqual(await readIds(p), expected.map((t) => t.id).sort())
}
const date = (p, label, value) => panel(p).getByLabel(label).fill(value)
async function layout(p, tag) {
  await inspect(p)
  const over = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.rf-dialog,.rf-dialog section,.rf-dialog footer,.rf-body,.rf-calendar,.rf-line,.rf-tags,.rf-tools,.rf-tools .tool-right',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(over, [], tag)
  if (tag && process.env.ORBIT_REFINE_SHOTS)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_REFINE_SHOTS + '/refine' + tag + '580.webp')
}
await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const sky = board.projects.find((p) => p.name === '星图工作室').id
  const coast = board.projects.find((p) => p.name === '潮汐观测站').id
  const moon = board.archive.items.filter((i) => i.role === 'result' && i.project === sky)
  const tides = board.archive.items.find((i) => i.role === 'result' && i.project === coast)
  const byImage = (i) => board.tasks.find((t) => t.id === i.task)
  const day = '2026-11-03',
    start = Date.parse(day + 'T00:00:00+08:00'),
    end = Date.parse('2026-11-04T00:00:00+08:00')
  // Browser fixture uses Asia/Shanghai. The times on either side of both midnights must not leak in.
  function task(t, updated, files, hasResult, extra = {}) {
    return {
      ...t,
      state: 'done',
      files,
      hasResult,
      started: updated - 10000,
      updated,
      end: updated,
      news: { ...t.news, time: updated },
      ...extra,
    }
  }
  const A = task(byImage(moon[0]), end - 1, 3, true)
  const B = task(
    board.tasks.find((t) => t.cover?.role === 'input'),
    start,
    0,
    true,
  )
  const C = task(byImage(moon[1]), start - 1, 2, false)
  const D = task(byImage(tides), end, 2, false, { state: 'interrupted' })
  const E = task(byImage(moon[2]), start + 300000, 0, false)
  const F = task(byImage(moon[3]), start + 700000, 0, true)
  const picked = [D, A, F, E, B, C]
  const rest = board.tasks
    .filter((t) => !picked.some((s) => s.id === t.id))
    .map((t, i) => task(t, start - (i + 1) * 86400000, 0, false, { cover: null, imageCount: 0 }))
  const tasks = [...picked, ...rest]
  assert.equal(new Set(tasks.map((t) => t.id)).size, board.tasks.length)
  assert.ok(tasks.length > 18)
  // B and D have non-result snapshots. E has only an original. F has unrelated metadata.
  const archive = {
    ...board.archive,
    items: [
      moon[0],
      moon[1],
      { ...moon[2], role: 'input', task: B.id, project: B.project },
      { ...tides, role: 'review' },
      { ...moon[3], project: coast },
    ],
  }
  let data = { ...board, tasks, archive }
  const unread = [A, D, F]
  const marks = Object.fromEntries(tasks.filter((t) => !unread.includes(t)).map((t) => [t.id, t.news.rev]))
  const writes = [],
    searches = []
  async function prepare(p, mobile = false) {
    await p.route('**/api/board*', (r) => r.fulfill({ json: data }))
    await p.route('**/api/search', (r) => {
      searches.push(r.request().postDataJSON())
      return r.fulfill({ json: [A.id, B.id, E.id] })
    })
    p.on('request', (r) => {
      if (r.method() === 'POST' && !/(\/search|\/status|\/summary)$/.test(r.url()))
        writes.push(new URL(r.url()).pathname)
    })
    // Seed after the first page has finished its new-device read baseline.
    await p.addInitScript(
      ([view, marks, saved]) => {
        localStorage.setItem('orbit.seen.' + view, JSON.stringify(marks))
        localStorage.setItem('orbit.saved.' + view, JSON.stringify(saved))
      },
      [board.view, marks, [A.id, B.id]],
    )
    await p.reload()
    await p.locator('.orbit-hero').waitFor()
    if (mobile) await p.locator('.mobile-nav').getByText('记录', { exact: true }).tap()
    else await nav(p, '任务记录')
    await p.locator('.rf-open').waitFor()
    assert.equal(await p.locator('.records .task').count(), 18)
    assert.equal(await p.locator('.records .task .unread-mark').count(), unread.length)
  }
  await prepare(pc)
  await pc.locator('.load-more').click()
  await verify(pc, ...tasks)
  await period(pc).selectOption('1')
  await pc.locator('.rf-open').focus()
  await pc.keyboard.press('Enter')
  assert.match(await panel(pc).innerText(), /今天/)
  if (pc.context().browser().browserType().name() === 'chromium') {
    const field = panel(pc).getByLabel('开始日期')
    await field.focus()
    await pc.keyboard.press('1')
    assert.ok(await field.evaluate((e) => e.validity.badInput))
    assert.ok(await button(panel(pc), '应用筛选').isDisabled())
    await button(panel(pc), '清空日期').click()
    assert.ok(await field.evaluate((e) => e.validity.valid))
  }
  await date(pc, '开始日期', '2026-11-04')
  await date(pc, '结束日期', day)
  assert.match(await panel(pc).getByRole('alert').innerText(), /不能早于/)
  assert.ok(await button(panel(pc), '应用筛选').isDisabled())
  await layout(pc, 'invalid')
  await date(pc, '开始日期', day)
  await count(pc, 4)
  await pc.keyboard.press('Escape')
  await panel(pc).waitFor({ state: 'detached' })
  assert.equal(await period(pc).inputValue(), '1')
  assert.equal(await pc.locator('.rf-tags').count(), 0)
  await open(pc)
  await date(pc, '结束日期', day)
  await count(pc, tasks.length - 1)
  await date(pc, '开始日期', day)
  await choose(pc, '最终回复', '有')
  await count(pc, 3)
  await choose(pc, '未读更新', '有')
  await count(pc, 2)
  await choose(pc, '文件改动', '有')
  await choose(pc, '归档成果图', '有')
  await count(pc, 1)
  await layout(pc, 'wide')
  await apply(pc)
  await verify(pc, A)
  assert.equal(await period(pc).inputValue(), 'custom')
  assert.equal(await pc.locator('.rf-tags button').count(), 5)
  await layout(pc, 'matches')
  await open(pc)
  await button(panel(pc), '重置本面板').click()
  await count(pc, tasks.length)
  await button(panel(pc), '取消').click()
  await verify(pc, A)
  await period(pc).selectOption('0')
  assert.equal(await pc.locator('.rf-tags button').count(), 4)
  await button(pc, '移除筛选 · 有未读更新').click()
  await button(pc, '移除筛选 · 有最终回复').click()
  await verify(pc, A, C)
  await button(pc, '重置').click()
  assert.equal(await pc.locator('.records .task').count(), 18)
  await button(pc, '有图片').click()
  await verify(pc, ...picked)
  await open(pc)
  await choose(pc, '归档成果图', '无')
  await count(pc, 4)
  await choose(pc, '最终回复', '无')
  await choose(pc, '文件改动', '无')
  await choose(pc, '未读更新', '无')
  await count(pc, 1)
  await apply(pc)
  await verify(pc, E)
  await pc.getByLabel('按项目筛选').selectOption(coast)
  await verify(pc)
  await button(pc, '清除筛选').click()
  assert.equal(await pc.locator('.rf-tags').count(), 0)
  await pc.getByLabel('按项目筛选').selectOption(coast)
  await pc.locator('.filters button').filter({ hasText: '已中断' }).click()
  await open(pc)
  await date(pc, '开始日期', day)
  await count(pc, 1)
  await apply(pc)
  await verify(pc, D)
  await button(pc, '重置').click()
  await nav(pc, '我的收藏')
  await verify(pc, A, B)
  await open(pc)
  await choose(pc, '归档成果图', '有')
  await count(pc, 1)
  await apply(pc)
  await verify(pc, A)
  await pc.getByLabel('搜索任务', { exact: true }).fill('星图')
  await pc.locator('.query-chip').waitFor()
  await pc.locator('.records .task').first().waitFor()
  await verify(pc, A, B, E)
  await open(pc)
  await choose(pc, '最终回复', '有')
  await count(pc, 2)
  await apply(pc)
  await verify(pc, A, B)
  // Normal history polling may refresh keyword matches. Extra filters never leave this page.
  assert.ok(searches.length)
  for (const query of searches) assert.deepEqual(query, { q: '星图' })
  await pc.locator('.query-chip').click()
  await nav(pc, '项目一览')
  await pc.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
  await pc.locator('.records .tools').waitFor()
  assert.equal(await pc.locator('.rf-open').count(), 0)
  console.log(
    '✓ Local day boundaries, range validation and cancel, presets, preview totals, paging, bookmark and search scope, project unchanged',
  )

  const m = await phone()
  await prepare(m, true)
  await m.locator('.rf-open').tap()
  await date(m, '开始日期', '2026-11-02')
  await date(m, '结束日期', day)
  await choose(m, '归档成果图', '有')
  await count(m, 2)
  await layout(m, 'phone')
  await m.setViewportSize({ width: 320, height: 635 })
  await layout(m)
  await apply(m)
  await verify(m, A, C)
  await layout(m)
  await m.locator('.theme-btn').click()
  await m.setViewportSize({ width: 390, height: 844 })
  await open(m)
  await choose(m, '未读更新', '有')
  await count(m, 1)
  await layout(m, 'night')
  await m.setViewportSize({ width: 704, height: 320 })
  await layout(m)
  await button(panel(m), '清空日期').click()
  await choose(m, '归档成果图', '无')
  await count(m, 2)
  await apply(m)
  await verify(m, F, D)
  data = { ...data, archive: { ...archive, warning: true } }
  await m.setViewportSize({ width: 390, height: 844 })
  await button(m, '立即同步').click()
  await m.locator('.rf-tags [role=status]').waitFor()
  await verify(m)
  await open(m)
  assert.ok(await button(panel(m), '应用筛选').isDisabled())
  await choose(m, '归档成果图', '不限')
  await count(m, 3)
  await apply(m)
  await verify(m, ...unread)
  assert.deepEqual(writes, [])
  console.log(
    '✓ Touch, keyboard and compact display, unread intersections, unavailable archive fails closed and no control writes',
  )
})
