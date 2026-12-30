// Exercise the two project counters with a synthetic hub. Any request for
// project control status, a ticket, a command or an approval fails the test.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const focus = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const held = board.tasks.find((t) => t.project === sea)
  const until = Date.now() + 3600_000
  const summary = (project, parked) => ({
    project,
    parked,
    trusted: true,
    enabled: true,
    hub: true,
    desktop: !parked,
    activeThread: parked ? '' : focus.thread,
    canExecute: parked,
    automatic: true,
    waiting: 1,
    running: 0,
    paused: parked,
    queued: parked ? 2 : 0,
    temporaryUntil: parked ? until : undefined,
    rev: 'watch',
  })
  const queue = (n) =>
    Array.from({ length: n }, (_, i) => ({
      mode: i ? 'resume' : 'new',
      mobile: !i,
      created: Date.now() - 90000 * (n - i),
    }))
  const forbidden = []
  async function exercise(p, local) {
    const main = summary(sky, false)
    const temp = summary(sea, true)
    let scenario = 'valid',
      twins = false
    const title = '联合观测工作台'
    const data = () => ({
      ...board,
      warning: scenario === 'unmount',
      projects: twins
        ? board.projects.map((pr) => ([sky, sea].includes(pr.id) ? { ...pr, name: title } : pr))
        : board.projects,
    })
    const hub = () => {
      const changed = scenario === 'replaced'
      const expired = scenario === 'expired'
      const absent = scenario === 'revoked'
      const hold = changed ? until + 60000 : expired ? Date.now() - 50 : until
      return {
        local,
        activeProject: scenario === 'switched' ? sea : sky,
        activeTask: scenario === 'switched' ? held.id : focus.id,
        temporaryProject: absent ? '' : sea,
        temporaryUntil: absent ? 0 : hold,
        projects: [sky, sea].map((project, i) => ({
          project,
          mode: i ? (absent ? 'trusted' : 'temporary') : 'active',
          until: i ? hold : until,
          rights: ['execute', 'approve'],
          tasks: [],
          ticket: '',
          reason: '此项目仍有控制任务或队列。',
        })),
        devices: [],
        setup: '',
        free: 4,
        serverTime: Date.now(),
        inbox: [focus, held]
          .filter((t) => scenario !== 'done' || t !== held)
          .map((t, i) => ({
            id: 'request-' + i,
            project: t.project,
            task: t.id,
            source: i ? 'control' : 'desktop',
            kind: i ? 'input' : 'approval',
            action: i ? 'answer' : 'approve',
            created: Date.now(),
          })),
        // Intentionally include a trusted project's unrelated queue on phones.
        work: [
          { project: sky, paused: false, active: null, queue: queue(5) },
          ...(scenario === 'empty'
            ? []
            : [{ project: sea, paused: temp.paused, active: null, queue: queue(temp.queued) }]),
        ],
      }
    }
    await p.route('**/api/board*', (r) => r.fulfill({ json: data() }))
    await p.route('**/api/control/**', (r) => {
      const req = r.request(),
        op = req.url().split('/api/control/')[1]
      assert.deepEqual(req.postDataJSON(), {})
      if (op === 'summary')
        return r.fulfill({
          json: { hub: true, projects: [temp, main], inbox: { answer: 1, approve: 1, join: 0 } },
        })
      if (op === 'hub') return scenario === 'offline' ? r.abort() : r.fulfill({ json: hub() })
      forbidden.push(op)
      return r.abort()
    })
    await p.reload()
    const pair = p.locator('.hc-dual')
    const desk = pair.locator('.hc-row').first(),
      parked = pair.locator('.hc-row').last()
    const work = parked.locator('button.hc-queue'),
      inbox = p.locator('.ib-page'),
      jobs = p.locator('.wq-page')
    const waitForList = (page, title) => page.getByRole('heading', { name: title, exact: true }).waitFor()
    const hubTitle = p.getByRole('heading', { name: '全项目任务台', exact: true })
    const lost = p.locator('.hc-lost')
    async function layout(label, node = p) {
      await inspect(p)
      const over = await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.hc-dual,.hc-pair,.hc-row,.hc-row button,.wq-filter,.wq-project,.ib-item,.hb-tools,.ct-hero',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      )
      assert.deepEqual(over, [], JSON.stringify(over))
      if (label && process.env.ORBIT_ROUTE_SHOTS) {
        await p.locator('.signal-toast').waitFor({ state: 'hidden' })
        await p.mouse.move(0, 0)
        await sharp(await node.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_ROUTE_SHOTS + '/route' + label + '760.webp')
      }
    }
    const back = async () => {
      await button(p, '返回任务台').press('Enter')
      await hubTitle.waitFor()
      await p.waitForFunction(() => document.activeElement?.matches('.cg-title h1'))
      assert.equal(await p.locator('.ib-page,.wq-page,.ib-detail,.dt-card,dialog').count(), 0)
      assert.deepEqual(forbidden, [])
    }
    const home = async () => {
      scenario = 'valid'
      await p
        .locator('.main-nav button:visible,.mobile-nav button:visible')
        .filter({ hasText: /总览/ })
        .first()
        .click()
      await pair.waitFor()
    }
    async function sync() {
      const reply = p.waitForResponse('**/api/control/hub')
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await (await reply).finished()
      await p.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))))
    }
    async function goInbox(row, t) {
      await row.locator('button.hc-wait').press('Enter')
      await waitForList(inbox, '审批与待办')
      await inbox.locator('.ib-item h2').filter({ hasText: t.title }).waitFor()
      await p.waitForFunction(() => document.activeElement?.matches('.ib-hero h1'))
      assert.equal(await inbox.getByLabel('筛选待办项目').inputValue(), t.project)
      assert.equal(await inbox.locator('.ib-item').count(), 1)
      assert.equal(await p.locator('.ib-detail,.dt-card,dialog').count(), 0)
      assert.deepEqual(forbidden, [])
    }
    await pair.waitFor()
    assert.equal(await desk.locator('button.hc-queue').count(), 0)
    await layout(local ? 'wide' : 'phone')
    await goInbox(desk, focus)
    if (!local) await layout('inbox')
    await back()
    await home()
    await work.press('Enter')
    await waitForList(jobs, '执行与队列')
    await jobs.locator('.wq-row').first().waitFor()
    await p.waitForFunction(() => document.activeElement?.matches('.wq-page h1'))
    const filter = jobs.getByLabel('筛选执行项目')
    assert.equal(await filter.inputValue(), sea)
    assert.equal(await jobs.locator('.wq-row').count(), 2)
    assert.equal(await filter.locator('option[value="' + sky + '"]').count(), local ? 1 : 0)
    if (local) await layout('work')
    await back()
    await home()
    await goInbox(parked, held)
    scenario = 'done'
    await sync()
    await inbox.getByText('暂无匹配待办').waitFor()
    assert.equal(await inbox.locator('.ib-item').count(), 0)
    await back()
    await home()
    twins = true
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await parked.getByText(/同名/).waitFor()
    const names = await pair.locator('.hc-row strong').allInnerTexts()
    assert.notEqual(names[0], names[1])
    await goInbox(parked, held)
    assert.equal(await inbox.locator('.ib-item .hb-project').innerText(), names[1])
    await back()
    await home()
    temp.queued = 0
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await work.filter({ hasText: /排队\s*0/ }).waitFor()
    if (!local) {
      await p.setViewportSize({ width: 320, height: 740 })
      await p.locator('.theme-btn').click()
      await layout('night')
    }
    await work.press('Enter')
    await jobs.getByText('队列已暂停').waitFor()
    assert.equal(await jobs.locator('.wq-row').count(), 0)
    await layout()
    scenario = 'empty'
    await sync()
    assert.equal(await jobs.locator('.wq-row,.wq-project').count(), 0)
    await back()
    await home()
    for (const kind of ['expired', 'replaced', 'revoked', 'switched']) {
      scenario = kind
      await (
        kind === 'switched'
          ? desk.locator('button.hc-wait')
          : kind === 'revoked'
            ? parked.locator('button.hc-wait')
            : work
      ).press('Enter')
      await lost.waitFor()
      assert.equal(await p.locator('.wq-row,.ib-item,.dt-card,dialog').count(), 0)
      scenario = 'valid'
      await sync()
      await lost.waitFor()
      await back()
      await home()
    }
    await goInbox(parked, held)
    const visible = (shown) =>
      p.evaluate((v) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !v })
        document.dispatchEvent(new Event('visibilitychange'))
      }, shown)
    await visible(false)
    await inbox.locator('.ib-item').waitFor({ state: 'detached' })
    scenario = 'offline'
    await visible(true)
    await inbox.getByRole('alert').waitFor()
    assert.equal(await inbox.locator('.ib-item').count(), 0)
    scenario = 'valid'
    await sync()
    await inbox.locator('.ib-item').waitFor()
    assert.equal(await inbox.getByLabel('筛选待办项目').inputValue(), sea)
    // A new ControlPage in this same tab must open on the task hub. Even a
    // brief board warning must not rehydrate the shortcut or follow auto mode.
    scenario = 'unmount'
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await p.getByText('任务控制暂不可用', { exact: true }).waitFor()
    scenario = 'valid'
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await hubTitle.waitFor()
    assert.equal(await p.locator('.ib-page,.wq-page,.dt-card,.ib-detail').count(), 0)
    await home()
    await work.click()
    await jobs.waitFor()
    await p.reload()
    await pair.waitFor()
    await button(pair, '全项目任务台').click()
    await hubTitle.waitFor()
    await sync()
    assert.equal(await p.locator('.wq-page,.ib-page,.dt-card,dialog').count(), 0)
    assert.deepEqual(forbidden, [])
    console.log(
      '✓ ' +
        (local ? 'PC' : 'phone') +
        ' scoped, read-only inbox and queue, namesakes, background, stale grants, recovery, one-shot navigation',
    )
  }
  await exercise(pc, true)
  await exercise(mobile, false)
}, 'control')
