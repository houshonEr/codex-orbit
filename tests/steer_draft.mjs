// No real account, desktop or command. Intercept every control operation on a disposable board.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, pc, call }) => {
  const page = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const [a, b, t] = projects.map((p) => p.id)
  const base = await call('control/status', { project: a })
  const source = board.tasks.find((task) => task.project === a && task.state === 'running')
  const turn = (project, number, title) => ({
    ...source,
    project,
    number,
    title,
    thread: 'thread-' + number,
    id: 'sample-' + number,
    step: '正在核对图例和夜间配色。',
    rev: 'rev-' + number,
  })
  const first = turn(a, 3, '校准星图上的天区标注'),
    second = turn(b, 2, '整理潮汐图图例'),
    third = turn(a, 4, '预览新月观测时间表')
  const temp = turn(t, 7, '复核藏品导览卡')
  const turns = [first, second, third, temp, turn(a, 6, '生成北极星图例')]
  const rights = ['execute', 'interrupt', 'approve']
  const until = Date.now() + 3_600_000
  let lease = until
  let expired = false
  const projectName = (p) => projects.find((x) => x.id === p).name
  let current = first,
    revision = 1,
    scope = 1,
    legacy = false,
    paused = false,
    changed = false,
    revoked = false,
    parkedChange,
    fail = false
  const sent = [],
    exposed = []
  const text = '请保留浅色星图，放大手机端的天区编号，完成后给我一张对照图。'
  const note = '先检查潮汐表的字号。'
  const localOnly = '只在这一页保留的文字'
  const ticket = () => String(revision).padStart(32, '0')
  const meta = () => ({
    temporaryProject: t,
    temporaryUntil: until,
    serverTime: expired ? until : Date.now(),
  })
  const status = (project, local = false) => {
    const active = current.project === project && !revoked
    return {
      ...base,
      ...meta(),
      project,
      local,
      enabled: active || project === t,
      parked: !active && project === t,
      resumed: active && project !== t,
      rights,
      until: project === t ? until : lease,
      rev: 'demo-' + revision,
      channel: project === t ? 'retained' : 'mobile-' + revision,
      draftScope: legacy || !active || local ? undefined : 'authority-' + scope + '-' + project,
      devices: [],
      device: '',
      trust:
        project === t || revoked
          ? null
          : {
              project,
              rights,
              device: '',
              id: 'trust-' + revision,
              until: expired ? until : until + 86400_000,
            },
      pick: null,
      auto: null,
      desktop: active
        ? {
            task: current.id,
            state: paused ? 'paused' : 'ready',
            token: 'selected-' + revision,
            mobile: true,
            selectable: true,
            supported: true,
            lockAccess: true,
            lockReady: true,
            condition: 'locked',
            capabilities: paused ? ['recover'] : ['steer', 'suspend'],
          }
        : project === t
          ? { state: 'off', task: '', selectable: true, lockAccess: true, capabilities: [] }
          : null,
    }
  }
  function hub() {
    return {
      ...meta(),
      local: false,
      activeProject: current.project,
      activeTask: current.id,
      devices: [],
      setup: '',
      free: 0,
      projects: projects.map(({ id: project }) => ({
        project,
        rights,
        until,
        reason: '',
        mode: project === t ? 'temporary' : project === current.project ? 'active' : 'trusted',
        ticket: ticket(),
        tasks: turns
          .filter((x) => x.project === project)
          .map((task) => ({
            task: task.id,
            state: 'running',
            current: task === current,
            approval: false,
            selectable: task !== current,
          })),
      })),
    }
  }
  async function setup(p, local) {
    await p.addInitScript(() => {
      // Keep the simulated connection stable during parallel browser runs.
      if (navigator.connection)
        Object.defineProperty(navigator, 'connection', {
          value: Object.assign(new EventTarget(), { effectiveType: '4g' }),
          configurable: true,
        })
    })
    p.on('request', (r) => {
      const body = r.postData() || ''
      if (body.includes(localOnly) || r.url().includes(encodeURIComponent(localOnly))) exposed.push('request')
    })
    p.on('console', (msg) => {
      if (msg.text().includes(localOnly)) exposed.push('console')
    })
    await p.route('**/api/board*', (r) =>
      r.fulfill({
        json: {
          ...board,
          tasks: turns.map((x) => (changed && x === first ? { ...x, thread: 'changed', rev: 'changed' } : x)),
        },
      }),
    )
    await p.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1],
        fields = r.request().postDataJSON()
      const send = (json) => r.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: projects
            .filter((x) => !revoked || x.id !== current.project)
            .map(({ id: project }) => ({
              project,
              enabled: project === current.project || project === t,
              parked: project === t && current.project !== t,
              temporaryUntil: until,
              trusted: project !== t,
              desktop: current.project === project,
              activeThread: current.thread,
              hub: true,
              waiting: 0,
              queued: 0,
              running: 1,
              rev: String(revision),
            })),
        })
      if (op === 'hub') return send(hub())
      if (op === 'status') {
        const reply = status(fields.project, local)
        if (reply.parked) parkedChange?.(reply)
        return send(reply)
      }
      sent.push({ op, fields })
      if (op === 'trust/switch') {
        current = turns.find((x) => x.id === fields.task)
        revision++
        return send(status(current.project))
      }
      if (op === 'desktop/steer')
        return fail
          ? r.fulfill({ status: 400, json: { error: '模拟拒绝追加' } })
          : send(status(current.project))
      return r.abort()
    })
    await p.reload()
    if (local) await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await enter()
  }
  const sheet = (name) => page.getByRole('dialog', { name, exact: true })
  const modal = sheet('追加指令'),
    input = modal.getByLabel('桌面指令')
  const save = button(modal, '暂存并关闭'),
    take = button(modal, '取回'),
    drop = button(modal, '丢弃'),
    preserve = button(modal, '保留草稿'),
    discard = button(modal, '确认丢弃'),
    preview = button(modal, '预览指令'),
    confirm = button(modal, '确认追加')
  const card = page.locator('.dt-card')
  async function seconds(scope) {
    const timer = scope.getByRole('timer')
    const label = await timer.innerText()
    const match = /^剩余 (\d+) 分 (\d+) 秒$/.exec(label)
    if (match) return Number(match[1]) * 60 + Number(match[2])
    assert.match(label, /^\d+ 秒后清除$/)
    return parseInt(label, 10)
  }
  async function screenshot(label) {
    await inspectDraft()
    const dir = process.env.ORBIT_DRAFT_SHOTS
    if (!dir) return
    await mkdir(dir, { recursive: true })
    await page.mouse.move(0, 0)
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(dir + '/' + label + '982.webp')
  }
  async function enter() {
    await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.hb-current').click()
    await card.waitFor()
  }
  async function open() {
    await button(card, '追加指令').click()
    await input.waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await confirm.count(), 0)
  }
  async function keep(value) {
    await open()
    await input.fill(value)
    await save.click()
    await card.locator('.sd-saved').waitFor()
  }
  async function close() {
    await button(modal, '返回').click()
    await modal.waitFor({ state: 'hidden' })
  }
  async function visit(target) {
    const expected = {
      op: 'trust/switch',
      fields: { project: target.project, task: target.id, ticket: ticket(), confirm: true },
    }
    await button(page, '跨项目切换').click()
    const list = sheet('跨项目切换')
    const label = ['选择任务', projectName(target.project), '第 ' + target.number + ' 轮', target.title].join(
      ' · ',
    )
    await button(list, label).click()
    await button(sheet('确认接管任务'), '确认接管').click()
    await card.getByRole('heading', { name: target.title, exact: true }).waitFor()
    assert.deepEqual(sent.splice(0), [expected])
  }
  async function inspectDraft(label) {
    await inspect(page)
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('.sd-bar,.sd-saved,.sd-actions,.sd-bar button,.ct-sheet .popup-body')]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_440_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_440_SHOTS + '/draft' + label + '440.webp')
  }
  async function shot800(label) {
    if (!process.env.ORBIT_800_SHOTS) return
    await inspect(page)
    await sharp(await page.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(process.env.ORBIT_800_SHOTS + '/' + label + '800.webp')
  }
  async function inspectTemporary() {
    await button(page, '查看临时控制').click()
    await page.locator('.kp-banner[data-state=parked]').waitFor()
    assert.equal(await page.locator('.sd-bar,.sd-saved,.sd-time').count(), 0)
    assert.equal(await page.getByText(localOnly, { exact: false }).count(), 0)
    assert.deepEqual(sent, [])
  }
  const read = (url = 'control/status') =>
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/' + url)
  await setup(page, false)
  await page.setViewportSize({ width: 390, height: 980 })
  await open()
  assert(await save.isDisabled())
  await input.fill('/command')
  assert(await save.isDisabled())
  await input.fill(text)
  await inspectDraft('edit')
  await save.click()
  await card.locator('.sd-saved').waitFor()
  await inspectDraft('saved')
  const original = await seconds(card)
  assert.ok(original <= 600 && original > 570)
  await card.locator('.sd-saved').scrollIntoViewIfNeeded()
  await screenshot('draftnotice')
  await page.waitForFunction(
    (label) => document.querySelector('.sd-saved .sd-time')?.innerText !== label,
    await card.locator('.sd-time').innerText(),
  )
  await visit(second)
  assert.equal(await card.locator('.sd-time').count(), 0)
  await keep(note)
  await visit(third)
  await open()
  assert.equal(await take.count(), 0)
  await close()
  await visit(first)
  await open()
  await take.waitFor()
  assert.ok((await seconds(modal)) < original, 'returning to the task must not restart the countdown')
  await screenshot('draftrestore')
  await inspectDraft('back')
  await page.setViewportSize({ width: 320, height: 780 })
  await input.fill('我已经在输入另一条指令')
  assert(await take.isDisabled())
  await inspectDraft('protect')
  await input.fill('')
  await take.focus()
  await page.keyboard.press('Enter')
  assert.equal(await input.inputValue(), text)
  assert.equal(await confirm.count(), 0)
  await preview.click()
  await modal.locator('.ct-preview').getByText(text, { exact: true }).waitFor()
  assert.equal(await save.count(), 0)
  assert.equal(sent.length, 0)
  await page.setViewportSize({ width: 844, height: 390 })
  await inspectDraft()
  await page.setViewportSize({ width: 390, height: 950 })
  await inspectDraft('preview')
  await button(modal, '返回修改').click()
  await save.click()
  await visit(second)
  await page.locator('.theme-btn').click()
  await open()
  await page.setViewportSize({ width: 1120, height: 850 })
  await inspectDraft('wide')
  await drop.press('Enter')
  await discard.waitFor()
  assert.equal(await take.count(), 0)
  assert.ok(!(await modal.innerText()).includes(note))
  await page.keyboard.press('Escape')
  await take.waitFor()
  assert.ok(await drop.evaluate((el) => el === document.activeElement))
  await drop.click()
  await preserve.click()
  await take.waitFor()
  assert.equal(await input.inputValue(), '')
  await input.fill('保留当前正在编辑的指令')
  await drop.click()
  await discard.click()
  assert.equal(await input.inputValue(), '保留当前正在编辑的指令')
  assert.equal(await take.count(), 0)
  assert.equal(await modal.locator('.sd-time').count(), 0)
  assert.deepEqual(sent, [])
  await close()
  await page.setViewportSize({ width: 390, height: 880 })
  await visit(first)
  await open()
  await take.click()
  assert.equal(await input.inputValue(), text)
  assert.equal(sent.length, 0)
  await preview.click()
  await confirm.click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal(sent.length, 1)
  const sentOnce = sent.pop()
  assert.equal(sentOnce.op, 'desktop/steer')
  assert.equal(sentOnce.fields.text, text)
  assert.equal(sentOnce.fields.task, first.id)
  assert.equal(sentOnce.fields.channel, status(a).channel)
  assert(!('draftScope' in sentOnce.fields))
  await open()
  assert.equal(await take.count(), 0)
  await close()

  // A short original grant must cap the draft even after authority is refreshed.
  // Leaving the discard question open must neither reveal nor retain the text.
  lease = Date.now() + 52_000
  await read()
  await keep(localOnly)
  const capped = await seconds(card)
  assert.ok(capped > 0 && capped <= 52)
  await open()
  assert.ok((await seconds(modal)) <= capped)
  await drop.click()
  await discard.waitFor()
  await screenshot('draftdiscard')
  await page.setViewportSize({ width: 320, height: 740 })
  await inspectDraft()
  assert.equal(await page.getByText(localOnly, { exact: false }).count(), 0)
  lease = until
  await read()
  assert.ok((await seconds(modal)) <= capped)
  await page.evaluate(() => {
    const now = performance.now.bind(performance)
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now() + 60_000 })
  })
  await discard.waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    delete performance.now
  })
  await read()
  assert.equal(await take.count(), 0)
  assert.equal(await page.locator('.sd-time').count(), 0)
  assert.deepEqual(sent, [])
  await close()
  await page.setViewportSize({ width: 390, height: 880 })

  // Checking the retained project's queue is not a desktop switch. The draft stays
  // private until a fresh selection of the exact same turn and an explicit retrieval.
  await visit(temp)
  await keep(localOnly)
  await visit(first)
  await inspectTemporary()
  await shot800('held')
  await visit(temp)
  await open()
  assert.equal(await take.count(), 1, 'a read-only visit must not erase the retained draft')
  await shot800('retrieve')
  await take.click()
  assert.equal(await input.inputValue(), localOnly)
  assert.equal(await confirm.count(), 0)
  assert.deepEqual(sent, [])
  await close()

  // Even if the original status later reappears, a change observed on the read-only
  // page must have discarded the draft. A new active scope cannot unlock it either.
  for (const change of [
    (s) => (s.channel = 'replacement'),
    (s) => (s.temporaryUntil = s.until = until + 1000),
    (s) => (s.rights = ['execute']),
    (s) => (s.desktop.lockAccess = false),
    (s) => (s.desktop = null),
    (s) => (s.draftScope = 'unexpected'),
    null,
  ]) {
    await keep(localOnly)
    await visit(first)
    parkedChange = change
    await inspectTemporary()
    parkedChange = undefined
    if (!change) scope++
    await visit(temp)
    await open()
    assert.equal(await take.count(), 0)
    await close()
  }
  await visit(first)

  // Neither lease expiry nor a changed retrieval scope may leave an old
  // discard question open, even when the original grant is visible again.
  for (const target of [temp, first, null]) {
    if (target && target !== current) await visit(target)
    await keep(localOnly)
    await open()
    await drop.click()
    await discard.waitFor()
    if (target) expired = true
    else scope++
    await discard.waitFor({ state: 'detached' })
    assert.equal(await page.locator('.sd-time').count(), 0)
    expired = false
    await read()
    if (await modal.isVisible()) await close()
    await open()
    assert.equal(await modal.locator('.sd-actions').count(), 0)
    await close()
  }

  // Four rounds, including the original temporary lease, coexist. A fifth cannot evict another.
  for (const task of [first, temp, third, second]) {
    if (task !== current) await visit(task)
    await keep(localOnly + task.id)
  }
  await visit(turns.at(-1))
  await open()
  await input.fill('第五条')
  await modal.getByText('暂存已满，请回原任务取回或丢弃一份。').waitFor()
  assert.doesNotMatch(
    await modal.locator('.sd-bar').innerText(),
    /已暂存|4 轮|星图工作室|潮汐观测站|微型博物馆/,
  )
  assert.equal(await page.locator('.sd-time').count(), 0)
  assert(await save.isDisabled())
  await close()
  await visit(temp)
  await open()
  await take.click()
  assert.equal(await input.inputValue(), localOnly + temp.id)
  await close()
  await visit(first)
  assert.equal(
    await page.evaluate(
      (v) =>
        [
          location.href,
          JSON.stringify(history.state),
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
        ].some((x) => x.includes(v) || x.includes(encodeURIComponent(v))),
      localOnly,
    ),
    false,
  )
  // Identity changes while reviewing, even if the desktop and lease token stay the same.
  await open()
  await take.click()
  await preview.click()
  scope++
  await read()
  await modal.getByRole('alert').waitFor()
  assert.equal(await confirm.count(), 0)
  assert.equal(await modal.getByText(localOnly + first.id).count(), 0)
  await close()
  await keep(localOnly)
  changed = true
  await read('board')
  await card.locator('.sd-saved').waitFor({ state: 'hidden' })
  changed = false
  await read('board')
  await open()
  assert.equal(await take.count(), 0)
  await close()

  // Backtracking to the same identity never restores a removed or expired draft.
  await keep(localOnly)
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 601_000
  })
  await read()
  await card.locator('.sd-saved').waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() - 601_000
  })
  await read()
  await open()
  assert.equal(await take.count(), 0)
  await close()
  await keep(localOnly)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await card.locator('.sd-saved').waitFor({ state: 'hidden' })
  await keep(localOnly)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await card.locator('.sd-saved').waitFor({ state: 'hidden' })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.locator('.hb-page').waitFor()
  assert.equal(await card.count(), 0)
  assert.equal(await page.locator('.sd-saved').count(), 0)
  await enter()
  await open()
  assert.equal(await take.count(), 0)
  await close()
  await keep(localOnly)
  await page.locator('.mobile-nav button').first().click()
  await page.locator('.orbit-hero').waitFor()
  await enter()
  await open()
  assert.equal(await take.count(), 0)
  await close()

  legacy = true
  await read()
  await open()
  assert.equal(await modal.locator('.sd-bar').count(), 0)
  await close()
  legacy = false
  paused = true
  await button(card, '恢复任务').click()
  assert.equal(await sheet('恢复桌面任务').locator('.sd-bar').count(), 0)
  await button(sheet('恢复桌面任务'), '返回').click()
  paused = false
  await keep(localOnly)
  revoked = true
  revision++
  await read()
  await card.waitFor({ state: 'hidden' })
  revoked = false
  revision++
  await Promise.all([read(), read('control/summary')])
  await open()
  assert.equal(await take.count(), 0)
  await close()
  assert.deepEqual(sent, [])

  // A failed send of another instruction must never resurrect an older draft.
  await keep(localOnly)
  await open()
  await input.fill(note)
  await preview.click()
  fail = true
  await confirm.click()
  await modal.getByText('模拟拒绝追加').waitFor()
  await button(modal, '返回修改').click()
  assert.equal(await input.inputValue(), note)
  assert.equal(await take.count(), 0)
  assert.equal(sent.length, 1)
  assert.equal(sent.pop().fields.text, note)
  assert.deepEqual(exposed, [])
  await close()
  await setup(pc, true)
  await button(pc.locator('.dt-card'), '追加指令').click()
  assert.equal(await pc.locator('.sd-bar,.sd-saved').count(), 0)
  assert.deepEqual(sent, [])
  console.log(
    '✓ mobile draft save / retrieve / discard, parked project review, grant changes, confirmation, expiration, privacy, legacy and PC',
  )
}, 'control')
