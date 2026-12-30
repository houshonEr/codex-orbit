// Isolated demo only. Read the two original detail views before testing extra projects.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const tasks = board.tasks
    .filter((t) => t.state === 'done')
    .sort((a, b) => (b.end || b.updated) - (a.end || a.updated))
  const projects = Array.from(new Set(tasks.map((t) => t.project)))
  const block = (p) => p.locator('.recent-finish')
  const grouped = (p) => block(p).getByRole('button', { name: /^按项目/ })
  const cards = (p) => block(p).locator('.cr-card')
  const detail = (p) => p.getByRole('dialog', { name: '任务详情' })
  const setup = async (p) => {
    await button(block(p), '按时间').waitFor()
    assert.equal(await block(p).locator('.task').count(), 6)
    await grouped(p).click()
    await cards(p).first().waitFor()
    assert.equal(await cards(p).count(), projects.length)
    for (const [i, id] of projects.entries()) {
      const current = tasks.find((t) => t.project === id)
      const row = cards(p).nth(i)
      assert.equal(await row.locator('h3').textContent(), board.projects.find((pr) => pr.id === id).name)
      assert.equal(await row.locator('h4').textContent(), current.title)
    }
  }
  async function check(p, width, height, name) {
    await p.setViewportSize({ width, height })
    await block(p).evaluate((el) =>
      window.scrollBy(0, el.getBoundingClientRect().top - (innerWidth < 768 ? 68 : 92)),
    )
    await inspect(p)
    const issues = await block(p).evaluate((el) =>
      Array.from(
        el.querySelectorAll(
          '.cr-wrap,.cr-card,.cr-actions,.cr-copy,.cr-switch,.cr-more,.cr-result,.cr-line,button',
        ),
      )
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
        .map((e) => e.className),
    )
    assert.deepEqual(issues, [], String(width))
    if (name && process.env.ORBIT_RESULTS === '1') {
      const dir = '.local/v560'
      await mkdir(dir, { recursive: true })
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .flatten({ background: '#f5f1e6' })
        .webp({ quality: 93 })
        .toFile(dir + '/recent' + name + '560.webp')
    }
  }
  await setup(pc)
  await check(pc, 1440, 960, 'desk')
  const first = cards(pc).first()
  await first.locator('.cr-more').focus()
  await pc.keyboard.press('Enter')
  const expected = tasks.filter((t) => t.project === projects[0]).slice(0, 3)
  assert.deepEqual(
    await first.locator('h4').allTextContents(),
    expected.map((t) => t.title),
  )
  assert.deepEqual(
    await first.locator('.cr-relation').allTextContents(),
    expected.slice(1).map((t) => (t.thread === expected[0].thread ? '同一对话' : '另一对话') + ' · '),
  )
  await button(first.locator('.cr-result').nth(1), '查看回复').click()
  await detail(pc).locator('.result').waitFor()
  assert.ok((await detail(pc).innerText()).includes(expected[1].title))
  assert.match(await detail(pc).locator('.detail-tabs [aria-pressed=true]').innerText(), /任务结果/)
  await button(detail(pc), '关闭任务详情').click()
  await detail(pc).waitFor({ state: 'detached' })
  await first.locator('.cr-result').last().getByTitle('查看本轮改动').click()
  await detail(pc).locator('.changes').waitFor()
  assert.ok((await detail(pc).innerText()).includes(expected.at(-1).title))
  assert.match(await detail(pc).locator('.detail-tabs [aria-pressed=true]').innerText(), /文件/)
  await button(detail(pc), '关闭任务详情').click()
  await detail(pc).waitFor({ state: 'detached' })
  await first.locator('.cr-more').click()
  assert.equal(await first.locator('h4').count(), 1)
  await button(block(pc), '按时间').click()
  assert.equal(await block(pc).locator('.task').count(), 6)
  await setup(mobile)
  await check(mobile, 390, 844, 'phone')
  await cards(mobile).first().locator('.cr-more').click()
  await check(mobile, 390, 890, 'turns')
  await mobile.locator('.theme-btn').click()
  await check(mobile, 360, 810, 'night')
  for (const [w, h] of [
    [320, 570],
    [680, 320],
    [768, 980],
    [1050, 780],
    [1680, 920],
  ])
    await check(mobile, w, h)
  const synthetic = structuredClone(board)
  for (let i = 0; i < 10; i++) {
    const project = 'local-recap-' + i
    synthetic.projects.push({ id: project, name: i < 2 ? '同名项目' : '展览工作室'.repeat(14) + i })
    synthetic.tasks.push({
      ...tasks[0],
      id: project,
      thread: project,
      project,
      number: 1,
      summary: '测'.repeat(350),
      title: '归档说明' + i + 'A'.repeat(120),
      end: Date.now() - 10000 + i,
      cover: null,
      files: i === 0 ? 0 : 123456,
      added: 1000000,
      removed: 2000000,
      hasResult: i !== 0,
    })
  }
  await pc.route('**/api/board*', (r) => r.fulfill({ json: synthetic }))
  await pc.reload()
  await grouped(pc).click()
  await cards(pc).first().waitFor()
  assert.equal(await cards(pc).count(), 6)
  while (await block(pc).locator('.cr-next').count()) {
    const first = await cards(pc).count()
    await block(pc).locator('.cr-next').press('Enter')
    const action = cards(pc).nth(first).locator('.cr-actions button').first()
    await action.waitFor()
    assert.ok(await action.evaluate((el) => el === document.activeElement))
  }
  assert.equal(await cards(pc).count(), projects.length + 10)
  const names = cards(pc).filter({ hasText: '同名项目' })
  assert.equal(await names.count(), 2)
  assert.equal(await names.locator('.cr-actions [title]').count(), 1)
  assert.equal(await button(names, '查看本轮').count(), 1)
  for (const width of [1440, 820, 390, 320]) await check(pc, width, 844)
  console.log(
    '✓ completed turns by project, exact reply and changes, keyboard, project identity, long names, load more, 320–1680 px and dark mode',
  )
})
