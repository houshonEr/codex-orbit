// The service keeps the same request. Only the synthetic board changes.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const other = board.projects.find((p) => p.name === '潮汐观测站').id
  const original = board.tasks.find((t) => t.project === project && t.state === 'running')
  const task = { ...original, number: 7, title: '星图标注的夜间配色' }
  const baseline = await call('control/status', { project })
  const now = Date.now(),
    until = now + 3600000
  const desktop = {
    project,
    id: 'approval',
    task: task.id,
    created: now,
    source: 'desktop',
    action: 'approve',
    kind: 'approval',
  }
  const answer = { ...desktop, id: 'control', source: 'control', kind: 'input', action: 'answer' }
  const letter = { ...answer, id: 'letter', source: 'dialogue', until }
  const writes = []
  let current = desktop,
    shown = [task],
    serial = 0,
    release,
    drop = false,
    record
  const inbox = () => (current?.source === 'dialogue' || !current ? [] : [current])
  const dialogue = () => (current?.source === 'dialogue' ? { ...current, serverTime: Date.now() } : null)
  const control = (local) => ({
    ...baseline,
    project,
    local,
    devices: [],
    channel: 'fixture-channel',
    rev: 'sample-' + serial,
    enabled: true,
    rights: ['execute', 'approve'],
    serverTime: Date.now(),
    until,
    inbox: inbox(),
    receipts: record ? [record] : [],
    desktop:
      current?.source === 'desktop'
        ? {
            supported: true,
            mobile: true,
            lockAccess: true,
            lockReady: true,
            selectable: true,
            task: task.id,
            condition: 'locked',
            state: 'ready',
            capabilities: ['approve'],
            token: 'desk-token',
            approval: { id: 'desk-request', detail: '检查手机星图版式。' },
          }
        : null,
    jobs:
      current?.source === 'control'
        ? [
            {
              id: 'sky-job',
              title: '核对配色',
              mobile: true,
              mode: 'new',
              state: 'waiting',
              task: current.task,
              point: current.task,
              question: {
                id: 'job-question',
                kind: 'input',
                title: '星图标签',
                detail: '夜间刻度使用哪套配色？',
                options: ['月白与青绿'],
              },
            },
          ]
        : [],
  })
  const text = (local) => ({
    local,
    project,
    enabled: true,
    channel: 'fixture-text',
    serverTime: Date.now(),
    attention: dialogue(),
    history: [],
    active: dialogue()
      ? {
          id: 'relay-entry',
          task: current.task,
          state: 'waiting',
          request: 'letter-question',
          questions: [{ header: '星图配色', question: '请确认图例配色。', options: [] }],
          exchanges: [],
          answerUntil: until,
        }
      : null,
  })
  async function setup(page, local) {
    await page.clock.install()
    await page.route('**/api/board*', async (r) => {
      const headers = r.request().headers()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await r.fetch({ headers })
      const data = await response.json()
      return r.fulfill({
        json: { ...data, tasks: [...shown, ...data.tasks.filter((t) => t.id !== task.id)] },
        headers: { 'x-sample': String(serial) },
      })
    })
    await page.route('**/api/{control,relay}/**', async (r) => {
      const req = r.request(),
        op = req.url().split('/api/')[1],
        fields = req.postDataJSON()
      const send = (json) => r.fulfill({ json })
      if (op === 'control/summary')
        return send({
          hub: true,
          projects: [],
          dialogue: dialogue(),
          inbox: { approve: 1, answer: 0, join: 0 },
        })
      if (op === 'control/hub')
        return send({
          local,
          serverTime: Date.now(),
          inbox: inbox(),
          dialogue: dialogue(),
          activeProject: project,
          activeTask: task.id,
          temporaryProject: project,
          temporaryUntil: until,
          setup: '',
          free: 0,
          devices: [],
          projects: [
            {
              project,
              mode: 'temporary',
              rights: ['execute', 'approve'],
              until,
              tasks: [],
              ticket: '',
              reason: '',
            },
          ],
        })
      if (op === 'control/status') return send(control(local))
      if (op === 'relay/status') return send(text(local))
      writes.push({ op, fields })
      if (!['control/respond', 'relay/answer'].includes(op)) return r.abort()
      if (release) await release.promise
      current = undefined
      if (fields.track)
        record = {
          id: fields.track,
          op: 'respond',
          task: task.id,
          state: 'received',
          created: now,
          updated: now,
        }
      if (drop) return r.abort()
      return send(op === 'relay/answer' ? text(local) : control(local))
    })
    await page.reload()
    if (local) {
      await page.locator('.theme-btn').click()
      await page.locator('.main-nav').getByText('远程控制', { exact: true }).click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '审批与待办').click()
    await page.locator('.ib-view').first().waitFor()
  }
  const shot = async (page, name) => {
    await inspect(page)
    if (process.env.ORBIT_INBOX_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_INBOX_SHOTS + '/' + name + '942.webp')
  }
  async function update(page, rows) {
    shown = rows
    serial++
    const sync = page.waitForResponse(
      (r) => r.url().includes('/api/board') && r.headers()['x-sample'] === String(serial),
    )
    await page.clock.fastForward(4100)
    await sync
    await page.waitForTimeout(125)
  }
  async function open(page, item) {
    current = item
    if (await page.locator('.ib-detail').count()) {
      await button(page, '返回待办').click()
      await page.locator('.ib-page').waitFor()
    }
    const row = page.locator('.ib-item[data-source="' + item.source + '"] .ib-view')
    await row.click()
    const desk = item.source === 'desktop',
      text = item.source === 'dialogue'
    if (desk) await button(page, '核对并批准').click()
    else if (text) {
      await page.getByLabel('补充回复').fill('优先使用暖色图例。')
      await button(page, '核对回复').click()
    } else {
      await button(page, '月白与青绿').click()
      await button(page, '预览答复').click()
    }
    const submit = button(page, desk ? '仅允许这一次' : text ? '确认回复' : '确认答复')
    await submit.waitFor()
    return submit
  }
  const replacement = { ...task, title: '另一条任务的标题' }
  async function expire(page, item, rows, photo) {
    const submit = await open(page, item)
    await update(page, [
      {
        ...task,
        updated: now,
        summary: '进展更新',
        step: '检查配色',
        files: 4,
        state: item.source === 'dialogue' ? 'done' : task.state,
      },
    ])
    assert.equal(await submit.isEnabled(), true)
    await update(page, rows)
    const stale = page.locator('.ib-stale').filter({ hasText: '无法核实原任务' })
    await stale.waitFor()
    assert.equal(await page.locator('dialog[open],.ct-pending,.dl-question').count(), 0)
    assert.doesNotMatch(
      await page.locator('.ib-detail').innerText(),
      /另一条任务|夜间刻度|暖色图例|检查手机星图/,
    )
    if (photo) await shot(page, photo)
    await update(page, [task])
    assert.equal(await stale.isVisible(), true)
    assert.equal(await submit.count(), 0)
  }
  await setup(mobile, false)
  await expire(mobile, desktop, [replacement], 'reviewphone')
  await mobile.setViewportSize({ width: 320, height: 720 })
  for (const rows of [
    [],
    [{ ...task, archived: true }],
    [{ ...task, thread: 'different' }],
    [{ ...task, project: other }],
    [{ ...task, started: task.started + 1 }],
    [{ ...task, number: 8 }],
    [task, replacement],
  ])
    await expire(mobile, answer, rows)
  await inspect(mobile)
  await mobile.setViewportSize({ width: 390, height: 844 })
  // A project-level or not-yet-indexed request can still be reviewed without
  // attaching the next board record that happens to have the requested ID.
  for (const missing of ['', 'not-indexed']) {
    const confirm = await open(mobile, { ...answer, id: 'unlinked-' + missing, task: missing })
    await update(mobile, [task, { ...replacement, id: 'not-indexed' }])
    assert.equal(await confirm.isEnabled(), true)
    assert.doesNotMatch(await mobile.locator('.ib-detail').innerText(), /另一条任务|第 7 轮/)
    await button(mobile.getByRole('dialog'), '返回').click()
    await update(mobile, [task])
  }
  assert.deepEqual(writes, [])
  async function submitWhileChanging(page, item, op) {
    const confirm = await open(page, item)
    release = Promise.withResolvers()
    const sent = page.waitForRequest((r) => r.url().endsWith('/api/' + op))
    await confirm.click()
    await sent
    await update(page, [replacement])
    assert.equal(await button(page, '返回待办').isDisabled(), true)
    release.resolve()
    release = undefined
  }
  await submitWhileChanging(mobile, answer, 'control/respond')
  await mobile.getByText(/答复已送达/).waitFor()
  await update(mobile, [task])
  drop = true
  await submitWhileChanging(mobile, { ...answer, id: 'lost' }, 'control/respond')
  await mobile.locator('.rc-recheck[data-state="received"]').waitFor()
  assert.equal(writes.length, 2)
  await mobile.unrouteAll({ behavior: 'wait' })
  await mobile.close()
  shown = [task]
  drop = false
  current = letter
  await setup(pc, true)
  await expire(pc, letter, [{ ...task, thread: 'different' }], 'reviewtext')
  const review = await open(pc, { ...letter, id: 'new-text', task: 'not-indexed' })
  await update(pc, [task, { ...replacement, id: 'not-indexed' }])
  assert.equal(await review.isEnabled(), true)
  assert.doesNotMatch(await pc.locator('.ib-detail').innerText(), /另一条任务|第 7 轮/)
  await button(pc.getByRole('dialog'), '返回修改').click()
  await update(pc, [task])
  await submitWhileChanging(pc, letter, 'relay/answer')
  await pc.locator('.dl-status[data-state="received"]').waitFor()
  assert.deepEqual(
    writes.map((w) => w.op),
    ['control/respond', 'control/respond', 'relay/answer'],
  )
  assert.equal(writes[2].fields.request, 'letter-question')
  await pc.unrouteAll({ behavior: 'wait' })
  console.log(
    '✓ original task identity, transient changes, project-only requests, progress and in-flight receipts',
  )
}, 'control')
