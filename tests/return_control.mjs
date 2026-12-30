import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

// Simulated grants and a locked desktop. All control operations must be reads.
await fixture(async ({ pc, phone, call }) => {
  const p = await phone()
  const board = await call('board')
  const [sky, sea, hall] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((x) => x.name === name).id,
  )
  const task = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const tempTask = board.tasks.find((t) => t.project === sea)
  const baseline = await call('control/status', { project: sky })
  const now = Date.now()
  const until = now + 8 * 3600000
  const temporaryUntil = now + 3600000
  const rights = ['execute', 'approve', 'interrupt']
  const waiting = {
    id: 'sample-request',
    state: 'waiting',
    mobile: true,
    mode: 'new',
    title: '确认导出潮位预报',
    prompt: '整理本周潮位预报图',
    text: '预览已生成，等待确认。',
    task: tempTask.id,
    thread: tempTask.thread,
    created: now - 80000,
    updated: now - 30000,
    write: true,
    question: { id: 'chart', kind: 'file', title: '保存预览图', detail: '将本周潮位预报保存到项目中。' },
  }
  const queued = { ...waiting, id: 'queued', state: 'queued', title: '核对沿海站点图例', question: null }
  let scenario = '',
    automatic = false,
    hubReads = 0,
    currentReads = 0,
    delay,
    longName = false
  const writes = []
  const clock = () => ({ temporaryProject: sea, temporaryUntil, serverTime: Date.now() })
  function summary() {
    return {
      hub: true,
      projects: [sky, sea, hall].map((project) => ({
        project,
        hub: true,
        enabled: project === sea || project === (scenario === 'summary' ? hall : sky),
        parked: project === sea,
        temporaryUntil: project === sea ? temporaryUntil : 0,
        trusted: project !== sea,
        desktop: project !== sea,
        activeThread: project === sky ? task.thread : tempTask.thread,
        running: Number(project === sky),
        waiting: Number(project === sea),
        queued: Number(project === sea),
        canExecute: project === sea,
        rev: 'sample-' + scenario,
      })),
    }
  }
  function hub(local) {
    return {
      local,
      ...clock(),
      inbox: [],
      devices: [],
      free: 1,
      setup: '',
      activeProject: scenario === 'changed' ? hall : sky,
      activeTask: scenario === 'turn' ? 'other' : task.id,
      projects: [
        {
          project: sky,
          rights,
          mode: 'active',
          until,
          ticket: '',
          reason: '',
          tasks: [{ task: task.id, state: task.state, current: true, selectable: false, approval: false }],
        },
        { project: sea, rights, mode: 'temporary', until: temporaryUntil, tasks: [], ticket: '', reason: '' },
        { project: hall, rights, mode: 'trusted', until, tasks: [], ticket: '', reason: '' },
      ],
    }
  }
  function status(project, local) {
    const parked = project === sea
    return {
      ...baseline,
      ...clock(),
      local,
      project,
      rights,
      parked,
      channel: parked ? 'temporary' : scenario === 'lease' ? 'different' : 'current',
      enabled: parked || scenario !== 'revoked',
      resumed: !parked,
      until: parked ? temporaryUntil : until,
      serverTime: scenario === 'expired' ? temporaryUntil + 500 : Date.now(),
      rev: 'test-' + scenario + '-' + automatic,
      devices: [],
      device: '',
      jobs: parked ? [waiting, queued] : [],
      log: [],
      pick: null,
      trust: parked ? null : { project: sky, id: 'sample-rule', rights, until: until + 86400000, device: '' },
      auto:
        automatic && !parked
          ? { enabled: true, paused: false, state: 'reveal', ticket: 'must-not-run', task: task.id }
          : null,
      desktop: parked
        ? null
        : {
            mobile: true,
            task: task.id,
            token: 'sample',
            supported: true,
            selectable: true,
            lockAccess: true,
            state: automatic ? 'blocked' : 'ready',
            note: automatic ? '桌面窗口已最小化。' : '',
            condition: 'locked',
            lockReady: !automatic,
            capabilities: automatic ? ['reveal'] : ['steer', 'suspend'],
          },
    }
  }
  async function setup(page, local) {
    await page.route('**/api/board*', (r) =>
      r.fulfill({
        json: {
          ...board,
          projects: board.projects.map((x) =>
            x.id === sky && longName ? { ...x, name: 'SkyStudio'.repeat(12) } : x,
          ),
        },
      }),
    )
    await page.route('**/api/control/**', async (route) => {
      const request = route.request()
      const op = request.url().split('/api/control/')[1]
      const fields = request.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary') return send(summary())
      if (op === 'hub') {
        assert.deepEqual(fields, {})
        hubReads++
        if (scenario === 'lost') return route.abort()
        if (delay) await delay
        return send(hub(local))
      }
      if (op === 'status') {
        assert([sky, sea].includes(fields.project))
        if (fields.project === sky) currentReads++
        return send(status(fields.project, local))
      }
      writes.push(op)
      return route.abort()
    })
  }
  async function shot(name) {
    await inspect(p)
    const over = await p.evaluate(() =>
      Array.from(document.querySelectorAll('.kp-banner,.kp-return,.kp-return button,.ct-page'))
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    )
    assert.deepEqual(over, [])
    if (name && process.env.ORBIT_520_SHOTS === '1') {
      const dir = '.local/v520'
      await mkdir(dir, { recursive: true })
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(dir + '/' + name + '520.webp')
    }
  }
  const link = p.locator('.kp-return button')
  const active = p.locator('.kp-banner[data-state=retained]')
  const parked = p.locator('.kp-banner[data-state=parked]')
  async function enter(page = p, local = false) {
    scenario = ''
    automatic = false
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await page.getByLabel('切换控制项目').selectOption(sky)
    } else {
      await page.locator('.mobile-nav .command-nav').click()
      await page.locator('.hb-current').click()
    }
    await page.locator('.kp-status').filter({ hasText: '待确认 1 · 排队 1' }).waitFor()
  }
  async function review() {
    await button(p, '查看临时控制').click()
    await parked.waitFor()
    await link.waitFor()
    await p.evaluate(() => window.scrollTo(0, 0))
    assert.equal(await button(p, '去任务台选任务').count(), 1)
  }
  const refresh = () => p.evaluate(() => window.dispatchEvent(new Event('online')))
  await setup(p, false)
  await p.setViewportSize({ width: 390, height: 925 })
  await enter()
  await shot('returnactive')
  await review()
  await button(p, '返回接管页 · 星图工作室').waitFor()
  const caption = await parked.locator('.kp-head span').innerText()
  await shot('returnphone')
  await p.locator('.theme-btn').click()
  await p.setViewportSize({ width: 320, height: 866 })
  await shot('returndark')
  await p.locator('.theme-btn').click()
  await p.setViewportSize({ width: 390, height: 925 })
  const before = hubReads
  await link.press('Enter')
  await active.waitFor()
  assert.equal(await active.locator('.kp-head span').innerText(), caption)
  assert.equal(hubReads, before + 1)
  await review()
  scenario = 'lost'
  await link.click()
  await parked.getByText(/暂时无法核对/).waitFor()
  scenario = ''
  let release
  delay = new Promise((resolve) => {
    release = resolve
  })
  await link.click()
  await parked.getByText(/正在核对原接管/).waitFor()
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await link.waitFor({ state: 'detached' })
  release()
  delay = undefined
  await p.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await link.waitFor()
  await parked.waitFor()
  await p.evaluate(() => window.dispatchEvent(new Event('offline')))
  await link.waitFor({ state: 'detached' })
  await refresh()
  // Reconnection returns only to the read-only hub, never the in-memory target.
  await p.locator('.hb-page').waitFor()
  assert.equal(await link.count(), 0)
  assert.equal(await parked.count(), 0)
  await active.waitFor()
  assert.equal(await p.locator('.dt-card,.kp-return,.ct-compose').count(), 0)
  assert.deepEqual(writes, [])
  await enter()
  await review()
  automatic = true
  const previous = currentReads
  await link.click()
  await active.waitFor()
  await p
    .locator('.dt-card')
    .getByText(/桌面窗口已最小化/)
    .first()
    .waitFor()
  await refresh()
  await p.waitForTimeout(400)
  assert(currentReads >= previous + 2)
  assert.deepEqual(writes, [])
  automatic = false
  console.log('✓ return by keyboard and pointer, no automatic reveal, stale foreground and retained expiry')
  for (const mode of ['summary', 'changed', 'revoked', 'lease', 'turn', 'expired']) {
    await enter()
    await review()
    scenario = mode
    if (mode === 'summary' || mode === 'expired') {
      await refresh()
      await link.waitFor({ state: 'detached' })
    } else {
      await link.click()
      await parked.getByText(/接管状态有变化/).waitFor()
      assert.equal(await link.count(), 0)
      if (mode === 'changed') await shot('returnchanged')
    }
    assert.equal(await active.count(), 0)
  }
  longName = true
  await p.setViewportSize({ width: 320, height: 680 })
  await enter()
  await review()
  await shot()
  await enter()
  await p.getByLabel('切换控制项目').selectOption(sea)
  await parked.waitFor()
  assert.equal(await link.count(), 0)
  await setup(pc, true)
  await enter(pc, true)
  await button(pc, '查看临时控制').click()
  await pc.locator('.kp-banner[data-state=parked]').waitFor()
  assert.equal(await pc.locator('.kp-return').count(), 0)
  assert.deepEqual(writes, [])
  console.log(
    '✓ changed project, grant, turn, expiry and revocation refused, long names fit, no desktop shortcut',
  )
}, 'control')
