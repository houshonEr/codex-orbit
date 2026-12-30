// Disposable loopback accounts only. Change the existing info response to
// simulate replacing the local application while the old page stays open.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

const banner = (p) => p.locator('.vn-note')
const recall = (p) => button(p, '查看版本变更')
const dialog = (p) => p.getByRole('dialog', { name: '刷新星轨网页', exact: true })
const home = (p) => p.locator('.orbit-hero')
const dispatch = (p, event) => p.evaluate((name) => window.dispatchEvent(new Event(name)), event)
const stable = (p) =>
  p.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
async function visible(p, a, b, back = false) {
  await banner(p)
    .getByText(back ? '电脑上的星轨已回退' : '电脑上的星轨已更新', { exact: true })
    .waitFor()
  await banner(p)
    .getByText('v' + b, { exact: true })
    .waitFor()
  assert.deepEqual(await banner(p).locator('.vn-versions b').allTextContents(), ['v' + a, 'v' + b])
  assert.match(await banner(p).innerText(), /核对操作回执.*保存未提交/)
}
async function absent(p) {
  await stable(p)
  assert.equal(await p.locator('.vn-note,.vn-badge,.vn-dialog').count(), 0)
}
async function shot(p, name = '') {
  await inspect(p)
  const over = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.vn-note,.vn-line,.vn-actions,.vn-versions,.vn-badge,.topbar,.vn-dialog,.vn-check,.vn-dialog .popup-body,.mobile-nav',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(over, [], name)
  if (name && process.env.ORBIT_720_SHOTS)
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(process.env.ORBIT_720_SHOTS + '/notice' + name + '720.webp')
}
await fixture(async ({ pc, phone, call }) => {
  const m = await phone()
  const writes = []
  const before = '4.0.0',
    after = '4.1.0'
  async function setup(p, version) {
    const current = await p.request.get(new URL('/api/info', p.url()).href).then((r) => r.json())
    assert.equal(current.app, 'codex-orbit')
    const state = { version, app: current.app, error: 0, reads: 0, loads: 0, identity: {}, projects: [] }
    p.on('request', (req) => {
      if (req.isNavigationRequest()) state.loads++
    })
    await p.route('**/api/info', (r) => {
      assert.equal(r.request().method(), 'GET')
      state.reads++
      return state.error
        ? r.fulfill({ status: state.error, json: { error: 'private failure' } })
        : r.fulfill({ json: { ...current, ...state.identity, version: state.version, app: state.app } })
    })
    await p.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1]
      if (op === 'summary')
        return r.fulfill({
          json: { hub: true, projects: state.projects, inbox: { approve: 0, answer: 0, join: 0 } },
        })
      if (op === 'hub')
        return r.fulfill({
          json: {
            local: false,
            serverTime: Date.now(),
            activeProject: '',
            activeTask: '',
            free: 0,
            setup: '',
            projects: [],
            devices: [],
          },
        })
      writes.push(op)
      return r.abort()
    })
    await p.route('**/api/maintenance/**', (r) => {
      writes.push('maintenance')
      return r.abort()
    })
    const poll = async (value) => {
      state.version = value
      const seen = p.waitForResponse((r) => r.url().endsWith('/api/info'))
      await dispatch(p, 'online')
      await (await seen).finished()
      await stable(p)
    }
    await p.reload()
    await home(p).waitFor()
    await absent(p)
    return { state, poll }
  }
  const desktop = await setup(pc, before)
  const local = desktop.state
  await desktop.poll(before)
  await absent(pc)
  // The parser must never display an unsupported field or partially match it.
  for (const bad of [
    undefined,
    null,
    42,
    {},
    ['4.4.0'],
    '',
    '4.5',
    'v4.5.0',
    '04.5.0',
    '4.05.0',
    '4.0.000',
    '4.5.0\n',
    '4.0.1+build',
    '4444444.2.0',
    '4.5.0<private-user>',
  ]) {
    await desktop.poll(bad)
    await absent(pc)
  }
  local.app = 'unexpected'
  await desktop.poll(after)
  await absent(pc)
  local.app = 'codex-orbit'
  // An existing dialog must keep focus and no reload can happen in the background.
  await button(pc, '最近更新').click()
  await pc.locator('dialog[open]').waitFor()
  await desktop.poll(after)
  assert.equal(await pc.locator('dialog[open]').count(), 1)
  assert.equal(await dialog(pc).count(), 0)
  assert(await pc.evaluate(() => document.activeElement.closest('dialog[open]') !== null))
  await pc.keyboard.press('Escape')
  await visible(pc, before, after)
  await banner(pc).locator('strong').click()
  await shot(pc, 'wide')
  const original = pc.url()
  const prompt = button(banner(pc), '刷新网页')
  await prompt.press('Enter')
  await dialog(pc).getByText('先核对操作回执', { exact: true }).waitFor()
  assert.match(await dialog(pc).innerText(), /保存未提交的文字/)
  assert.match(await dialog(pc).innerText(), /不会自动接管或重发操作/)
  await pc.keyboard.press('Escape')
  await dialog(pc).waitFor({ state: 'detached' })
  assert(await prompt.evaluate((el) => el === document.activeElement))
  await prompt.click()
  await desktop.poll('3.99.1')
  await dialog(pc).waitFor({ state: 'detached' })
  await visible(pc, before, '3.99.1', true)
  await desktop.poll('10.0.0')
  await visible(pc, before, '10.0.0')
  await prompt.click()
  await desktop.poll(before)
  await absent(pc)
  await desktop.poll(after)
  await visible(pc, before, after)
  for (const width of [1060, 941, 940, 768, 600, 596, 430, 320]) {
    await pc.setViewportSize({ width, height: 805 })
    await shot(pc)
  }
  await pc.setViewportSize({ width: 1420, height: 910 })
  const search = pc.getByLabel('搜索任务', { exact: true })
  await search.fill('未提交的查询示例')
  await desktop.poll('5.0.0')
  await visible(pc, before, '5.0.0')
  await prompt.click()
  await button(dialog(pc), '返回检查').click()
  await prompt.click()
  await pc.keyboard.press('Escape')
  await dialog(pc).waitFor({ state: 'detached' })
  assert.equal(await search.inputValue(), '未提交的查询示例')
  assert.equal(pc.url(), original)
  assert.equal(local.loads, 1)
  await search.fill('')
  await pc.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await recall(pc).waitFor()
  await recall(pc).click()
  await dialog(pc).waitFor()
  await button(pc, '取消刷新').click()
  await pc.evaluate(() => window.scrollTo(0, 0))
  await recall(pc).waitFor({ state: 'detached' })
  await button(pc, '稍后').press('Enter')
  await recall(pc).waitFor()
  assert(await recall(pc).evaluate((el) => el === document.activeElement))
  await desktop.poll('5.0.0')
  assert.equal(await banner(pc).count(), 0)
  for (const width of [1440, 1070, 950, 941, 820, 604, 390, 320]) {
    await pc.setViewportSize({ width, height: 805 })
    await shot(pc)
  }
  await pc.setViewportSize({ width: 1440, height: 992 })
  await recall(pc).click()
  await desktop.poll('5.0.1')
  await visible(pc, before, '5.0.1')
  assert.equal(await dialog(pc).count(), 0)
  await prompt.click()
  local.error = 503
  await desktop.poll('5.0.1')
  await pc.getByText('暂时连不上电脑', { exact: true }).waitFor()
  await absent(pc)
  local.error = 0
  await desktop.poll('5.0.1')
  await visible(pc, before, '5.0.1')
  assert.equal(await dialog(pc).count(), 0)
  assert.equal(local.loads, 1)
  await prompt.click()
  await Promise.all([pc.waitForEvent('load'), button(dialog(pc), '确认刷新').click()])
  await home(pc).waitFor()
  assert.equal(local.loads, 2)
  await absent(pc)
  local.version = undefined
  await pc.reload()
  await home(pc).waitFor()
  await desktop.poll(after)
  await absent(pc)
  await desktop.poll('5.0.1')
  await absent(pc)
  console.log(
    '✓ current service, strict version parser, upgrade, rollback, opt-out, old data, overlays, search, keyboard, offline and deliberate reload',
  )

  const mobile = await setup(m, '4.0.0')
  const ms = mobile.state
  const start = ms.reads
  ms.version = '4.1.0'
  // No synthetic signal here. Let the ordinary four-second info poll detect it.
  await visible(m, '4.0.0', '4.1.0')
  assert.equal(ms.reads, start + 1)
  await shot(m, 'phone')
  const shown = ms.reads
  await button(m, '稍后').click()
  await shot(m, 'later')
  await recall(m).click()
  await button(m, '返回检查').click()
  assert.equal(ms.reads, shown)
  assert.equal(ms.loads, 1)
  await m.locator('.theme-btn').click()
  await recall(m).click()
  await shot(m, 'check')
  await m.keyboard.press('Escape')
  await mobile.poll('3.99.0')
  await visible(m, '4.0.0', '3.99.0', true)
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [700, 320],
  ]) {
    await m.setViewportSize({ width, height })
    await shot(m)
    await button(m, '刷新网页').click()
    await shot(m)
    await button(m, '返回检查').click()
  }
  await m.setViewportSize({ width: 320, height: 690 })
  await button(m, '稍后').click()
  await button(m, '打开搜索').click()
  await shot(m)
  await button(m, '清空搜索').click()
  await recall(m).click()
  ms.error = 503
  await dispatch(m, 'offline')
  await m.getByText('暂时连不上电脑', { exact: true }).waitFor()
  await absent(m)
  ms.error = 0
  await mobile.poll('4.1.0')
  await visible(m, '4.0.0', '4.1.0')
  assert.equal(await dialog(m).count(), 0)
  await button(m, '刷新网页').click()
  ms.error = 403
  await mobile.poll('4.1.0')
  await m.getByText('此设备的访问权限已失效', { exact: true }).waitFor()
  await absent(m)
  ms.error = 0
  await mobile.poll('4.1.0')
  await visible(m, '4.0.0', '4.1.0')
  await m.evaluate(() => history.replaceState(null, '', '#control'))
  // Direct control links must not be replayed by the final reload.
  await m.reload()
  await m.locator('.hb-page').waitFor()
  await absent(m)
  await mobile.poll('4.2.0')
  await visible(m, '4.1.0', '4.2.0')
  const target = m.url()
  assert(target.endsWith('#control'))
  await button(m, '刷新网页').click()
  await button(m, '返回检查').click()
  assert.equal(m.url(), target)
  await button(m, '稍后').click()
  assert.equal(m.url(), target)
  await recall(m).click()
  assert.equal(ms.loads, 2)
  const privateFields = await m.evaluate(() =>
    [...document.querySelectorAll('.vn-note,.vn-badge,.vn-dialog')].map((el) => el.outerHTML).join(''),
  )
  assert(!/https?:\/\/127|@|private-user|[a-f0-9]{24}|星图工作室|潮汐观测站/.test(privateFields))
  assert(
    await m.evaluate(() =>
      [localStorage, sessionStorage].every((store) => !JSON.stringify(store).includes('4.1.0')),
    ),
  )
  await Promise.all([m.waitForEvent('load'), button(m, '确认刷新').click()])
  await home(m).waitFor()
  assert.equal(ms.loads, 3)
  assert(!m.url().includes('#control'))
  await absent(m)
  assert.deepEqual(writes, [])
  console.log(
    '✓ mobile timer, no extra reads or writes, later entry, offline, revoked, dark and 320px, no private data, no control link replay',
  )

  // A real restart can discard the website cookie and report guest via a
  // successful info response. Exercise that path separately from 403/offline.
  const board = await call('board')
  const trusted = [{ project: board.projects[0].id, trusted: true, automatic: true, enabled: false }]
  const guest = { role: 'guest', view: undefined }
  const enter = button(m, '进入任务看板')
  await m.route('**/api/board*', (r) =>
    r.fulfill({ json: { ...board, view: ms.identity.view || board.view } }),
  )
  await m.route('**/api/remote/connect', (r) => {
    assert.deepEqual(r.request().postDataJSON(), { method: 'device' })
    ms.identity = {}
    return r.fulfill({ json: { state: 'ready' } })
  })
  async function controlLink(identity = {}) {
    ms.identity = identity
    ms.projects = []
    await m.evaluate(() => history.replaceState(null, '', '#control'))
    await m.reload()
    await (identity.role === 'guest' ? enter : m.locator('.hb-page')).waitFor()
    assert(m.url().endsWith('#control'))
  }
  async function reenter() {
    ms.projects = trusted
    await enter.waitFor()
    assert(!m.url().includes('#control'))
    const summary = m.waitForResponse('**/api/control/summary')
    await enter.click()
    await home(m).waitFor()
    await summary
    await stable(m)
    assert.deepEqual(writes, [])
  }
  await controlLink(guest)
  await enter.click()
  await m.locator('.hb-page').waitFor()
  assert(m.url().endsWith('#control'))
  for (const version of ['4.2.0', '4.3.0']) {
    if (version !== '4.2.0') await controlLink()
    ms.identity = guest
    await mobile.poll(version)
    await reenter()
  }
  // The login page itself may have survived an upgrade.
  await controlLink(guest)
  await mobile.poll('4.4.0')
  await reenter()
  for (const identity of [{ view: 'b'.repeat(24) }, { verification: 'chatgpt' }]) {
    await controlLink()
    ms.identity = identity
    ms.projects = trusted
    await mobile.poll(ms.version)
    await home(m).waitFor()
    assert(!m.url().includes('#control'))
    assert.deepEqual(writes, [])
  }
  console.log(
    '✓ first control link, 200 guest, restart during sign-in, account and verification changes, no automatic return',
  )
})
