import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

async function snapshot(page, tag) {
  await inspect(page)
  assert.deepEqual(
    await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '.rs-guide,.rs-match,.rs-body,.rs-dialog,.rs-dialog footer,.records,.rs-excerpts li',
        ),
      )
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    ),
    [],
  )
  if (tag && process.env.ORBIT_570_SHOTS === '1') {
    const dir = '.local/v570'
    await mkdir(dir, { recursive: true })
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(dir + '/' + tag + '570.webp')
  }
}
const deferred = (expectRequest = false) => {
  let resume
  const wait = new Promise((done, reject) => {
    const timer = expectRequest
      ? setTimeout(() => reject(new Error('Expected a search read')), 12000)
      : undefined
    resume = () => {
      clearTimeout(timer)
      done()
    }
  })
  return { wait, resume }
}
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea, hall] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  // The genuine endpoint accepts the original {q} request and still returns IDs.
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const real = await call('search', { q: source.title })
  assert(real.includes(source.id))
  const original = await call('task/' + source.id)
  const covers = board.tasks.map((t) => t.cover).filter(Boolean)
  const base = board.tasks.filter((t) => t.state === 'done')
  const ids = base.slice(0, 6).map((t) => t.id)
  const samples = [
    [sea, '绘制潮汐预报曲线', '完成海岸线与时刻标记，支持查看每小时的数据。'],
    [sky, '优化观测站时间轴', '叠加潮汐周期，标出适合观测的时段。'],
    [hall, '补齐海洋展区导览', '完成展区导览页，补充近海环境与交互展项的介绍。'],
    [sea, '统一站点数据格式', '清理缺失项，统一站点名与测量单位。'],
    [hall, '修改第二展厅的图例', '完成展厅示意图，补充参观路线与图例。'],
    [sky, '整理观测夜报', '更新观测日志的图表配色与标题。'],
  ]
  const tasks = samples.map(([project, title, summary], i) => ({
    ...base[i],
    project,
    title,
    summary,
    brief: null,
    step: null,
    number: i + 2,
    rev: 'sample-' + i,
    cover: i < 3 ? covers[i % covers.length] : null,
    imageCount: i < 3 ? 1 : 0,
  }))
  const input = (page) => page.getByLabel('搜索任务', { exact: true })
  const cards = (page) => page.locator('.records .task')
  const byId = (page, i) => page.locator('.records .task[data-id="' + ids[i] + '"]')
  const why = (page, i) => byId(page, i).locator('.rs-match')
  const sheet = (page) => page.getByRole('dialog', { name: '核对命中' })
  const search = async (page, query) => {
    await input(page).fill(query)
    await input(page).blur()
  }
  const writes = [],
    details = [],
    queries = []
  let next,
    late,
    broken = false,
    newer = false,
    revision = 1,
    answer,
    freeze
  async function install(page) {
    let sent = 0
    await page.route('**/api/board*', async (route) => {
      // Let the fixture issue its own 304. WebKit cannot synthesize that response.
      const headers = route.request().headers()
      if (sent === revision && headers['if-none-match']) return route.continue()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await route.fetch({ headers })
      const data = await response.json()
      sent = revision
      return route.fulfill({ response, json: { ...data, tasks } })
    })
    await page.route('**/api/search', async (route) => {
      const req = route.request(),
        { q } = req.postDataJSON()
      assert.equal(req.method(), 'POST')
      assert.deepEqual(req.postDataJSON(), { q })
      queries.push(q)
      const send = (json) => route.fulfill({ json })
      if (next) {
        const job = next
        next = undefined
        job.seen.resume()
        await job.ready.wait
        return send(job.response)
      }
      if (q === '连接' && broken) return route.fulfill({ status: 503, json: { error: 'test' } })
      if (q === '潮汐') return send([...ids, 'not-visible'])
      if (q === '潮汐 数据') return send([ids[0], ids[3]])
      if (q === '重新核对') return send(answer ?? [ids[0]])
      if (q === '连接') return send([ids[1]])
      if (q === 'TRACK.TS') return send([ids[2]])
      if (q === '图例') return send([ids[4]])
      return send([])
    })
    await page.route('**/api/task/*', async (route) => {
      const req = route.request()
      assert.equal(req.method(), 'GET')
      const id = req.url().split('/').at(-1)
      const row = tasks.find((t) => t.id === id)
      assert(row)
      details.push(id)
      if (late) {
        const item = late
        late = undefined
        item.seen.resume()
        await item.ready.wait
      }
      if (freeze) return route.abort()
      const data = {
        ...original,
        ...row,
        thread: newer ? 'changed-thread' : row.thread,
        requests: [{ text: '在海洋展区加入潮汐互动面板，展示涨潮与落潮的规律。' }],
        notes: [{ text: '正在对齐潮汐曲线和展项的刻度。' }],
        result: '已完成展区潮汐互动面板，支持按时段查看水位变化。',
        plan: [{ text: '核对展项数据' }],
        conversation: '海洋展区导览',
        changes: [{ name: 'track.ts', kind: 'update', time: row.updated, edits: 1, add: 1, del: 0 }],
        images: [{ ...covers[0], name: '潮汐观测图.webp' }],
        artifacts: [],
      }
      // Plain turns can omit rev.
      delete data.rev
      return route.fulfill({ json: data })
    })
    await page.route('**/api/control/**', (r) => {
      if (!['summary', 'hub', 'status'].includes(r.request().url().split('/').at(-1)))
        writes.push(r.request().url())
      return r.fallback()
    })
    await page.reload()
    await page.locator('.orbit-hero').waitFor()
  }
  function delay(response) {
    const job = { response, seen: deferred(true), ready: deferred() }
    next = job
    return job
  }
  await pc.keyboard.press('Control+k')
  await search(pc, source.title)
  await pc.locator('.records .task[data-id="' + source.id + '"] .rs-match').click()
  await sheet(pc).getByText('标题', { exact: true }).waitFor()
  await button(sheet(pc), '返回结果').click()
  await install(pc)
  await pc.keyboard.press('Control+k')
  await search(pc, '潮汐')
  await why(pc, 5).waitFor()
  assert.equal(await cards(pc).count(), 6)
  assert.deepEqual(details, [])
  assert.match(await why(pc, 0).innerText(), /标题.*项目/)
  assert.match(await why(pc, 1).innerText(), /摘要/)
  assert.match(await why(pc, 2).innerText(), /详情匹配/)
  await snapshot(pc, 'findwide')
  await input(pc).press('ArrowDown')
  assert(
    await byId(pc, 0)
      .locator('.stretch')
      .evaluate((el) => el === document.activeElement),
  )
  await pc.keyboard.press('ArrowDown')
  assert(
    await byId(pc, 1)
      .locator('.stretch')
      .evaluate((el) => el === document.activeElement),
  )
  await pc.keyboard.press('ArrowUp')
  await pc.keyboard.press('ArrowUp')
  assert(await input(pc).evaluate((el) => el === document.activeElement))
  await why(pc, 2).press('Enter')
  await sheet(pc).locator('.rs-excerpts').waitFor()
  assert.deepEqual(details, [ids[2]])
  for (const name of ['任务请求', '进展', '结果', '图片名'])
    await sheet(pc).getByText(name, { exact: true }).waitFor()
  assert.equal(await sheet(pc).locator('mark').count(), 4)
  await pc.keyboard.press('Escape')
  await sheet(pc).waitFor({ state: 'detached' })
  assert.equal(await input(pc).inputValue(), '潮汐')
  assert(await why(pc, 2).evaluate((el) => document.activeElement === el))
  const old = delay([ids[2]])
  await input(pc).fill('另一组')
  assert.equal(await cards(pc).count(), 0)
  assert.equal(await pc.locator('.empty').count(), 0)
  await old.seen.wait
  await search(pc, '潮汐')
  await why(pc, 5).waitFor()
  old.ready.resume()
  await pc.waitForTimeout(250)
  assert.equal(await cards(pc).count(), 6)
  const slow = delay([ids[0]])
  await search(pc, '图例')
  await slow.seen.wait
  await button(pc, '重新搜索').waitFor()
  assert.equal(await cards(pc).count(), 0)
  await button(pc, '重新搜索').press('Enter')
  await why(pc, 4).waitFor()
  slow.ready.resume()
  await pc.waitForTimeout(250)
  assert.equal(await byId(pc, 0).count(), 0)
  broken = true
  await search(pc, '连接')
  await pc.locator('.rs-error').waitFor()
  assert.equal(await cards(pc).count(), 0)
  broken = false
  await button(pc, '重新搜索').click()
  await why(pc, 1).waitFor()
  await search(pc, '不存在的短语')
  await pc.locator('.records .empty').waitFor()
  assert.equal(await cards(pc).count(), 0)
  await search(pc, '潮汐 数据')
  await why(pc, 0).waitFor()
  await pc.getByLabel('按项目筛选').selectOption(sky)
  await button(pc, '清除筛选').click()
  assert.equal(await cards(pc).count(), 2)
  assert.equal(await input(pc).inputValue(), '潮汐 数据')
  console.log(
    '✓ real ID contract, immediate invalidation, delayed replies, same-text retry, failure and legacy filters',
  )
  await search(pc, 'TRACK.TS')
  await why(pc, 2).click()
  await sheet(pc).getByText('改动文件').waitFor()
  assert.equal(await sheet(pc).locator('mark').innerText(), 'track.ts')
  await button(sheet(pc), '打开任务').click()
  await pc.waitForURL('**/#task=' + ids[2])
  await pc.goBack()
  await why(pc, 2).waitFor()
  newer = true
  await why(pc, 2).click()
  await sheet(pc)
    .getByText(/任务已更新/)
    .waitFor()
  assert.equal(await sheet(pc).locator('.rs-excerpts').count(), 0)
  assert(await button(sheet(pc), '打开任务').isDisabled())
  await button(sheet(pc), '返回结果').click()
  newer = false
  freeze = true
  await why(pc, 2).click()
  await button(sheet(pc), '重试').waitFor()
  freeze = false
  await button(sheet(pc), '重试').click()
  await sheet(pc).getByText('改动文件').waitFor()
  await button(sheet(pc), '返回结果').click()
  const pending = { ready: deferred(), seen: deferred(true) }
  late = pending
  await why(pc, 2).click()
  await pending.seen.wait
  await button(sheet(pc), '返回结果').click()
  pending.ready.resume()
  await search(pc, '重新核对')
  await why(pc, 0).waitFor()
  const sync = delay([ids[1]])
  tasks[0] = { ...tasks[0], rev: 'new-revision' }
  revision++
  await pc.evaluate(() => window.dispatchEvent(new Event('online')))
  await sync.seen.wait
  assert.equal(await cards(pc).count(), 0)
  tasks[1] = { ...tasks[1], rev: 'again' }
  revision++
  answer = [ids[2]]
  const changed = pc.waitForResponse((r) => r.url().includes('/api/board') && r.status() === 200)
  await pc.evaluate(() => window.dispatchEvent(new Event('online')))
  await changed
  await pc.waitForTimeout(80)
  sync.ready.resume()
  await why(pc, 2).waitFor()
  assert.equal(await byId(pc, 1).count(), 0)
  assert.equal(await pc.locator('.rs-dialog').count(), 0)
  assert.equal(queries.filter((q) => q === '重新核对').length, 3)
  await search(pc, 'TRACK.TS')
  await why(pc, 2).click()
  await sheet(pc).getByText('改动文件').waitFor()
  tasks[2] = { ...tasks[2], rev: 'changed-again' }
  revision++
  await pc.evaluate(() => window.dispatchEvent(new Event('online')))
  await sheet(pc).waitFor({ state: 'detached' })
  await why(pc, 2).waitFor()
  assert.equal(await pc.locator('.rs-excerpts').count(), 0)
  console.log(
    '✓ snippets fetched on request only, changed identity blocked, correct task, polling and keyboard',
  )
  await install(mobile)
  await mobile.setViewportSize({ width: 390, height: 916 })
  await mobile.locator('.search-open').click()
  await search(mobile, '潮汐')
  await why(mobile, 2).waitFor()
  await button(mobile, '列表视图').click()
  await snapshot(mobile, 'findphone')
  await why(mobile, 2).click()
  await sheet(mobile).locator('mark').first().waitFor()
  await snapshot(mobile, 'findsource')
  await button(sheet(mobile), '返回结果').click()
  await mobile.evaluate(() => document.querySelector('.theme-btn').click())
  await mobile.setViewportSize({ width: 320, height: 824 })
  await why(mobile, 2).click()
  await sheet(mobile).locator('mark').first().waitFor()
  await snapshot(mobile, 'finddark')
  await mobile.setViewportSize({ width: 710, height: 320 })
  await snapshot(mobile)
  await button(sheet(mobile), '返回结果').click()
  await mobile.setViewportSize({ width: 320, height: 730 })
  await snapshot(mobile)
  await search(mobile, '不存在的短语')
  await mobile.locator('.records .empty').waitFor()
  await snapshot(mobile)
  broken = true
  await search(mobile, '连接')
  await button(mobile, '重新搜索').waitFor()
  await snapshot(mobile, 'findretry')
  assert.deepEqual(writes, [])
  console.log('✓ 320px, mobile portrait/landscape, day/night and no control writes')
}, 'control')
