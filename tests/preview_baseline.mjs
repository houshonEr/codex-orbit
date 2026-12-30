// Disposable illustrated demo. All control actions are intercepted on both clients.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const initial = await call('control/status', { project: sky })
  const active = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const photos = board.archive.items
  const poster = (i) =>
    photos.find((p) => p.project === sky && p.name === '环月海报.png' && p.snapshot.version === i)
  const earliest = poster(1),
    blue = poster(2),
    prior = poster(3),
    current = poster(4)
  const task = (p) => board.tasks.find((t) => t.id === p.task)
  const moon = task(current)
  const copy = (p, id, version) => ({ ...p, id, task: blue.task, snapshot: { ...p.snapshot, version } })
  // Two more recorded versions with equal picture bytes. No full-size images
  // should be fetched until their individual baselines are explicitly chosen.
  const same = copy(current, 'same-as-current', 4)
  const repeat = copy(blue, 'same-as-third', 2)
  const versions = [earliest, repeat, blue, same, prior, current]
  versions.forEach((p, i) => {
    p.snapshot.version = i + 1
    p.snapshot.captured = Date.UTC(2026, 9, 23 + i, 2, 15 + i * 3, 12)
  })
  Object.assign(moon, { state: 'running', cover: current })
  const noise = [
    { ...copy(prior, 'other-art', 5), snapshot: { ...prior.snapshot, series: 'unrelated' } },
    { ...copy(prior, 'other-project', 5), project: sea },
    { ...copy(prior, 'input', 5), role: 'input' },
    { ...copy(prior, 'review', 5), role: 'review' },
    copy(prior, 'future', 7),
  ]
  board.archive.items = [...noise, ...photos, same, repeat]
  const requests = [],
    writes = []
  const rights = ['execute', 'interrupt', 'approve']
  const until = Date.now() + 3_600_000
  let revoked = false,
    missing = ''
  const hub = (local) => ({
    local,
    serverTime: Date.now(),
    activeProject: sky,
    activeTask: active.id,
    devices: [],
    setup: '',
    free: 0,
    projects: [sky, sea].map((project) => ({
      project,
      mode: project === sky ? 'active' : 'trusted',
      rights: !local && revoked ? ['execute'] : rights,
      until,
      ticket: 'unused',
      reason: '',
      tasks: [active, moon]
        .filter((t) => t.project === project)
        .map((t) => ({
          task: t.id,
          state: t.state,
          current: t === active,
          selectable: t !== active,
          approval: false,
        })),
    })),
  })
  async function enter(p, local) {
    await p.addInitScript(() => {
      if (navigator.connection)
        Object.defineProperty(navigator, 'connection', {
          value: Object.assign(new EventTarget(), { effectiveType: '4g' }),
          configurable: true,
        })
    })
    await p.route('**/api/board*', (r) => r.fulfill({ json: board }))
    await p.route('**/api/image/*', async (r) => {
      const url = new URL(r.request().url())
      const id = url.pathname.split('/').at(-1)
      if (url.searchParams.has('large')) {
        requests.push(id)
        if (id === missing) return r.fulfill({ status: 404, body: '' })
      }
      if (id === same.id || id === repeat.id) {
        url.pathname = '/api/image/' + (id === same.id ? current : blue).id
        return r.continue({ url: String(url) })
      }
      return r.fallback()
    })
    await p.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1]
      const send = (json) => r.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: [sky, sea].map((project) => ({
            project,
            trusted: true,
            enabled: project === sky,
            desktop: project === sky,
            rev: '1',
            running: 1,
            waiting: 0,
            queued: 0,
          })),
        })
      if (op === 'hub') return send(hub(local))
      if (op === 'status')
        return send(
          local
            ? initial
            : {
                ...initial,
                project: sky,
                serverTime: Date.now(),
                local: false,
                devices: [],
                device: '',
                enabled: true,
                rights,
                until,
                channel: 'sample',
                rev: '1',
                resumed: true,
                trust: { id: 'sample', project: sky, rights, until, device: '' },
                desktop: {
                  task: active.id,
                  state: 'ready',
                  supported: true,
                  token: 'active',
                  mobile: true,
                  selectable: true,
                  condition: 'locked',
                  lockReady: true,
                  lockAccess: true,
                  capabilities: ['steer'],
                },
              },
        )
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
  const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
  const preview = (p) => dialog(p, '任务速览')
  const pane = (p) => dialog(p, '成果图对照')
  const list = (p) => pane(p).getByRole('region', { name: '选择基准快照' })
  const slider = (p) => pane(p).getByRole('slider', { name: '拖动分界' })
  const option = (p, n) => list(p).getByRole('button', { name: new RegExp('^V' + n + '\\s') })
  const close = (p) => button(pane(p), '返回速览').click()
  const read = (p) => p.waitForResponse((r) => new URL(r.url()).pathname === '/api/board')
  async function view(p) {
    await p.locator('.hb-card').filter({ hasText: moon.title }).locator('.pv-trigger').click()
    await preview(p).getByRole('heading', { name: moon.title, exact: true }).waitFor()
  }
  async function pair(p, n) {
    const before = versions[n - 1]
    await pane(p).locator('.pv-stage[aria-busy=false]').waitFor()
    await pane(p)
      .getByRole('img', {
        name: before.name + ' · V' + n + ' · 第 ' + task(before).number + ' 轮',
        exact: true,
      })
      .waitFor()
    const ids = await pane(p)
      .getByRole('img')
      .evaluateAll((els) => els.map((el) => new URL(el.src).pathname.split('/').at(-1)))
    assert.deepEqual(ids, [current.id, before.id])
    assert.equal(
      await pane(p)
        .getByRole('button', { name: /接管|提交|定位|批准/ })
        .count(),
      0,
    )
    assert.deepEqual(writes, [])
  }
  async function start(p) {
    await preview(p).locator('.pv-compare-link').filter({ hasText: 'V5 → V6' }).click()
    await pair(p, 5)
  }
  async function choices(p, n = 5) {
    const reads = requests.length
    await button(pane(p), '更换基准').click()
    await option(p, n).waitFor()
    assert.equal(await option(p, n).getAttribute('aria-pressed'), 'true')
    assert.equal(await slider(p).count(), 0)
    assert.equal(requests.length, reads)
  }
  async function shot(p, label) {
    await inspect(p)
    assert.deepEqual(
      await pane(p).evaluate((root) =>
        [
          ...root.querySelectorAll(
            '.pv-compare,.pv-pair,.pv-baselines,.pv-baselines button,.pv-b-title,.popup-body',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_470_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_470_SHOTS + '/baseline' + label + '470.webp')
  }
  await enter(pc, true)
  await view(pc)
  await start(pc)
  await choices(pc)
  assert.deepEqual(await list(pc).locator('strong').allTextContents(), ['V5', 'V4', 'V3', 'V2', 'V1'])
  await option(pc, 4).getByText('与当前版相同').waitFor()
  await option(pc, 2).getByText('与V3相同').waitFor()
  await option(pc, 1)
    .getByText(/2026 年 10 月 23 日 10:15:12/)
    .waitFor()
  await shot(pc, 'desk')
  await pc.keyboard.press('ArrowDown')
  await pc.waitForFunction(() => document.activeElement?.querySelector('strong')?.textContent === 'V4')
  await pc.keyboard.press('Escape')
  await pair(pc, 5)
  await choices(pc)
  await pc.keyboard.press('End')
  await pc.keyboard.press('Enter')
  await pair(pc, 1)
  await pc.keyboard.press('ArrowLeft')
  assert.equal(await slider(pc).inputValue(), '49')
  await shot(pc, 'wide')
  await close(pc)
  await pc.waitForFunction(() => document.activeElement?.classList.contains('pv-compare-link'))
  await start(pc)
  await choices(pc)
  await option(pc, 4).click()
  await pair(pc, 4)
  await pane(pc).getByText('两版图片内容相同').waitFor()
  await close(pc)
  await enter(mobile, false)
  await mobile.setViewportSize({ width: 390, height: 940 })
  await mobile.locator('.hb-current').click()
  await button(mobile, '跨项目切换').click()
  await mobile.getByLabel('搜索可接管任务').fill('环月')
  await mobile.getByRole('button', { name: /任务速览 · 星图工作室/ }).click()
  await start(mobile)
  await choices(mobile)
  await shot(mobile, 'list')
  await option(mobile, 1).click()
  await pair(mobile, 1)
  const box = await slider(mobile).boundingBox()
  await mobile.touchscreen.tap(box.x + box.width * 0.35, box.y + box.height / 2)
  assert.ok(Number(await slider(mobile).inputValue()) < 45)
  await shot(mobile, 'early')
  await mobile.setViewportSize({ width: 844, height: 390 })
  await choices(mobile, 1)
  await shot(mobile, 'land')
  await option(mobile, 3).click()
  await pair(mobile, 3)
  await shot(mobile)
  // Sorting and changes to unrelated snapshots must not replace the chosen pair.
  board.archive.items.reverse()
  await read(mobile)
  await pair(mobile, 3)
  await mobile.setViewportSize({ width: 320, height: 710 })
  await choices(mobile, 3)
  await shot(mobile)
  await option(mobile, 1).click()
  await pair(mobile, 1)
  const original = earliest.snapshot.captured
  earliest.snapshot.captured += 1
  await preview(mobile)
    .getByText(/已退出对照/)
    .waitFor()
  assert.equal(await pane(mobile).count(), 0)
  earliest.snapshot.captured = original
  await read(mobile)
  await start(mobile)
  await choices(mobile)
  // Use an uncached baseline to force an image read on both browser engines.
  missing = repeat.id
  await option(mobile, 2).click()
  await preview(mobile)
    .getByText(/无法读取/)
    .waitFor()
  assert(requests.includes(missing))
  missing = ''
  await start(mobile)
  await choices(mobile)
  // Ambiguous version keys and archived turns cannot be selected.
  board.archive.items.push(copy(blue, 'duplicate', 3))
  task(earliest).archived = true
  await option(mobile, 3).waitFor({ state: 'hidden' })
  assert.equal(await option(mobile, 1).count(), 0)
  assert.equal(await list(mobile).getByRole('button').count(), 3)
  board.archive.items.pop()
  task(earliest).archived = false
  await option(mobile, 3).waitFor()
  await option(mobile, 3).click()
  await pair(mobile, 3)
  await choices(mobile, 3)
  revoked = true
  await preview(mobile).getByRole('alert').waitFor()
  assert.equal(await pane(mobile).count(), 0)
  await button(preview(mobile), '返回列表').click()
  assert.equal(await mobile.getByLabel('搜索可接管任务').inputValue(), '环月')
  await button(preview(pc), '定位卡片').click()
  await pc.locator('.theme-btn').click()
  await view(pc)
  await start(pc)
  await choices(pc)
  await option(pc, 1).click()
  await pair(pc, 1)
  await shot(pc, 'dark')
  task(earliest).thread = 'replaced'
  await preview(pc)
    .getByText(/已退出对照/)
    .waitFor()
  assert.deepEqual(writes, [])
  assert(requests.every((id) => versions.some((p) => p.id === id)))
  console.log(
    '✓ exact earlier snapshots, archive times and matching content, touch and keyboard, ambiguity, stale thread, missing and revoked, read-only',
  )
}, 'control')
