// Process-local fixtures only. Simulate independent, expiring control and text channels.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea, art] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const initial = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = () => Date.now() + 7200000
  const until = now() + 3600000
  const sample = (id, project, number, title) => ({ ...source, id, project, number, title, thread: id })
  const tidal = sample('sample-tide', sea, 5, '核对潮汐图的夜间刻度')
  const map = { ...sample('sample-map', art, 3, '确认展厅导览图的排版'), state: 'done' }
  const desktop = {
    id: 'desktop-1',
    project: sky,
    task: source.id,
    source: 'desktop',
    kind: 'approval',
    action: 'approve',
    created: 0,
  }
  const answer = {
    id: 'answer-1',
    project: sea,
    task: tidal.id,
    source: 'control',
    kind: 'input',
    action: 'answer',
    created: now() - 140000,
  }
  const joined = { ...desktop, id: 'terminal-1', project: art, task: '', source: 'terminal', action: 'join' }
  const text = (id, ms = 240000) => ({
    id,
    project: art,
    task: map.id,
    created: now() - 20000,
    until: now() + ms,
  })
  const writes = []
  let rows = []
  let dialogue
  let receipts = []
  let result = 'confirmed'
  let denied = false
  let offline = false
  let replace = false
  let onSubmit = () => {}
  let leaseEnd = until
  let reads = 0
  let rev = 1
  const staleDesktop = { ...desktop, id: 'new-card' }
  const status = (local, project) => {
    const items = rows.filter((r) => r.project === project)
    const approval = items.find((r) => r.source === 'desktop')
    const job = items.find((r) => r.source === 'control')
    return {
      ...initial,
      local,
      project,
      rights: ['approve', 'execute'],
      enabled: true,
      resumed: !local && project === sky,
      channel: 'channel-' + project,
      until,
      serverTime: now(),
      rev: 'mock-' + rev++,
      devices: [],
      inbox: items,
      receipts: receipts.filter((r) => r.project === project),
      auto: local
        ? null
        : { enabled: true, paused: false, state: 'connect', task: source.id, ticket: 'never-automatic' },
      desktop: approval
        ? {
            supported: true,
            mobile: true,
            selectable: true,
            lockReady: true,
            lockAccess: true,
            task: source.id,
            condition: 'locked',
            state: 'ready',
            capabilities: ['approve'],
            token: 'token-' + approval.id,
            approval: { id: 'token-' + approval.id, detail: '核对星图图例与星名的间距。' },
          }
        : null,
      jobs: job
        ? [
            {
              id: 'job-' + job.id,
              state: 'waiting',
              mobile: true,
              title: tidal.title,
              mode: 'new',
              task: tidal.id,
              point: tidal.id,
              thread: tidal.thread,
              question: {
                id: 'question-' + job.id,
                kind: 'input',
                title: '夜间刻度',
                detail: '夜间模式使用哪套配色？',
                options: ['月白与青绿', '暖金与深蓝'],
              },
            },
          ]
        : [],
    }
  }
  async function setup(page, local) {
    await page.route('**/api/board*', async (route) => {
      const headers = route.request().headers()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await route.fetch({ headers })
      if (response.status() !== 200) return route.fallback()
      const value = await response.json()
      return route.fulfill({ response, json: { ...value, tasks: [map, tidal, ...value.tasks] } })
    })
    await page.route('**/api/control/**', (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      const note = dialogue ? { ...dialogue, serverTime: now() } : null
      if (op === 'summary')
        return send({
          hub: true,
          projects: [],
          dialogue: note,
          inbox: Object.fromEntries(
            ['approve', 'answer', 'join'].map((key) => [key, rows.filter((i) => i.action === key).length]),
          ),
        })
      if (op === 'hub') {
        reads++
        assert.deepEqual(fields, {})
        if (offline) return route.abort()
        return send({
          local,
          serverTime: now(),
          dialogue: note,
          inbox: rows,
          activeProject: sky,
          activeTask: source.id,
          temporaryProject: sea,
          temporaryUntil: until,
          setup: '',
          free: 0,
          devices: [],
          projects: [sky, sea, ...(local ? [art] : [])].map((project) => ({
            project,
            mode: project === sky ? 'active' : project === sea ? 'temporary' : 'available',
            until: project === sky ? leaseEnd : until,
            rights: denied && project === sky ? ['execute'] : ['approve', 'execute'],
            tasks: [],
            ticket: '',
            reason: '',
          })),
        })
      }
      if (op === 'status') {
        if (replace && fields.project === sky) {
          rows = rows.map((r) => (r === desktop ? staleDesktop : r))
          replace = false
        }
        return send(status(local, fields.project))
      }
      writes.push({ op, fields })
      assert.ok(['respond', 'desktop/decide'].includes(op))
      assert.match(fields.track, /^[a-f0-9]{32}$/)
      const row = rows.find((r) => r.project === fields.project)
      assert.equal(fields.request, (op === 'respond' ? 'question-' : 'token-') + row.id)
      rows = rows.filter((r) => r !== row)
      receipts.unshift({
        id: fields.track,
        op,
        project: row.project,
        task: row.task,
        state: result,
        created: now(),
        updated: now(),
      })
      onSubmit()
      if (result === 'lost') return route.abort()
      return send(status(local, fields.project))
    })
    await page.route('**/api/relay/**', (route) => {
      const req = route.request(),
        op = req.url().split('/api/relay/')[1],
        fields = req.postDataJSON()
      assert.equal(fields.project, art)
      const entry = dialogue && {
        id: 'sample-relay',
        task: map.id,
        state: 'waiting',
        request: 'request-' + dialogue.id,
        questions: [{ header: '展厅导览', question: '导览图首先呈现哪些信息？', options: [] }],
        exchanges: [],
        answerUntil: dialogue.until,
      }
      if (op !== 'status') {
        writes.push({ op, fields })
        assert.equal(op, 'answer')
        assert.equal(fields.request, entry.request)
        assert.equal(fields.id, entry.id)
        dialogue = undefined
      }
      return route.fulfill({
        json: {
          local,
          enabled: true,
          serverTime: now(),
          channel: 'sample-letters',
          attention: dialogue,
          active: dialogue ? entry : null,
          history: [],
        },
      })
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '审批与待办').click()
    await page.locator('.ib-item').first().waitFor()
  }
  const preview = (p) => p.locator('.in-next')
  const next = (p) => button(p, '核对下一项')
  const original = (p, source) => p.locator('.ib-item[data-source="' + source + '"] .ib-view')
  const online = (p) => p.evaluate(() => window.dispatchEvent(new Event('online')))
  const sync = async (p) => {
    const read = p.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(p, '同步待办').click()
    await read
  }
  const submit = async (p) => {
    await button(p, '月白与青绿').click()
    await button(p, '预览答复').click()
    assert.equal(await preview(p).count(), 0)
    await button(p, '确认答复').click()
  }
  const reply = async (p) => {
    assert.equal(await p.getByLabel('补充回复').inputValue(), '')
    assert.equal(await p.locator('dialog[open]').count(), 0)
    await p.getByLabel('补充回复').fill('先展示展区分布。')
    await button(p, '核对回复').click()
    await button(p, '确认回复').click()
    await p.locator('.dl-status[data-state="received"]').waitFor()
  }
  const back = async (p) => {
    await button(p, '返回待办').click()
    await p.locator('.ib-page').waitFor()
  }
  const shot = async (p, label = '', width = 390, height = 844) => {
    await p.setViewportSize({ width, height })
    await inspect(p)
    assert.deepEqual(
      await p.evaluate(() =>
        [...document.querySelectorAll('.in-next,.in-summary,.in-body,.in-meta,.ib-detail,.ib-paper')]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.className),
      ),
      [],
    )
    if (!label || process.env.ORBIT_370_SHOTS !== '1') return
    const dir = '.local/v370'
    await mkdir(dir, { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 93 })
      .toFile(dir + '/' + label + '370.webp')
  }
  // Desktop approval stays on its own receipt until the exact track settles.
  rows = [joined, desktop, answer]
  result = 'pending'
  dialogue = text('letter-pc')
  await setup(pc, true)
  await original(pc, 'desktop').click()
  await button(pc, '核对并批准').click()
  await button(pc, '仅允许这一次').click()
  await pc.getByText(/决定已提交/).waitFor()
  assert.equal(await next(pc).count(), 0)
  const ref = receipts[0].id
  receipts[0].id = 'another-tracked-decision'
  receipts[0].state = 'confirmed'
  await online(pc)
  await inspect(pc)
  assert.equal(await next(pc).count(), 0)
  receipts[0].id = ref
  await online(pc)
  await next(pc).waitFor()
  await preview(pc)
    .getByText(/另有 2 项/)
    .waitFor()
  await preview(pc).getByText(map.title).waitFor()
  // Neither response order nor a matching operation may disambiguate a repeated full ID.
  receipts.push({ ...receipts[0], op: 'respond', state: 'uncertain' })
  await button(pc, '重新核对待办').click()
  await next(pc).waitFor({ state: 'detached', timeout: 6500 })
  assert.equal(writes.length, 1)
  receipts.pop()
  await online(pc)
  await next(pc).waitFor()
  await preview(pc).getByText(map.title).waitFor()
  await shot(pc, 'nextwide', 1440, 894)
  await next(pc).press('Enter')
  await pc.getByLabel('补充回复').waitFor()
  assert.equal(writes.length, 1)
  await reply(pc)
  await preview(pc)
    .getByText(/另有 1 项/)
    .waitFor()
  await preview(pc).getByText(tidal.title).waitFor()
  await next(pc).click()
  await pc.getByLabel('补充答复').waitFor()
  assert.equal(await pc.getByLabel('补充答复').inputValue(), '')
  assert.equal(await pc.locator('dialog[open]').count(), 0)
  assert.equal(writes.length, 2)
  await pc.unrouteAll({ behavior: 'wait' })
  await pc.close()

  // An independent text-only question wins over normal requests within the current filter.
  rows = [desktop, answer]
  result = 'received'
  dialogue = text('letter-phone', 55000)
  await setup(mobile, false)
  await button(mobile, '待答复').click()
  await mobile.getByLabel('搜索待办').fill('图')
  await original(mobile, 'control').click()
  const before = reads
  await submit(mobile)
  await next(mobile).waitFor()
  assert.ok(reads > before)
  await preview(mobile)
    .getByText(/另有 1 项/)
    .waitFor()
  await preview(mobile).locator('.dl-countdown[data-urgent=true]').waitFor()
  assert.doesNotMatch(await preview(mobile).textContent(), /先展示|月白|星图工作室|token-|request-/)
  await shot(mobile, 'nextphone')
  for (const width of [320, 360, 430, 768, 390]) await shot(mobile, '', width, width === 320 ? 580 : 844)
  await next(mobile).press('Enter')
  await mobile.waitForFunction(() => document.activeElement?.matches('.ib-detail h1'))
  await mobile.getByLabel('补充回复').waitFor()
  await mobile.locator('.dl-question').click()
  await shot(mobile, 'nextquestion')
  assert.equal(writes.length, 3)
  await reply(mobile)
  await inspect(mobile)
  assert.equal(await next(mobile).count(), 0)
  await back(mobile)
  assert.equal(await mobile.getByLabel('搜索待办').inputValue(), '图')
  assert.equal(await button(mobile, '待答复').getAttribute('aria-pressed'), 'true')
  await mobile.getByLabel('搜索待办').fill('')
  await button(mobile, '全部').click()
  await mobile.locator('.theme-btn').click()
  // One project only. The next request on the same turn cannot reuse a prior answer.
  rows = [desktop, answer]
  await sync(mobile)
  await mobile.getByLabel('筛选待办项目').selectOption(sea)
  await original(mobile, 'control').click()
  onSubmit = () => rows.push({ ...answer, id: 'second-answer' })
  await submit(mobile)
  onSubmit = () => {}
  await preview(mobile)
    .getByText(/另有 1 项/)
    .waitFor()
  await preview(mobile).getByText(tidal.title).waitFor()
  await next(mobile).click()
  await mobile.getByLabel('补充答复').waitFor()
  assert.equal(await mobile.getByLabel('补充答复').inputValue(), '')
  assert.equal(await mobile.locator('.ct-pending [aria-pressed=true]').count(), 0)
  assert.ok(await button(mobile, '预览答复').isDisabled())
  await back(mobile)
  assert.equal(await mobile.getByLabel('筛选待办项目').inputValue(), sea)
  await mobile.getByLabel('筛选待办项目').selectOption('')
  // An unavailable hub never offers stale request details, and a changed
  // original request is rechecked at the destination before showing controls.
  await original(mobile, 'control').click()
  await submit(mobile)
  await preview(mobile).getByText(source.title).waitFor()
  await shot(mobile, 'nextapproval')
  offline = true
  await online(mobile)
  await preview(mobile).waitFor({ state: 'detached' })
  offline = false
  await online(mobile)
  await next(mobile).waitFor()
  replace = true
  await next(mobile).click()
  await mobile.locator('.ib-stale').waitFor()
  assert.equal(await button(mobile, '核对并批准').count(), 0)
  assert.equal(writes.length, 6)
  await back(mobile)
  const openAndSend = async (id) => {
    rows = [desktop, { ...answer, id }]
    await sync(mobile)
    await original(mobile, 'control').click()
    await submit(mobile)
  }
  await openAndSend('permission')
  await next(mobile).waitFor()
  denied = true
  await online(mobile)
  await mobile.locator('.in-expired').waitFor()
  assert.doesNotMatch(await mobile.locator('.ib-detail').textContent(), /星图工作室/)
  await shot(mobile, 'nextchanged')
  await back(mobile)
  denied = false
  onSubmit = () => {
    leaseEnd = now() + 1900
  }
  await openAndSend('expiry')
  onSubmit = () => {}
  await next(mobile).waitFor()
  await mobile.locator('.in-expired').waitFor()
  assert.equal(await next(mobile).count(), 0)
  await back(mobile)
  leaseEnd = until
  result = 'uncertain'
  await openAndSend('uncertain')
  await mobile.getByText(/答复已送达/).waitFor()
  await inspect(mobile)
  assert.equal(await next(mobile).count(), 0)
  await back(mobile)
  result = 'lost'
  await openAndSend('lost')
  await mobile.locator('.rc-recheck').waitFor()
  assert.equal(await next(mobile).count(), 0)
  assert.deepEqual(
    writes.map((w) => w.op),
    ['desktop/decide', 'answer', 'respond', 'answer', ...Array(6).fill('respond')],
  )
  await mobile.unrouteAll({ behavior: 'wait' })
  console.log(
    '✓ next review after a verified receipt, filters, permissions, fresh detail, independent drafts, rerouting, timers and offline states',
  )
}, 'control')
