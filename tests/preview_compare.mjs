// Only the loopback showcase is read. All controller traffic is intercepted.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const sky = board.projects.find((p) => p.name === '星图工作室').id
  const sea = board.projects.find((p) => p.name === '潮汐观测站').id
  const base = await call('control/status', { project: sky })
  const photos = board.archive.items.slice().reverse()
  const version = (project, n) =>
    photos.find(
      (p) =>
        p.project === project &&
        p.snapshot.version === n &&
        p.role === 'result' &&
        p.name === (project === sky ? '环月海报.png' : '潮位曲线.png'),
    )
  const newest = version(sky, 4),
    prior = version(sky, 3),
    earlier = version(sky, 2)
  const tide = version(sea, 3),
    older = version(sea, 2)
  const taskOf = (photo) => board.tasks.find((t) => t.id === photo.task)
  const moon = taskOf(newest),
    chart = taskOf(tide)
  const active = board.tasks.find((t) => t.project === sky && t.state === 'running')
  Object.assign(moon, { state: 'running', imageCount: 2 })
  Object.assign(chart, { state: 'interrupted' })
  // Same filename, same series in another project, reference image, process
  // picture. None of these can stand in for an older version of the artwork.
  const decoys = [
    { ...prior, id: 'namesake', snapshot: { ...prior.snapshot, series: 'other' } },
    { ...prior, id: 'foreign', project: sea },
    { ...prior, id: 'reference', role: 'input' },
    { ...prior, id: 'check', role: 'review' },
  ]
  earlier.task = moon.id
  board.archive.items = [...decoys, ...photos]
  const writes = [],
    requests = []
  const until = Date.now() + 3600000
  const rights = ['execute', 'approve', 'interrupt']
  let missing = '',
    restricted = false,
    offline = false
  const hub = (local) => ({
    local,
    serverTime: Date.now(),
    activeProject: sky,
    activeTask: active.id,
    devices: [],
    free: 0,
    setup: '',
    projects: [sky, sea].map((project) => ({
      project,
      mode: project === sky ? 'active' : 'trusted',
      until,
      rights: restricted && project === sea ? ['execute'] : rights,
      reason: '',
      ticket: 'unsubmitted',
      tasks: [active, moon, chart]
        .filter((t) => t.project === project)
        .map((t) => ({
          task: t.id,
          state: t.state,
          approval: false,
          current: t === active,
          selectable: t !== active,
        })),
    })),
  })
  async function enter(page, local) {
    await page.route('**/api/board*', (r) => r.fulfill({ json: board }))
    await page.route('**/api/image/*', (r) => {
      const url = new URL(r.request().url())
      if (url.searchParams.has('large')) {
        const id = url.pathname.split('/').at(-1)
        requests.push(id)
        if (id === missing) return r.fulfill({ status: 404, body: '' })
      }
      return r.fallback()
    })
    await page.route('**/api/control/**', (r) => {
      const req = r.request()
      const op = req.url().split('/api/control/')[1]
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
            waiting: 0,
            running: 1,
            queued: 0,
          })),
        })
      if (op === 'hub') {
        assert.deepEqual(req.postDataJSON(), {})
        return !local && offline ? r.abort() : send(hub(local))
      }
      if (op === 'status') {
        assert.equal(req.postDataJSON().project, sky)
        return send(
          local
            ? base
            : {
                ...base,
                local: false,
                project: sky,
                devices: [],
                device: '',
                enabled: true,
                rights,
                until,
                channel: 'read-only',
                rev: '1',
                resumed: true,
                trust: { id: 'owner', project: sky, rights, until, device: '' },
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
      }
      writes.push(op)
      return r.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.hb-current').waitFor()
  }
  const preview = (p) => p.getByRole('dialog', { name: '任务速览', exact: true })
  const comparison = (p) => p.getByRole('dialog', { name: '成果图对照', exact: true })
  const link = (p) => preview(p).locator('.pv-compare-link')
  const slider = (p) => comparison(p).getByRole('slider', { name: '拖动分界' })
  const issue = (p) => preview(p).getByRole('alert')
  const view = async (p, t) => {
    await p.locator('.hb-card').filter({ hasText: t.title }).locator('.pv-trigger').click()
    await preview(p).getByRole('heading', { name: t.title, exact: true }).waitFor()
    await p.waitForFunction(() => {
      const img = document.querySelector('dialog[open] .pv-pictures .photo-img')
      return img?.complete && img.naturalWidth > 0 && img.currentSrc === img.src
    })
  }
  async function open(p, a, b) {
    await link(p).click()
    const pane = comparison(p)
    await pane.locator('.pv-stage[aria-busy=false]').waitFor()
    await pane
      .getByRole('img', {
        name: a.name + ' · V' + a.snapshot.version + ' · 第 ' + taskOf(a).number + ' 轮',
        exact: true,
      })
      .waitFor()
    await pane
      .getByRole('img', {
        name: b.name + ' · V' + b.snapshot.version + ' · 第 ' + taskOf(b).number + ' 轮',
        exact: true,
      })
      .waitFor()
    assert.equal(await pane.getByRole('img').count(), 2)
    assert.equal(await pane.getByRole('button', { name: /接管|定位|审批|上一项|下一项/ }).count(), 0)
    assert.equal(await slider(p).inputValue(), '50')
    assert.deepEqual(writes, [])
  }
  async function shot(p, label) {
    await inspect(p)
    const overflow = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.pv-pictures,.pv-compare,.pv-pair,.pv-pair button,.pv-sheet,.pv-stage,.pv-compare-link',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [])
    if (process.env.ORBIT_390_SHOTS)
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_390_SHOTS + '/compare' + label + '390.webp')
  }
  await enter(pc, true)
  await view(pc, active)
  assert.equal(await link(pc).count(), 0)
  await pc.keyboard.press('Escape')
  await view(pc, moon)
  await open(pc, prior, newest)
  await pc.keyboard.press('ArrowRight')
  assert.equal(await slider(pc).inputValue(), '51')
  await pc.keyboard.press('Home')
  assert.equal(await slider(pc).inputValue(), '0')
  await pc.keyboard.press('End')
  assert.equal(await slider(pc).inputValue(), '100')
  await button(comparison(pc), '分界居中').click()
  const zone = await slider(pc).boundingBox()
  await pc.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2)
  await pc.mouse.down()
  await pc.mouse.move(zone.x + zone.width * 0.68, zone.y + zone.height / 2, { steps: 12 })
  await pc.mouse.up()
  assert.ok(Number(await slider(pc).inputValue()) > 61)
  await shot(pc, 'wide')
  await pc.keyboard.press('Escape')
  await pc.waitForFunction(() => document.activeElement?.classList.contains('pv-compare-link'))
  await preview(pc).getByRole('heading', { name: moon.title }).waitFor()
  // A repeated native dialog cancellation can become non-cancelable.
  // Escape must leave just the comparison, keeping the preview open.
  for (let round = 0; round < 4; round++) {
    await open(pc, prior, newest)
    await pc.keyboard.press('Escape')
    await preview(pc).locator('.pv-compare-link:focus').waitFor()
  }
  await button(preview(pc), '定位卡片').click()
  await pc.waitForFunction(() => document.activeElement?.classList.contains('pv-trigger'))
  await enter(mobile, false)
  await mobile.setViewportSize({ width: 390, height: 936 })
  await view(mobile, moon)
  await shot(mobile, 'entry')
  await open(mobile, prior, newest)
  await shot(mobile, 'moon')
  const m = await slider(mobile).boundingBox()
  await mobile.touchscreen.tap(m.x + m.width * 0.25, m.y + m.height / 2)
  assert.ok(Number(await slider(mobile).inputValue()) < 44)
  await comparison(mobile)
    .getByRole('button', { name: /上一版/ })
    .click()
  assert.equal(await slider(mobile).inputValue(), '100')
  await comparison(mobile)
    .getByRole('button', { name: /当前版/ })
    .click()
  assert.equal(await slider(mobile).inputValue(), '0')
  await button(comparison(mobile), '返回速览').click()
  await button(preview(mobile), '下一张图片').click()
  await preview(mobile).getByText('本轮预览 2 / 2').waitFor()
  await open(mobile, version(sky, 1), earlier)
  await mobile.setViewportSize({ width: 844, height: 390 })
  await shot(mobile, 'land')
  await button(comparison(mobile), '返回速览').click()
  await preview(mobile).getByText('本轮预览 2 / 2').waitFor()
  await mobile.waitForFunction(() => document.activeElement?.classList.contains('pv-compare-link'))
  await button(preview(mobile), '上一张图片').click()
  // Losing the former V3 while reading must close the comparison. Even
  // when V2 exists, it must not quietly replace the visible V3.
  await open(mobile, prior, newest)
  board.archive.items = board.archive.items.filter((p) => p.id !== prior.id)
  await preview(mobile)
    .getByText(/已退出对照/)
    .waitFor()
  assert.equal(await comparison(mobile).count(), 0)
  assert.equal(await preview(mobile).locator('.pv-stage').count(), 0)
  await open(mobile, earlier, newest)
  await button(comparison(mobile), '返回速览').click()
  await button(preview(mobile), '定位卡片').click()
  await mobile.setViewportSize({ width: 390, height: 860 })
  await mobile.locator('.theme-btn').click()
  await mobile.locator('.hb-current').click()
  const quick = async () => {
    await button(mobile, '跨项目切换').click()
    await mobile.getByLabel('搜索可接管任务').fill('潮位')
    await mobile.getByRole('button', { name: /任务速览 · 潮汐观测站/ }).click()
    await link(mobile).waitFor()
  }
  await quick()
  missing = older.id
  await link(mobile).click()
  await preview(mobile)
    .getByText(/无法读取/)
    .waitFor()
  missing = ''
  await open(mobile, older, tide)
  await shot(mobile, 'tide')
  await mobile.setViewportSize({ width: 320, height: 676 })
  await shot(mobile, 'compact')
  restricted = true
  await issue(mobile).waitFor()
  assert.equal(await preview(mobile).getByRole('img').count(), 0)
  await button(preview(mobile), '返回列表').click()
  assert.equal(await mobile.getByLabel('搜索可接管任务').inputValue(), '潮位')
  await button(mobile, '返回控制').click()
  await quick()
  await open(mobile, older, tide)
  offline = true
  await issue(mobile).waitFor()
  assert.equal(await comparison(mobile).count(), 0)
  // A later board poll can replace a turn without changing the id used
  // by the hub. A new thread must invalidate the entire preview immediately.
  await view(pc, moon)
  await open(pc, earlier, newest)
  moon.thread = 'replacement'
  await issue(pc).waitFor()
  assert.equal(await preview(pc).getByRole('img').count(), 0)
  assert.deepEqual(writes, [])
  assert.ok(requests.includes(prior.id) && requests.includes(older.id))
  assert.ok(requests.every((id) => photos.some((p) => p.id === id)))
  console.log(
    '✓ snapshot pairs by project and series, exact turns, drag and keys, return, missing image, revoked and offline, no writes',
  )
}, 'control')
