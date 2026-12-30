// Only account-scoped synthetic tasks from studio110's isolated loopback fixture.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const dialog = (p) => p.locator('.evo-dialog')
const finder = (p) => p.locator('.tp-dialog')
const query = (p) => finder(p).getByRole('searchbox', { name: '搜索项目轮次' })
const pick = (p, side) => button(dialog(p), '查找 ' + side).click()
const task = (p, side) => dialog(p).getByLabel('选择任务 ' + side, { exact: true })
const image = (p, side) => dialog(p).getByLabel('选择图片 ' + side, { exact: true })
const pair = (p) => Promise.all(['A', 'B'].map((s) => task(p, s).inputValue()))
const photos = (p) => Promise.all(['A', 'B'].map((s) => image(p, s).inputValue()))
const closeFinder = async (p) => {
  await button(finder(p), '关闭轮次查找').click()
  await finder(p).waitFor({ state: 'detached' })
}
async function layout(p, tag) {
  await inspect(p)
  const over = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.evo-sheet,.evo-dialog,.evo-columns,.tp-tools,.tp-dialog,.tp-anchor,.tp-query,.tp-filters,.tp-list,.tp-pane,.tp-row,.tp-facts,.tp-label,.tp-expired',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(over, [], tag)
  if (tag && process.env.ORBIT_TURNPAIR_SHOTS)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_TURNPAIR_SHOTS + '/turnpair' + tag + '610.webp')
}

await fixture(async ({ pc, call, phone }) => {
  const board = await call('board')
  const sky = board.projects.find((x) => x.name === '星图工作室').id
  const moon = board.archive.items.filter((i) => i.project === sky && i.role === 'result')
  const original = await call('task/' + moon[0].task)
  const title = '调整环月海报的构图'
  const summary = [
    '用青绿夜色表现环月轨迹，抬高月面。',
    '调暗暮色山脊，增加对比度。',
    '添加第二条卫星轨迹。',
    '绘制初版构图，检查月海轮廓。',
  ]
  const turns = moon.slice(0, 4).map((img, i) => ({
    ...board.tasks.find((t) => t.id === img.task),
    title,
    summary: summary[i],
    number: 4 - i,
    brief: undefined,
    step: null,
    cover: img,
    imageCount: 2,
  }))
  const [B, A, C, D] = turns
  const outside = board.tasks.find((t) => t.project !== sky)
  const sibling = {
    ...board.tasks.find((t) => t.project === sky && t.thread !== B.thread && t.state === 'done'),
    number: 3,
    title,
    summary: '在破晓时刻标记星图地平线',
    step: null,
    brief: undefined,
    updated: D.updated - 1000,
    cover: null,
    imageCount: 0,
  }
  const extra = Array.from({ length: 52 }, (_, i) => ({
    ...sibling,
    id: (i + 1000).toString(16).padStart(24, '0'),
    number: 56 - i,
    title: '整理夜空观测目录 · ' + (56 - i),
    summary: '核对冬季星图的刻度与图例。',
    updated: sibling.updated - (i + 1) * 60000,
  }))
  extra[0].title = '校对' + 'Observing'.repeat(80) + '终稿'
  extra[0].summary = '图纸'.repeat(130) + '唯一索引'
  extra[1].state = 'interrupted'
  extra[2].brief = { focus: '整合星座连线', stage: '检查插图', completed: 2, total: 3 }
  const project = [...turns, sibling, ...extra]
  const tasks = [...project, { ...outside, title: '外部项目的独有标题' }]
  const pages = []
  const writes = []
  async function mount(p, mobile = false) {
    const state = { tasks, details: [], missing: false, denied: false, mismatch: false }
    pages.push(state)
    await p.route('**/api/board*', (r) =>
      state.denied
        ? r.fulfill({ status: 403, json: { error: 'synthetic revoke' } })
        : r.fulfill({ json: { ...board, tasks: state.tasks } }),
    )
    await p.route('**/api/task/*', (r) => {
      const id = new URL(r.request().url()).pathname.split('/').pop()
      state.details.push(id)
      const t = state.tasks.find((t) => t.id === id)
      if (!t) return r.fulfill({ status: 404, json: { error: 'gone' } })
      const at = turns.findIndex((turn) => turn.id === id)
      const images = at < 0 ? [] : state.missing && id === A.id ? [moon[at]] : [moon[at], moon[(at + 2) % 4]]
      return r.fulfill({
        json: {
          ...original,
          ...t,
          images,
          thread: state.mismatch && id === C.id ? sibling.thread : t.thread,
          requests: [{ text: '正文独有标记', time: t.started }],
          result: '详情独有内容',
        },
      })
    })
    p.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (r.method() === 'POST' && !/(\/status|\/summary|\/assistant)$/.test(path)) writes.push(path)
    })
    await p.reload()
    await p
      .locator(mobile ? '.mobile-nav' : '.main-nav')
      .getByText(mobile ? '项目' : '项目一览', { exact: true })
      .click()
    await p.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
    await button(p.locator('.turn-rail'), '跨轮对比').click()
    await button(dialog(p), '滑动对照').waitFor()
    assert.deepEqual(await pair(p), [A.id, B.id])
    assert.equal(await task(p, 'A').locator('option').count(), project.length)
    assert.equal(await task(p, 'B').locator('option:disabled').count(), 1)
    assert.match(await dialog(p).locator('.tp-relation').innerText(), /同一对话/)
    return state
  }
  async function sync(p) {
    const response = p.waitForResponse((r) => new URL(r.url()).pathname === '/api/board')
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await response
  }
  const state = await mount(pc)
  await layout(pc, 'wide')
  assert.ok((await dialog(pc).boundingBox()).width < pc.viewportSize().width)
  const reads = state.details.slice()
  await image(pc, 'A').selectOption(moon[3].id)
  await image(pc, 'B').selectOption(moon[2].id)
  const before = await photos(pc)
  await button(dialog(pc), '交换 A 和 B').click()
  assert.deepEqual(await photos(pc), [...before].reverse())
  assert.deepEqual(await pair(pc), [B.id, A.id])
  await button(dialog(pc), '交换 A 和 B').click()
  assert.deepEqual(await photos(pc), before)
  await pick(pc, 'A')
  assert.ok((await finder(pc).boundingBox()).width < pc.viewportSize().width / 2)
  assert.deepEqual(await pc.evaluate(() => history.state), { orbitCompare: true, orbitTurnPicker: true })
  assert.equal(await finder(pc).locator('.tp-row').count(), 16)
  assert.equal(await finder(pc).locator('.tp-row:disabled').count(), 2)
  assert.equal(await finder(pc).locator('.tp-row[data-fixed=true]').count(), 1)
  await finder(pc).locator('.tp-more').click()
  assert.equal(await finder(pc).locator('.tp-row').count(), 32)
  await query(pc).fill('第 ３ 轮')
  assert.equal(await finder(pc).locator('.tp-row').count(), 2)
  assert.match(await finder(pc).innerText(), /同名/)
  await button(finder(pc), '与 B 同一对话').click()
  assert.equal(await finder(pc).locator('.tp-row').count(), 1)
  await button(finder(pc), '与 B 同一对话').click()
  await button(finder(pc), '有图片').click()
  assert.equal(await finder(pc).locator('.tp-row').count(), 1)
  await button(finder(pc), '有图片').click()
  for (const absent of ['外部项目的独有标题', '正文独有标记', '详情独有内容']) {
    await query(pc).fill(absent)
    assert.equal(await finder(pc).locator('.tp-row').count(), 0)
  }
  await button(finder(pc), '清除查找条件').click()
  const day = await finder(pc).locator('.tp-anchor time').innerText()
  await query(pc).fill(day.slice(0, 10).replaceAll('/', '-'))
  assert.ok(await finder(pc).locator('.tp-row[data-fixed=true]').count())
  for (const [text, visible] of [
    ['整合星座连线', 1],
    ['已中断', 1],
    ['唯一索引', 1],
    ['#2', 1],
    [title, 5],
  ]) {
    await query(pc).fill(text)
    assert.equal(await finder(pc).locator('.tp-row').count(), visible, text)
  }
  await layout(pc, 'search')
  await pc.keyboard.press('Escape')
  await finder(pc).waitFor({ state: 'detached' })
  assert.deepEqual(await photos(pc), before)
  assert.deepEqual(state.details, reads)
  // A new revision of the same turn can change its text without selecting a different turn.
  const refreshed = pc.waitForResponse((r) => new URL(r.url()).pathname === '/api/task/' + A.id)
  state.tasks = tasks.map((t) => (t === A ? { ...t, rev: 'new-reply', summary: '已完成星图校色' } : t))
  await sync(pc)
  await dialog(pc).getByText('已完成星图校色').waitFor()
  await refreshed
  assert.deepEqual(state.details.slice(reads.length), [A.id])
  assert.deepEqual(await photos(pc), before)
  const afterRevision = state.details.length
  await pick(pc, 'A')
  await query(pc).fill('破晓时刻')
  await query(pc).press('ArrowDown')
  assert.ok(await finder(pc).locator('.tp-row:focus').count())
  await pc.keyboard.press('Enter')
  await finder(pc).waitFor({ state: 'detached' })
  await dialog(pc).getByText('未记录图片').waitFor()
  assert.deepEqual(await pair(pc), [sibling.id, B.id])
  assert.match(await dialog(pc).locator('.tp-relation').innerText(), /不同对话/)
  assert.equal(await image(pc, 'B').inputValue(), before[1])
  assert.deepEqual(state.details.slice(afterRevision), [sibling.id])
  await task(pc, 'A').selectOption(A.id)
  await image(pc, 'A').selectOption(before[0])
  state.missing = true
  state.tasks = tasks.map((t) => (t === A ? { ...t, rev: 'photo-removed' } : t))
  await sync(pc)
  await dialog(pc).getByText('原选图片已不可用').waitFor()
  assert.equal(await image(pc, 'A').inputValue(), '')
  assert.equal(await button(dialog(pc), '滑动对照').count(), 0)
  await image(pc, 'A').selectOption(moon[1].id)
  await button(dialog(pc), '滑动对照').waitFor()
  state.mismatch = true
  await task(pc, 'A').selectOption(C.id)
  await button(dialog(pc), '读取失败，重试').waitFor()
  state.mismatch = false
  await button(dialog(pc), '读取失败，重试').click()
  await image(pc, 'A').waitFor()
  await pick(pc, 'B')
  state.tasks = tasks.map((t) => (t === C ? { ...t, thread: sibling.thread } : t))
  await sync(pc)
  await pc.locator('.tp-expired').waitFor()
  assert.equal(await finder(pc).count(), 0)
  assert.equal(await dialog(pc).count(), 0)
  state.tasks = tasks
  await sync(pc)
  await button(pc.locator('.tp-expired'), '返回时间轴').click()
  await pc.locator('.tp-expired').waitFor({ state: 'detached' })
  assert.equal(await dialog(pc).count(), 0)
  console.log(
    '✓ Same-title and exact-turn search, summary-only reads, image retention, keyboard, identity and expiry',
  )

  const mobile = await phone()
  const client = await mount(mobile, true)
  await layout(mobile, 'phone')
  await button(dialog(mobile), '查找 B').tap()
  await button(finder(mobile), '与 A 同一对话').tap()
  await layout(mobile, 'picker')
  await mobile.setViewportSize({ width: 320, height: 650 })
  await button(finder(mobile), '与 A 同一对话').tap()
  await query(mobile).fill('终稿')
  await layout(mobile)
  await query(mobile).fill('56')
  await finder(mobile).locator('.tp-row').tap()
  await finder(mobile).waitFor({ state: 'detached' })
  await dialog(mobile).getByText('未记录图片').waitFor()
  await layout(mobile)
  assert.deepEqual(await pair(mobile), [A.id, extra[0].id])
  await button(dialog(mobile), '关闭跨轮对比').tap()
  await dialog(mobile).waitFor({ state: 'detached' })
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 390, height: 844 })
  await button(mobile.locator('.turn-rail'), '跨轮对比').tap()
  await button(dialog(mobile), '滑动对照').waitFor()
  await pick(mobile, 'A')
  await query(mobile).fill('环月海报')
  await layout(mobile, 'night')
  await mobile.setViewportSize({ width: 700, height: 320 })
  await layout(mobile)
  await closeFinder(mobile)
  await layout(mobile)
  await pick(mobile, 'B')
  await mobile.evaluate(() => history.back())
  await finder(mobile).waitFor({ state: 'detached' })
  await pick(mobile, 'A')
  client.denied = true
  await sync(mobile)
  await finder(mobile).waitFor({ state: 'detached' })
  await dialog(mobile).waitFor({ state: 'detached' })
  assert.deepEqual(writes, [])
  assert.ok(pages.every((p) => p.details.length < project.length))
  console.log(
    '✓ Mobile history, oversized labels and narrow/landscape/night layouts, revocation, no control writes',
  )
})
