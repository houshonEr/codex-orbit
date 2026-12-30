// Disposable loopback board, synthetic grants. Only the single named image
// may be read at a larger size, even when another task has the same output.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

const sheet = (p) => p.getByRole('dialog', { name: '任务速览', exact: true })
const viewer = (p) => p.getByRole('dialog', { name: '成果大图', exact: true })
const screen = (p) => viewer(p).locator('.pz-screen')
const open = (p) => button(sheet(p), '查看大图')
const stale = (p) => sheet(p).getByRole('alert')
async function shot(p, name) {
  await inspect(p)
  const over = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.ct-sheet,.pz-photo,.pz-info,.pz-tools,.pz-title,.pv-figure,.popup-inside,.popup-body,.pv-nav',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  )
  assert.deepEqual(over, [])
  if (name && process.env.ORBIT_670_SHOTS)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_670_SHOTS + '/zoom' + name + '670.webp')
}
await fixture(async ({ pc, phone, call }) => {
  const m = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const status = await call('control/status', { project: sky })
  const active = board.tasks.find((t) => t.state === 'running' && t.project === sky)
  const find = (name, v) =>
    board.archive.items.find(
      (item) => item.name === name && item.snapshot.version === v && item.role === 'result',
    )
  const one = find('环月海报.png', 4),
    two = find('环月海报.png', 2),
    wave = find('潮位曲线.png', 3)
  const moon = board.tasks.find((t) => t.id === one.task)
  const tide = board.tasks.find((t) => t.id === wave.task)
  Object.assign(moon, { state: 'running', cover: structuredClone(one), imageCount: 2 })
  Object.assign(tide, { state: 'interrupted', cover: structuredClone(wave) })
  two.task = moon.id
  const rights = ['execute', 'approve', 'interrupt'],
    until = Date.now() + 3600000
  let denied = false,
    offline = false,
    failure = 0
  const writes = [],
    images = []
  async function enter(p, local) {
    await p.route('**/api/board*', (r) => r.fulfill({ json: board }))
    await p.route('**/api/image/*', (r) => {
      const req = r.request()
      const u = new URL(req.url())
      if (u.searchParams.has('large') || req.headers()['x-orbit-view']) {
        assert.equal(req.method(), 'GET')
        assert.equal(req.headers()['x-orbit-view'], board.view)
        assert.match(u.search, /^[?](?:large|cover)=1$/)
        images.push(u.pathname.split('/').at(-1))
        if (failure) return r.fulfill({ status: failure, body: 'hidden-error' })
      }
      return r.fallback()
    })
    await p.route('**/api/archive/file/*', (r) => {
      writes.push('file')
      return r.abort()
    })
    await p.route('**/api/control/**', (r) => {
      const req = r.request(),
        op = req.url().split('/api/control/')[1],
        send = (json) => r.fulfill({ json })
      const projects = [sky, sea]
      if (op === 'summary')
        return send({
          hub: true,
          projects: projects.map((project) => ({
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
        if (offline && !local) return r.abort()
        return send({
          local,
          serverTime: Date.now(),
          activeProject: sky,
          activeTask: active.id,
          devices: [],
          free: 0,
          setup: '',
          projects: projects.map((project) => ({
            project,
            mode: project === sky ? 'active' : 'trusted',
            until,
            rights: denied && project === sea ? ['execute'] : rights,
            reason: '',
            ticket: 'synthetic',
            tasks: [active, moon, tide]
              .filter((t) => t.project === project)
              .map((t) => ({
                task: t.id,
                state: t.state,
                current: t === active,
                approval: false,
                selectable: t !== active,
              })),
          })),
        })
      }
      if (op === 'status') {
        assert.equal(req.postDataJSON().project, sky)
        return send(
          local
            ? status
            : {
                ...status,
                local: false,
                enabled: true,
                project: sky,
                device: '',
                devices: [],
                rights,
                until,
                serverTime: Date.now(),
                channel: 'read-only',
                rev: '1',
                resumed: true,
                trust: { id: 'synthetic', project: sky, rights, until, device: '' },
                desktop: {
                  state: 'ready',
                  task: active.id,
                  token: 'active',
                  supported: true,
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
    await p.reload()
    if (local) {
      await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(p, '全项目任务台').click()
    } else await p.locator('.mobile-nav .command-nav').click()
    await p.locator('.hb-current').waitFor()
  }
  async function view(p, t) {
    await p.locator('.hb-card').filter({ hasText: t.title }).locator('.pv-trigger').click()
    await sheet(p).getByRole('heading', { name: t.title, exact: true }).waitFor()
  }
  async function full(p, item, key = false) {
    const before = images.length
    const here = p.url()
    if (key) await open(p).press('Enter')
    else await open(p).click()
    await viewer(p).locator('.pz-screen[aria-busy=false]').waitFor()
    assert.equal(p.url(), here)
    assert.deepEqual(await p.evaluate(() => history.state), { orbitPreviewPhoto: true })
    assert.deepEqual(images.slice(before), [item.id])
    const label = await viewer(p).innerText()
    assert(label.includes('已归档 · V' + item.snapshot.version))
    assert(label.includes(item.name))
    assert(label.includes(item.snapshot.width + ' × ' + item.snapshot.height))
    assert.equal(
      await viewer(p)
        .getByRole('button', { name: /接管|暂停|定位|发送|审批|下一项/ })
        .count(),
      0,
    )
    assert.equal(await viewer(p).getByRole('img').count(), 1)
    assert.equal(await viewer(p).locator('output').innerText(), '100%')
    assert(
      await screen(p).evaluate((el) => {
        const box = el.getBoundingClientRect(),
          img = el.querySelector('img'),
          b = img.getBoundingClientRect()
        return (
          img.naturalWidth > 0 &&
          b.width > 0 &&
          b.height > 0 &&
          b.left >= box.left + 4 &&
          b.right <= box.right - 4 &&
          b.top >= box.top + 4 &&
          b.bottom <= box.bottom - 4 &&
          getComputedStyle(img).objectFit === 'contain'
        )
      }),
    )
  }
  async function back(p) {
    await sheet(p).locator('.pz-open:focus').waitFor()
    await p.waitForFunction(() => !history.state?.orbitPreviewPhoto)
    assert.equal(await viewer(p).count(), 0)
  }
  await enter(pc, true)
  await view(pc, active)
  assert.equal(await open(pc).count(), 0)
  await pc.keyboard.press('Escape')
  const filter = pc.getByLabel('搜索全项目任务')
  await filter.fill(moon.title)
  await view(pc, moon)
  await full(pc, one, true)
  await viewer(pc).locator('.pz-title').click()
  await shot(pc, 'wide')
  await screen(pc).focus()
  await pc.keyboard.press('=')
  assert.equal(await viewer(pc).locator('output').innerText(), '150%')
  await pc.keyboard.press('ArrowRight')
  await button(viewer(pc), '放大图片').click()
  const stage = screen(pc)
  const box = await stage.boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  const start = await stage.evaluate((el) => el.scrollLeft)
  await pc.mouse.move(x, y)
  await pc.mouse.down()
  await pc.mouse.move(x + 82, y + 55, { steps: 9 })
  await pc.mouse.up()
  assert((await stage.evaluate((el) => el.scrollLeft)) < start - 65)
  await button(viewer(pc), '适应窗口').click()
  assert.equal(await stage.evaluate((el) => el.scrollLeft), 0)
  await pc.keyboard.press('Escape')
  await back(pc)
  await button(sheet(pc), '下一张图片').click()
  await full(pc, two)
  await pc.goBack()
  await back(pc)
  await sheet(pc).getByText('本轮预览 2 / 2').waitFor()
  await pc.goForward()
  assert.equal(await viewer(pc).count(), 0)
  await full(pc, two)
  await button(viewer(pc), '返回速览').click()
  await back(pc)
  for (let i = 0; i < 3; i++) {
    await full(pc, two, true)
    await pc.keyboard.press('Escape')
    await back(pc)
  }
  await button(sheet(pc), '定位卡片').click()
  assert.equal(await filter.inputValue(), moon.title)
  await view(pc, moon)
  await full(pc, one)
  board.archive.items.push({ ...one, task: tide.id, project: sea })
  await sheet(pc)
    .getByText(/已退出大图/)
    .waitFor()
  assert.equal(await open(pc).count(), 0)
  board.archive.items.pop()
  await full(pc, one)
  const thread = moon.thread
  moon.thread = 'replacement'
  await stale(pc).waitFor()
  assert.equal(await sheet(pc).getByRole('img').count(), 0)
  moon.thread = thread
  await button(sheet(pc), '返回任务台').click()
  console.log(
    '✓ scoped single-image requests, exact fit, zoom keys and drag, browser Back/Forward and repeated Escape',
  )
  await enter(m, false)
  await m.setViewportSize({ width: 390, height: 884 })
  await view(m, moon)
  await open(m).waitFor()
  await shot(m, 'entry')
  await full(m, one)
  await shot(m, 'phone')
  for (let i = 0; i < 3; i++) await button(viewer(m), '放大图片').click()
  await screen(m).evaluate((el) => el.scrollTo(el.scrollWidth * 0.41, el.scrollHeight * 0.15))
  assert(await screen(m).evaluate((el) => el.scrollLeft > 10))
  await shot(m, 'detail')
  await button(viewer(m), '返回速览').click()
  await back(m)
  await m.setViewportSize({ width: 320, height: 585 })
  await button(sheet(m), '下一张图片').click()
  const top = await sheet(m)
    .locator('.popup-body')
    .evaluate((el) => {
      el.scrollTop = 45
      return el.scrollTop
    })
  assert(top > 0)
  await full(m, two)
  await shot(m)
  await m.goBack()
  await back(m)
  assert(
    Math.abs(
      (await sheet(m)
        .locator('.popup-body')
        .evaluate((el) => el.scrollTop)) - top,
    ) < 3,
  )
  await sheet(m).getByText('本轮预览 2 / 2').waitFor()
  await full(m, two)
  for (const [width, height] of [
    [568, 320],
    [844, 390],
    [390, 844],
  ]) {
    await m.setViewportSize({ width, height })
    await shot(m)
  }
  await m.keyboard.press('Escape')
  await back(m)
  failure = 404
  await open(m).click()
  await sheet(m)
    .getByText(/已退出大图/)
    .waitFor()
  failure = 0
  await button(sheet(m), '定位卡片').click()
  console.log('✓ phone, 320px, landscape, scrolling and focus restored, missing image dismissed')
  await m.locator('.theme-btn').click()
  await m.locator('.hb-current').click()
  const quick = async () => {
    await button(m, '跨项目切换').click()
    await m.getByLabel('搜索可接管任务').fill('潮位')
    await m.getByRole('button', { name: /任务速览 · 潮汐观测站/ }).click()
    await open(m).waitFor()
  }
  const closeIssue = async () => {
    await stale(m).waitFor()
    assert.equal(await m.locator('.pz-photo,.pv-sheet,.photo-img:visible').count(), 0)
    await button(sheet(m), '返回列表').click()
    assert.equal(await m.getByLabel('搜索可接管任务').inputValue(), '潮位')
    await button(m, '返回控制').click()
  }
  await quick()
  await full(m, wave)
  await shot(m, 'night')
  await m.goBack()
  await back(m)
  failure = 403
  await open(m).click()
  await closeIssue()
  failure = 0
  await quick()
  await full(m, wave)
  denied = true
  await closeIssue()
  denied = false
  await quick()
  await full(m, wave)
  offline = true
  await stale(m).waitFor()
  assert.equal(await viewer(m).count(), 0)
  assert.equal(await sheet(m).getByRole('img').count(), 0)
  assert.deepEqual(writes, [])
  assert(images.every((id) => [one.id, two.id, wave.id].includes(id)))
  console.log(
    '✓ night, quick switch filters, duplicate ids, replaced turn, 403, lost access and connection, no writes',
  )
}, 'control')
