// Real loopback fixture first; then injected responses for races and duplicate names.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const { entries } = await call('project/' + sky + '/files')
  const files = (p) => p.getByRole('region', { name: '文件汇总' })
  const picker = (p) => files(p).getByLabel('选择任务轮次')
  const names = (p) => files(p).locator('summary code').allTextContents()
  const entry = (p, path) =>
    files(p)
      .locator('details')
      .filter({ has: p.getByText(path, { exact: true }) })
  const total = async (p, add, del) => {
    assert.deepEqual(await files(p).locator('.desk-section-head .diff > *').allTextContents(), [
      '+' + add,
      '−' + del,
    ])
  }
  const tab = (p) => p.locator('.desk-tabs [data-tab="files"]')
  async function enter(p) {
    await p
      .locator(p === pc ? '.main-nav' : '.mobile-nav')
      .getByText(p === pc ? '项目一览' : '项目', { exact: true })
      .click()
    await p.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
    await tab(p).click()
    await files(p).waitFor()
  }
  async function check(p, width, height, label = '') {
    await p.setViewportSize({ width, height })
    await p.mouse.move(6, 7)
    await p.evaluate(() => {
      document.activeElement?.blur()
      const top = document.querySelector('.topbar').getBoundingClientRect().bottom
      const nav = document.querySelector('.desk-tabs').getBoundingClientRect().height
      const y = document.querySelector('.desk-files').getBoundingClientRect().top
      window.scrollBy(0, y - top - nav - 14)
    })
    await inspect(p)
    assert.deepEqual(
      await files(p).evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.desk-section-head,.desk-file-tools,.select-input,.ft-options,.ft-entry,summary,.diff,.ft-link,.ft-selected,.ft-title,.ft-options button',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
      ),
      [],
    )
    if (label && process.env.ORBIT_620_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_620_SHOTS + '/fileturn' + label + '620.webp')
  }
  async function open(p, target, task) {
    const response = p.waitForResponse((r) => r.url().endsWith('/api/task/' + task.id))
    await target.press('Enter')
    assert.equal((await response).status(), 200)
    const d = p.getByRole('dialog', { name: '任务详情' })
    await d.getByRole('heading', { name: task.title, exact: true }).waitFor()
    await d.locator('.detail-heading').filter({ hasText: '改动文件' }).waitFor()
    assert.equal(new URL(p.url()).hash, '#task=' + task.id)
    await button(d, '关闭任务详情').click()
    await d.waitFor({ state: 'detached' })
  }
  const common = 'styles/plate.css'
  const history = entries
    .filter((e) => e.changes.some((c) => c.name === common))
    .map((e) => ({
      task: board.tasks.find((t) => t.id === e.task),
      change: e.changes.find((c) => c.name === common),
    }))
    .sort((a, b) => b.change.time - a.change.time)
  for (const p of [pc, mobile]) {
    await enter(p)
    await button(files(p), '改动量').press('Enter')
    if (p === mobile) await files(p).locator('.ft-many').click()
    assert.equal((await names(p))[0], common)
    const row = entry(p, common)
    await row.locator('summary').press('Enter')
    await row.locator('.ft-link').first().waitFor()
    assert.deepEqual(
      await row.locator('.ft-title').allTextContents(),
      history.map((h) => h.task.title),
    )
    assert.deepEqual(
      await row.locator('.ft-number').allTextContents(),
      history.map((h) => '第 ' + h.task.number + ' 轮'),
    )
    assert.deepEqual(
      await row.locator('.ft-link .diff b').allTextContents(),
      history.map((h) => '+' + h.change.add),
    )
    assert.deepEqual(
      await row.locator('.ft-link .diff em').allTextContents(),
      history.map((h) => '−' + h.change.del),
    )
    assert.ok((await row.locator('.ft-link time').allTextContents()).every((t) => /年.*月.*日/.test(t)))
  }
  await check(pc, 1440, 1010, 'desk')
  await check(mobile, 390, 990, 'phone')
  await open(mobile, entry(mobile, common).locator('.ft-link').nth(1), history[1].task)
  await mobile.locator('.theme-btn').click()
  await check(mobile, 320, 820, 'small')
  for (const width of [360, 375, 430, 599, 760, 761, 900, 901, 1100]) await check(mobile, width, 910)
  await picker(mobile).selectOption(history[0].task.id)
  const one = entries.find((e) => e.task === history[0].task.id)
  assert.equal((await names(mobile)).length, one.changes.length)
  await total(mobile, history[0].task.added, history[0].task.removed)
  await entry(mobile, common).locator('summary').press('Space')
  await files(mobile).locator('.ft-link').waitFor()
  assert.equal(await files(mobile).locator('.ft-title').innerText(), history[0].task.title)
  await check(mobile, 320, 832)
  await mobile.setViewportSize({ width: 430, height: 930 })
  await mobile.locator('.theme-btn').click()
  await check(mobile, 430, 930, 'filter')

  const [oneTask, otherTask] = board.tasks.filter((t) => t.project === sky && t.files && t.state === 'done')
  const outside = board.tasks.find((t) => t.project === sea && t.files)
  const base = await call('task/' + oneTask.id)
  const commonName = 'src/ui/card.ts'
  const now = Math.floor(Date.now() / 60000) * 60000
  const change = (name, add, del, offset, edits = 1) => ({
    name,
    add,
    del,
    time: now + offset,
    edits,
    kind: 'update',
  })
  const make = (task, changes) => ({
    ...task,
    files: changes.length,
    added: changes.reduce((s, c) => s + c.add, 0),
    removed: changes.reduce((s, c) => s + c.del, 0),
    changes,
  })
  const a = make({ ...oneTask, title: '整理卡片', number: 3 }, [
    change(commonName, 8, 6, 1000, 3),
    change('docs/ui/card.ts', 1, 70, 2000),
    change('READ.md', 2, 1, 8000),
  ])
  const b = make({ ...otherTask, title: a.title, number: 3 }, [
    change(commonName, 13, 9, 4000),
    change('legacy/card.ts', 2, 1, 6000),
  ])
  const c = make(outside, [change('coast/chart.ts', 55, 37, 9000)])
  const empty = make({ ...oneTask, id: '2'.repeat(24), title: '未产生成功补丁' }, [])
  let tasks = [a, b, c, empty],
    inconsistent = false
  const urls = []
  await pc.route('**/api/board*', (r) => r.fulfill({ json: { ...board, tasks } }))
  await pc.route('**/api/project/*/files', (r) => {
    const url = new URL(r.request().url())
    const id = url.pathname.split('/').at(-2)
    assert.equal(r.request().method(), 'GET')
    urls.push(id)
    // The caller must independently scope task IDs, including extra records.
    const entries = tasks
      .filter((t) => t.changes.length)
      .map((t) => ({ task: t.id, changes: inconsistent ? t.changes.slice(1) : t.changes }))
    return r.fulfill({ json: { entries } })
  })
  await pc.route('**/api/task/*', (r) => {
    const id = r.request().url().split('/').at(-1)
    const task = tasks.find((t) => t.id === id)
    return task ? r.fulfill({ json: { ...base, ...task } }) : r.abort()
  })
  // A decoded response can still arrive after its controller was aborted.
  await pc.addInitScript(() => {
    const fetch = window.fetch.bind(window)
    window.pending = {}
    window.fetch = async (input, init) => {
      if (!window.hold || !String(input).endsWith('/files')) return fetch(input, init)
      const name = window.hold
      window.hold = ''
      const data = await (await fetch(input, init)).json()
      await new Promise((resolve) => {
        window.pending[name] = resolve
      })
      return Response.json(data)
    }
  })
  await pc.reload()
  await pc.locator('.orbit-hero').waitFor()
  await enter(pc)
  assert.deepEqual(await names(pc), ['READ.md', 'legacy/card.ts', commonName, 'docs/ui/card.ts'])
  await total(pc, 26, 87)
  const options = await picker(pc).locator('option').allTextContents()
  assert.equal(options.length, 3)
  assert.equal(new Set(options).size, 3)
  assert.equal(urls.length, 1)
  await button(files(pc), '改动量').click()
  assert.equal((await names(pc))[0], 'docs/ui/card.ts')
  await files(pc).locator('.ft-many').press('Space')
  assert.deepEqual(await names(pc), [commonName])
  await total(pc, 21, 15)
  const row = entry(pc, commonName)
  await row.locator('summary').click()
  await row.getByText('2 轮', { exact: true }).waitFor()
  await row.getByText('4 次改动', { exact: true }).waitFor()
  await open(pc, row.locator('.ft-link').first(), b)
  await open(pc, row.locator('.ft-link').last(), a)
  await picker(pc).selectOption(a.id)
  await pc.getByLabel('搜索文件').fill('CARD.TS')
  assert.deepEqual(await names(pc), ['docs/ui/card.ts', commonName])
  await pc.getByLabel('选择目录').selectOption('src/ui/')
  await total(pc, 8, 6)
  await entry(pc, commonName).locator('summary').click()
  await open(pc, entry(pc, commonName).locator('.ft-link'), a)
  await picker(pc).selectOption(b.id)
  await total(pc, 13, 9)
  await pc.getByLabel('选择目录').selectOption('docs/ui/')
  await files(pc).getByText('没有匹配的文件').waitFor()
  await button(files(pc), '清除筛选').click()
  await picker(pc).selectOption(b.id)
  await pc.getByLabel('选择目录').selectOption('legacy/')
  assert.deepEqual(urls, [sky])

  async function sync(hold = '') {
    await pc.evaluate((value) => {
      window.hold = value
    }, hold)
    const read = pc.waitForResponse((r) => r.url().endsWith('/files'))
    await button(pc, '立即同步').first().click()
    await read
    if (hold) await pc.waitForFunction((key) => !!window.pending[key], hold)
  }
  const refresh = (revision, name) => {
    tasks = [make({ ...a, rev: revision }, [change(name, 7, 6, 0)]), c, empty]
  }
  refresh('older', 'stale.ts')
  await sync('old')
  await pc.getByText('正在汇总文件改动').waitFor()
  assert.equal(await files(pc).count(), 0)
  refresh('current', 'current.ts')
  await sync()
  await files(pc).getByRole('status').filter({ hasText: '轮次和目录' }).waitFor()
  assert.equal(await picker(pc).inputValue(), '')
  assert.equal(await pc.getByLabel('选择目录').inputValue(), '')
  assert.deepEqual(await names(pc), ['current.ts'])
  await pc.evaluate(() => window.pending.old())
  await pc.waitForTimeout(120)
  assert.deepEqual(await names(pc), ['current.ts'])
  inconsistent = true
  refresh('unknown', 'unverified.ts')
  await sync()
  await pc.getByText('文件记录与任务列表暂不同步').waitFor()
  assert.equal(await files(pc).count(), 0)
  inconsistent = false
  await button(pc, '重试').click()
  await files(pc).waitFor()
  assert.deepEqual(await names(pc), ['unverified.ts'])
  const long = 'views/' + 'directory-'.repeat(13) + '/card.ts'
  tasks = [
    make({ ...a, rev: 'packed', title: '长标题'.repeat(28) }, [
      change(long, 9999999, 1234567, 80000),
      ...Array.from({ length: 34 }, (_, i) => change('shared/' + i + '.ts', 1, 0, i)),
    ]),
    ...Array.from({ length: 13 }, (_, i) =>
      make({ ...b, id: (300 + i).toString(16).padStart(24, '0'), number: i + 1 }, [change(long, 1, 0, i)]),
    ),
    c,
  ]
  await sync()
  await files(pc).waitFor()
  await total(pc, 10000046, 1234567)
  assert.equal((await names(pc)).length, 30)
  await button(files(pc), '加载更多文件').press('Enter')
  assert.equal((await names(pc)).length, 35)
  const packed = entry(pc, long)
  await packed.locator('summary').press('Enter')
  await packed.locator('.ft-next').waitFor()
  assert.equal(await packed.locator('.ft-link').count(), 12)
  await packed.locator('.ft-next').press('Enter')
  assert.equal(await packed.locator('.ft-link').count(), 14)
  assert.equal(
    await packed
      .locator('.ft-link')
      .nth(12)
      .evaluate((el) => el === document.activeElement),
    true,
  )
  await check(pc, 320, 790)
  await picker(pc).selectOption(a.id)
  await check(pc, 320, 790)
  await pc.setViewportSize({ width: 1440, height: 990 })
  refresh('leaving', 'old-project.ts')
  await sync('leaving')
  await pc.locator('.folders button').filter({ hasText: '潮汐观测站' }).click()
  await tab(pc).click()
  await files(pc).waitFor()
  await pc.evaluate(() => window.pending.leaving())
  await pc.waitForTimeout(150)
  assert.deepEqual(await names(pc), ['coast/chart.ts'])
  await total(pc, 55, 37)
  console.log(
    '✓ file turns, cumulative counts, sort, exact task and path, detached reads, retry, keyboard and night/mobile layouts',
  )
}, 'control')
