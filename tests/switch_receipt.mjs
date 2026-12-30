// Only the loopback demo board is used. Intercept every mobile control request.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const initial = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const sample = (id, number, title, state = 'running') => ({
    ...source,
    project: sea,
    id,
    thread: id,
    number,
    title,
    state,
    step: '已对齐刻度间距，正在复核月相注释。',
  })
  const target = sample('tidal-chart', 4, '核对潮汐图的夜间标尺')
  const stopped = sample('tidal-legend', 8, '校准沿岸观测图例', 'interrupted')
  const turns = [source, target, stopped]
  const rights = ['execute', 'interrupt', 'approve']
  const until = Date.now() + 3600000
  const sent = []
  let statusReads = 0
  let current = source
  let cycle = 1
  // The expiry is an absolute server deadline. Keep the first post-expiry
  // read in flight until the disabled receipt UI has been inspected.
  let expiry = 0
  let release
  const respond = new Promise((resolve) => {
    release = resolve
  })
  let offline = false
  let boardChanged = false
  let legacy = false
  let auto = false
  let lastSwitch
  let adjust = () => {}
  const ticket = () => cycle.toString(16).padStart(32, '0')
  const ref = () => cycle.toString(16).padStart(24, '0')
  const status = (project) => {
    const active = project === current.project
    return {
      ...initial,
      project,
      local: false,
      enabled: active,
      resumed: active,
      rights,
      serverTime: Date.now(),
      until,
      channel: 'demo-control',
      rev: 'demo-' + cycle,
      devices: [],
      device: '',
      trust: { id: 'demo-rule', project, rights, device: '', until },
      auto: auto
        ? {
            enabled: true,
            paused: false,
            state: active ? 'connect' : 'resume',
            ticket: 'unexpected-auto',
            task: current.id,
          }
        : null,
      pick: null,
      desktop: active
        ? {
            state: 'ready',
            task: current.id,
            token: 'demo-turn',
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: ['steer', 'suspend'],
          }
        : null,
    }
  }
  const hub = () => {
    const value = {
      local: false,
      serverTime: Date.now(),
      activeProject: current.project,
      activeTask: current.id,
      lastSwitch: legacy ? undefined : lastSwitch,
      readiness: {
        installed: true,
        listener: true,
        selectable: true,
        lockAccess: true,
        desktop: {
          state: 'ready',
          condition: 'locked',
          mobile: true,
          lockReady: true,
          capabilities: ['steer', 'suspend'],
        },
      },
      devices: [],
      free: 0,
      setup: '',
      projects: [sky, sea].map((project) => ({
        project,
        rights,
        until,
        mode: project === current.project ? 'active' : 'trusted',
        tasks: turns
          .filter((t) => t.project === project)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === current,
            selectable: t !== current,
            approval: false,
          })),
        reason: '',
        ticket: ticket(),
        switchRef: legacy ? undefined : ref(),
      })),
    }
    value.lastSwitch = value.lastSwitch && { ...value.lastSwitch }
    adjust(value)
    return value
  }
  await page.route('**/api/board*', async (route) => {
    const headers = route.request().headers()
    delete headers['if-none-match']
    delete headers['x-orbit-delta']
    const response = await route.fetch({ headers })
    if (response.status() !== 200) return route.fallback()
    const value = await response.json()
    const task = boardChanged ? { ...target, thread: 'a-different-thread' } : target
    return route.fulfill({ response, json: { ...value, tasks: [task, stopped, ...value.tasks] } })
  })
  await page.route('**/api/control/**', async (route) => {
    const req = route.request()
    const op = req.url().split('/api/control/')[1]
    const fields = req.postDataJSON()
    const send = (json) => route.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: [sky, sea].map((project) => ({
          project,
          hub: true,
          enabled: project === current.project,
          trusted: true,
          automatic: true,
          waiting: 0,
          queued: 0,
          running: 1,
          canExecute: false,
          rev: String(cycle),
        })),
      })
    if (op === 'status') {
      statusReads++
      return send(status(fields.project))
    }
    if (op === 'hub') {
      assert.deepEqual(fields, {})
      if (offline) return route.abort()
      const value = hub()
      if (expiry && value.serverTime >= expiry) await respond
      return send(value)
    }
    sent.push({ op, fields })
    if (op === 'trust/switch') {
      current = turns.find((t) => t.id === fields.task)
      lastSwitch = { ref: ref(), project: current.project, task: current.id, received: Date.now() }
      cycle++
      offline = cycle === 2
    }
    return route.abort()
  })
  const sheet = page.locator('dialog[open]').filter({ has: page.locator('.sr-check') })
  const state = async (value) => {
    await sheet.locator('.sr-check[data-state="' + value + '"]').waitFor()
    assert.equal(await sheet.locator('.sr-view').count(), value === 'received' ? 1 : 0)
    assert.equal(await sheet.getByRole('button', { name: /确认接管|确认定位/ }).count(), 0)
    assert.doesNotMatch(await sheet.innerText(), /[a-f0-9]{24}/)
  }
  const windowIs = (kind) => sheet.locator('.sr-window[data-window="' + kind + '"]').waitFor()
  const shot = async (label) => {
    await inspect(page)
    assert.deepEqual(
      await sheet
        .locator('.ct-actions,.sr-turn,.sr-check,.sr-state,.sr-window')
        .evaluateAll((nodes) =>
          nodes
            .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
            .map((el) => el.className),
        ),
      [],
    )
    if (!label || process.env.ORBIT_330_SHOTS !== '1') return
    const dir = '.local/v330'
    await mkdir(dir, { recursive: true })
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 93 })
      .toFile(dir + '/' + label + '330.webp')
  }
  const issue = async (t, quick = false) => {
    const expected = ticket()
    const interrupted = t.state === 'interrupted'
    const card = page.locator(quick ? '.qs-card' : '.hb-card').filter({ hasText: t.title })
    await card.locator(quick ? '.qs-row' : '.hb-entry').click()
    const confirm = page.getByRole('dialog', {
      name: interrupted ? '定位已中断的任务' : '确认接管任务',
      exact: true,
    })
    await button(confirm, interrupted ? '确认定位' : '确认接管').press('Enter')
    await sheet.getByText(/未收到回执/).waitFor()
    assert.deepEqual(sent.at(-1), {
      op: 'trust/switch',
      fields: { project: t.project, task: t.id, ticket: expected, confirm: true },
    })
  }
  const check = async (change = () => {}) => {
    adjust = change
    const reply = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(sheet, '重新核对').click()
    await reply
  }
  const online = () => page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  await issue(target)
  await state('offline')
  await shot('switchoffline')
  offline = false
  await check((h) => {
    h.readiness.desktop.state = 'checking'
  })
  await state('received')
  await windowIs('checking')
  await shot('switchchecking')
  await check((h) =>
    Object.assign(h.readiness.desktop, { state: 'blocked', condition: 'draft', lockReady: false }),
  )
  await windowIs('manual')
  await shot('switchblocked')
  for (const change of [
    (h) => {
      h.readiness.desktop = null
    },
    (h) => {
      h.readiness.desktop.lockReady = false
    },
    (h) => {
      h.readiness.desktop.mobile = false
    },
    (h) => {
      h.readiness.lockAccess = false
    },
  ]) {
    await check(change)
    await windowIs('manual')
  }
  await check()
  await windowIs('ready')
  await sheet.getByText('电脑已收到本次选择').waitFor()
  await shot('switchready')
  await check((h) => Object.assign(h.readiness.desktop, { condition: 'ok', lockReady: false }))
  await windowIs('ready')
  await sheet.getByText(/请在控制页核对当前轮次/).waitFor()
  boardChanged = true
  await online()
  await state('scope')
  assert.doesNotMatch(await sheet.innerText(), /潮汐/)
  boardChanged = false
  await online()
  await state('received')
  for (const width of [320, 360, 430, 768, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 })
    await shot()
  }
  // A different tab may have chosen this same target. Only the original
  // pre-submit ref, visible turn, current authorization and board may match.
  for (const change of [
    (h) => {
      h.lastSwitch.ref = ref()
    },
    (h) => {
      h.lastSwitch.task = source.id
    },
    (h) => {
      h.lastSwitch.project = sky
    },
    (h) => {
      h.activeProject = sky
    },
    (h) => {
      h.activeTask = source.id
    },
    (h) => {
      h.projects[1].mode = 'trusted'
    },
    (h) => {
      h.projects[1].tasks[0].current = false
    },
    (h) => {
      h.lastSwitch.received = h.serverTime + 1000
    },
    (h) => {
      h.lastSwitch.received = h.serverTime - 1800000
    },
    (h) => {
      delete h.lastSwitch
    },
  ]) {
    await check(change)
    await state('unverified')
    assert.ok(!(await sheet.innerText()).includes(target.title))
  }
  await shot('switchunknown')
  await check((h) => {
    h.projects[1].until = h.serverTime - 1
  })
  await state('scope')
  assert.doesNotMatch(await sheet.innerText(), /潮汐/)
  await check((h) => {
    h.projects.pop()
  })
  await state('scope')
  await check((h) => {
    expiry ||= h.serverTime + 950
    h.projects[1].until = expiry
  })
  await state('received')
  await state('unverified')
  release()
  await state('scope')
  expiry = 0
  offline = true
  await online()
  await state('offline')
  adjust = () => {}
  offline = false
  await online()
  await state('received')
  auto = true
  await button(sheet, '查看控制').press('Enter')
  await page.locator('.dt-card[data-desktop=ready]').waitFor()
  await button(page, '追加指令').waitFor()
  assert.equal(sent.length, 1)
  auto = false
  await page.locator('.theme-btn').click()
  await button(page, '全项目任务台').click()
  await page.locator('.hb-current').click()
  // Open a quick switch from a normal (non-manual) control page. While its
  // dialog is open even an otherwise eligible automatic ticket cannot fire.
  await button(page, '跨项目切换').click()
  await issue(source, true)
  await state('received')
  auto = true
  const before = statusReads
  await online()
  await state('received')
  await shot('switchquick')
  assert.ok(statusReads > before)
  assert.equal(sent.length, 2)
  await button(sheet, '查看控制').click()
  await page.locator('.dt-card[data-desktop=ready]').waitFor()
  await button(page, '追加指令').waitFor()
  auto = false
  await button(page, '全项目任务台').click()
  adjust = (h) => Object.assign(h.readiness.desktop, { state: 'paused', capabilities: ['recover'] })
  await issue(stopped)
  await windowIs('paused')
  await sheet.getByText(/另行确认恢复/).waitFor()
  await button(sheet, '返回').click()
  legacy = true
  await online()
  await issue(source)
  await state('legacy')
  await check()
  await state('legacy')
  await button(sheet, '返回').click()
  assert.deepEqual(
    sent.map((w) => w.op),
    Array(4).fill('trust/switch'),
  )
  await page.unrouteAll({ behavior: 'wait' })
  console.log(
    '✓ read-only switch recovery in both mobile routes, expiry, device scope, other tabs, legacy hosts, keyboard and 320 px',
  )
}, 'control')
