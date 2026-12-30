// Disposable loopback data. Start with the standard projects for real details,
// then introduce collisions and long histories that the demo never generates.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const toggle = (p) => button(p, '按对话')
  const panel = (p) => p.getByRole('region', { name: '按对话查看任务记录' })
  const cards = (p) => panel(p).locator('.rt-card')
  const enter = async (p) => {
    await p
      .locator(p === pc ? '.main-nav' : '.mobile-nav')
      .getByText(p === pc ? '任务记录' : '记录', { exact: true })
      .click()
    await toggle(p).waitFor()
    assert.equal(await toggle(p).getAttribute('aria-pressed'), 'false')
    await toggle(p).press('Enter')
    await panel(p).waitFor()
  }
  const labels = (rows) => rows.evaluateAll((nodes) => nodes.map((b) => b.title))
  const names = (rows) => rows.map((t) => t.title)
  const byThread = (rows, t) => rows.filter((u) => u.project === t.project && u.thread === t.thread)
  const firsts = (rows) => rows.filter((t) => byThread(rows, t)[0] === t)
  const leading = (p) => panel(p).locator('.rt-turn[data-lead="true"] .rt-open')
  async function check(p, width, height, label = '') {
    await p.setViewportSize({ width, height })
    await p.mouse.move(5, 5)
    await p.evaluate(() => window.scrollTo(0, 0))
    await inspect(p)
    assert.deepEqual(
      await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.tools,.tool-right,.rt-panel,.rt-groups,.rt-card,.rt-turn,.rt-facts,.rt-open,.rt-copy,.rt-rounds,.rt-card header,.rt-card footer',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_590_SHOTS) {
      await p.evaluate(() =>
        Promise.all(
          [...document.querySelectorAll('.rt-card img')]
            .filter((img) => img.clientWidth && img.getBoundingClientRect().top < innerHeight)
            .map((img) => img.decode()),
        ),
      )
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_590_SHOTS + '/history' + label + '590.webp')
    }
  }
  async function detail(p, item, t, group) {
    const reply = p.waitForResponse((r) => r.url().endsWith('/api/task/' + t.id))
    await item.press('Enter')
    assert.equal((await reply).status(), 200)
    const dialog = p.getByRole('dialog', { name: '任务详情' })
    await dialog.getByRole('heading', { name: t.title, exact: true }).waitFor()
    assert.equal(new URL(p.url()).hash, '#task=' + t.id)
    await dialog.getByRole('button', { name: /同一对话/ }).click()
    const list = dialog.locator('.thread-list')
    await list.waitFor()
    assert.deepEqual(await list.locator('strong').allTextContents(), names(group))
    assert.equal(await list.locator('[aria-current] strong').innerText(), t.title)
    await button(dialog, '关闭任务详情').click()
    await dialog.waitFor({ state: 'detached' })
  }
  const first = board.tasks[0]
  const turns = byThread(board.tasks, first)
  for (const p of [pc, mobile]) {
    await enter(p)
    assert.deepEqual(await labels(leading(p)), names(firsts(board.tasks)))
    assert.equal(await panel(p).locator('.rt-open').count(), firsts(board.tasks).length)
    const card = cards(p).first()
    await card.locator('header button').click()
    assert.deepEqual(await labels(card.locator('.rt-open')), names(turns))
    assert.equal(await card.locator('header button').getAttribute('aria-expanded'), 'true')
  }
  await check(pc, 1440, 990, 'desk')
  await check(mobile, 390, 992, 'phone')
  await detail(mobile, cards(mobile).first().locator('.rt-open').nth(1), turns[1], turns)
  assert.equal(await cards(mobile).first().locator('.rt-open').count(), turns.length)
  await mobile.locator('.theme-btn').click()
  await check(mobile, 320, 820, 'small')
  for (const width of [360, 375, 430, 600, 730, 768, 992, 1200]) await check(mobile, width, 860)
  await mobile.setViewportSize({ width: 430, height: 910 })
  await mobile.locator('.theme-btn').click()
  await mobile.getByLabel('按项目筛选').selectOption(sky)
  await mobile.locator('.filters button').filter({ hasText: '已完成' }).click()
  await button(mobile, '有图片').click()
  const hit = board.tasks.filter((t) => t.project === sky && t.state === 'done' && t.imageCount > 0)
  assert.deepEqual(await labels(leading(mobile)), names(firsts(hit)))
  await mobile.locator('.sort-btn').filter({ hasText: '最近更新' }).click()
  const oldest = [...hit].reverse()
  assert.deepEqual(await labels(leading(mobile)), names(firsts(oldest)))
  const active = cards(mobile).first()
  await active.locator('header button').click()
  assert.deepEqual(await labels(active.locator('.rt-open')), names(byThread(oldest, oldest[0])))
  await check(mobile, 430, 930, 'filtered')
  await check(mobile, 320, 760)
  await mobile.getByLabel('按更新时间筛选').selectOption('2')
  assert.equal(await panel(mobile).locator('.rt-rounds').count(), 0)
  await mobile.locator('.tools .reset-btn').click()
  assert.deepEqual(await labels(leading(mobile)), names(firsts(board.tasks)))
  await button(mobile, '列表视图').click()
  await mobile.locator('.records .tasks.list').waitFor()
  await toggle(mobile).click()
  await toggle(mobile).click()
  await mobile.locator('.records .tasks.list').waitFor()
  await toggle(mobile).click()
  await mobile.locator('.mobile-nav').getByText('收藏', { exact: true }).click()
  assert.equal(await toggle(mobile).count(), 0)
  await enter(mobile)
  await mobile.reload()
  await mobile.locator('.orbit-hero').waitFor()
  await enter(mobile)
  await toggle(mobile).click()
  await mobile.locator('.records .tasks.list').waitFor()

  await pc.locator('.folders button').filter({ hasText: '星图工作室' }).click()
  assert.equal(await toggle(pc).count(), 0)
  await enter(pc)
  await pc.getByLabel('搜索任务', { exact: true }).fill('星图')
  await pc.locator('.records h1').filter({ hasText: '搜索结果' }).waitFor()
  assert.equal(await toggle(pc).count(), 0)

  const source = turns[1]
  const base = await call('task/' + source.id)
  let i = 0
  const make = (project, thread, number, title = '核对观测时间') => {
    const id = (++i).toString(16).padStart(24, '0')
    const updated = Date.now() - i * 86400000
    return {
      ...source,
      project,
      thread,
      number,
      title,
      id,
      updated,
      started: updated - 60000,
      end: updated,
      rev: id,
    }
  }
  const a = make(sky, 'same', 16)
  const b = make(sea, 'same', 2)
  const c = make(sky, 'another', 1)
  const none = [make(sky, '', 1, '未关联甲'), make(sky, '', 1, '未关联乙')]
  const previous = make(sea, 'same', 1, '海岸时间')
  const older = Array.from({ length: 15 }, (_, i) => make(sky, 'same', 15 - i, '星图时间 ' + (15 - i)))
  const extra = Array.from({ length: 21 }, (_, n) => make(sky, 'other-' + n, 1, '观测记录 ' + (n + 1)))
  const tasks = [a, b, c, ...none, previous, ...older, ...extra]
  const packet = { ...board, tasks }
  await pc.route('**/api/board*', (r) => r.fulfill({ json: packet }))
  await pc.route('**/api/task/*', (r) => {
    const task = tasks.find((t) =>
      r
        .request()
        .url()
        .endsWith('/' + t.id),
    )
    return task ? r.fulfill({ json: { ...base, ...task } }) : r.abort()
  })
  await pc.reload()
  await pc.locator('.orbit-hero').waitFor()
  await enter(pc)
  assert.equal(await cards(pc).count(), 18)
  const groups = cards(pc)
  const long = groups.first()
  const another = groups.nth(1)
  assert.deepEqual(await labels(leading(pc)).then((names) => names.slice(0, 3)), [a.title, b.title, c.title])
  assert.equal(await groups.nth(2).locator('header button').count(), 0)
  await another.locator('header button').click()
  assert.deepEqual(await labels(another.locator('.rt-open')), [b.title, previous.title])
  await detail(pc, another.locator('.rt-open').first(), b, [b, previous])
  for (const [index, t] of none.entries()) {
    const sole = groups.nth(3 + index)
    assert.equal(await sole.locator('header button').count(), 0)
    await detail(pc, sole.locator('.rt-open'), t, [t])
  }
  await long.locator('header button').press('Space')
  assert.equal(await long.locator('.rt-open').count(), 7)
  const more = long.getByRole('button', { name: /加载更多轮次/ })
  for (const [prior, count] of [
    [7, 13],
    [13, 16],
  ]) {
    await more.press('Enter')
    assert.equal(await long.locator('.rt-open').count(), count)
    assert.equal(await pc.evaluate(() => document.activeElement.title), older[prior - 1].title)
  }
  assert.deepEqual(await labels(long.locator('.rt-open')), names([a, ...older]))
  await detail(pc, long.locator('.rt-open').last(), older.at(-1), [a, ...older])
  await button(long, '收起对话').press('Enter')
  assert.equal(await long.locator('header button').evaluate((b) => b === document.activeElement), true)
  await panel(pc)
    .getByRole('button', { name: /加载更多对话/ })
    .press('Enter')
  assert.equal(await cards(pc).count(), 5 + extra.length)
  assert.equal(await pc.evaluate(() => document.activeElement.title), extra[13].title)
  await pc.getByLabel('按更新时间筛选').selectOption('2')
  assert.deepEqual(await labels(leading(pc)), names([a, b, c, ...none]))
  assert.equal(await long.locator('header button').count(), 0)
  await another.locator('header button').click()
  assert.deepEqual(await labels(another.locator('.rt-open')), [b.title, previous.title])
  console.log(
    '✓ history-only conversation groups, exact project and thread, filtered ordering, keyboard paging, original detail, unlinked turns and responsive layouts',
  )
}, 'control')
