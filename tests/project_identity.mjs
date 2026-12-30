// Only synthetic, local tasks. A single simulated confirmation is intercepted
// and checked against the original project, task and offer, never a label.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const base = board.projects.find((p) => p.name === '星图工作室')
  const source = board.tasks.find((t) => t.project === base.id && t.state === 'running')
  const baseline = await call('control/status', { project: base.id })
  const name = '海岸图册'
  const one = '同名 1 · ' + name
  const two = '同名 2 · ' + name
  const three = '同名 3 · ' + name
  const a = { ...base, id: 'example-a', name }
  const b = { ...base, id: 'example-b', name }
  const c = { ...base, id: 'example-c', name: '观测日志' }
  const literal = { ...base, id: 'example-d', name: one }
  const denied = { ...base, id: 'example-private', name: '山野写生' }
  const sample = Date.now()
  const until = sample + 4 * 3600000
  const rights = ['execute', 'interrupt', 'approve']
  const title = '核对手绘地图的潮位标记'
  const task = (project, number, title, step, n) => ({
    ...source,
    project: project.id,
    id: 'example-turn-' + n,
    thread: 'example-thread-' + n,
    title,
    number,
    step,
    started: sample - (65 - n * 3) * 60000,
    updated: sample - n * 60000,
    cover: null,
    brief: { focus: step, stage: '执行中', completed: n % 4, total: 5 },
  })
  const current = task(a, 8, title, '校对春季观测点与月相图。', 1)
  const goal = task(b, 8, title, '核对夏季地图上的观测点。', 2)
  const other = task(c, 3, '汇总本周航线日志', '对照航线与风向。', 3)
  const rows = [
    current,
    goal,
    other,
    task(b, 6, '统一图册内页的标题', '检查标注颜色。', 4),
    task(a, 5, '调整海岸线插图', '校对图例的印刷尺寸。', 5),
    task(c, 2, '校对三座观测站的名称', '复核中英文地名与坐标。', 6),
  ]
  const writes = []
  async function exercise(page, local) {
    let active = current
    let projects = [a, b, c]
    const hub = () => ({
      local,
      serverTime: sample,
      devices: [],
      setup: '',
      free: 0,
      activeProject: active.project,
      activeTask: active.id,
      inbox: [current, goal].map((t, i) => ({
        id: 'sample-item-' + i,
        project: t.project,
        task: t.id,
        source: 'control',
        kind: 'input',
        action: 'answer',
        created: sample + i,
      })),
      projects: projects.map(({ id }) => ({
        project: id,
        mode: id === active.project ? 'active' : 'trusted',
        rights,
        until,
        trustedUntil: until + 21 * 86400000,
        trustedRights: rights,
        ticket: local ? '' : 'offer-' + id,
        reason: '',
        tasks: rows
          .filter((t) => t.project === id)
          .map((t) => ({
            task: t.id,
            state: t.state,
            current: t === active,
            approval: false,
            selectable: !local && t !== active,
          })),
      })),
    })
    const status = (project) => ({
      ...baseline,
      local,
      project,
      enabled: project === active.project,
      resumed: project === active.project,
      channel: 'sample',
      rev: active.id,
      devices: [],
      device: '',
      serverTime: sample,
      until,
      rights,
      trust: { id: 'example-rule', project, until: until + 21 * 86400000, rights, device: '' },
      desktop:
        project === active.project
          ? {
              task: active.id,
              state: 'ready',
              token: 'connection',
              mobile: true,
              selectable: true,
              supported: true,
              condition: 'locked',
              lockReady: true,
              lockAccess: true,
              capabilities: ['steer', 'suspend'],
            }
          : null,
    })
    await page.route('**/api/board*', (route) =>
      route.fulfill({ json: { ...board, projects: [...projects, denied], tasks: rows } }),
    )
    await page.route('**/api/control/**', (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: 0, answer: 2, join: 0 },
          projects: projects.map((p) => ({
            project: p.id,
            enabled: active.project === p.id,
            trusted: true,
            desktop: active.project === p.id,
            waiting: 0,
            queued: 0,
            running: 1,
            rev: active.id,
          })),
        })
      if (op === 'hub') {
        assert.deepEqual(fields, {})
        return send(hub())
      }
      if (op === 'status') return send(status(fields.project))
      writes.push({ op, fields })
      if (local || op !== 'trust/switch' || fields.project !== b.id || fields.task !== goal.id)
        return route.abort()
      active = goal
      return send(status(active.project))
    })
    // Avoid treating the test runner's variable network estimates as a phone
    // changing transport while a naming-only update is under review.
    await page.addInitScript(() => {
      if (navigator.connection)
        Object.defineProperty(navigator, 'connection', {
          value: Object.assign(new EventTarget(), { effectiveType: '4g' }),
          configurable: true,
        })
    })
    await page.clock.install()
    await page.reload()
    const sync = async (next) => {
      projects = next
      const pending = Promise.all([
        page.waitForResponse('**/api/board*'),
        page.waitForResponse('**/api/control/hub'),
      ])
      await page.clock.fastForward(5100)
      await pending
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
    }
    const screen = async (width, height, shot = '') => {
      await page.setViewportSize({ width, height })
      await page.mouse.move(0, 0)
      await page.evaluate(() => {
        document.activeElement?.blur()
        const sheet = document.querySelector('dialog[open] .popup-body')
        if (sheet) sheet.scrollTop = 0
        else {
          const pins = document.querySelector('.hp-shelf')
          window.scrollTo(0, pins ? pins.getBoundingClientRect().top + scrollY - 68 : 0)
        }
      })
      await inspect(page)
      const over = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.hb-tools,.hb-main,.hb-card,.hb-current,.hl-row,.ct-toolbar,.ct-panel,.pv-line,.si-row,.si-row > div,.ct-sheet,.qs-card,.qs-identity,.hp-shelf,.hp-cell,.tm-read,.ib-item',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(over, [], width + ' px ' + JSON.stringify(over))
      if (shot && process.env.ORBIT_TITLE_SHOTS)
        await sharp(await page.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_TITLE_SHOTS + '/title' + shot + '930.webp')
    }
    const preview = page.getByRole('dialog', { name: '任务速览', exact: true })
    const review = page.getByRole('dialog', { name: '确认接管任务', exact: true })
    const confirm = button(review, '确认接管')
    const search = page.getByLabel('搜索全项目任务')
    const targets = page.getByLabel('筛选任务项目')
    const item = (label) =>
      page.locator('.hb-card,.hl-row').filter({ hasText: label }).filter({ hasText: title })
    const checkPair = async () => {
      await item(one).waitFor()
      await item(two).waitFor()
      await page
        .locator('.hb-current')
        .getByText('当前接管 · ' + one)
        .waitFor()
      assert.equal(await targets.locator('option').filter({ hasText: denied.name }).count(), 0)
      assert.equal(await targets.locator('option').filter({ hasText: name }).count(), 2)
      assert.equal(await button(page, '任务速览 · ' + two + ' · 第 8 轮 · ' + title).count(), 1)
      assert.equal(await page.locator('.hb-member').filter({ hasText: two }).count(), 1)
    }
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '项目一览' }).click()
      const projectSearch = page.getByLabel('搜索项目', { exact: true })
      await projectSearch.fill(name)
      assert.equal(await page.locator('.project-card').count(), 2)
      await projectSearch.fill(two)
      assert.equal(await page.locator('.project-card').count(), 0)
      await page.locator('.folders button').getByText(two, { exact: true }).click()
      assert.equal(await page.locator('.desk-switch select').inputValue(), b.id)
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await checkPair()
    if (local) await screen(1440, 1190, 'wide')
    else await screen(320, 640)
    await button(page, '列表视图').click()
    await checkPair()
    await search.fill('同名 2')
    assert.equal(await page.locator('.hl-row').count(), 0)
    await search.clear()
    await targets.selectOption(b.id)
    await search.fill('海岸 第8轮')
    assert.equal(await page.locator('.hl-row').count(), 1)
    await search.press('ArrowDown')
    await item(two).locator('.hb-entry:focus').waitFor()
    await search.clear()
    await targets.selectOption('')
    await item(two).locator('.hp-pin').press('Enter')
    await page.locator('.hp-cell').getByText(two, { exact: true }).waitFor()
    await sync([c, b, a])
    await checkPair()
    if (!local) await screen(410, 903, 'phone')
    await item(two).locator('.pv-trigger').press('Enter')
    await preview.getByText(two, { exact: true }).waitFor()
    await screen(local ? 1160 : 320, 810)
    await button(preview, '定位当前行').click()
    await item(two).locator('.pv-trigger:focus').waitFor()
    await button(page, '审批与待办').click()
    await page.locator('.ib-item').getByText(one, { exact: true }).waitFor()
    await page.locator('.ib-item').getByText(two, { exact: true }).waitFor()
    await page.getByLabel('搜索待办').fill('同名 1')
    assert.equal(await page.locator('.ib-item').count(), 0)
    await button(page, '返回控制').click()
    await checkPair()
    if (local) {
      await sync([literal, c, b, a])
      await item(three).waitFor()
      assert.equal(await targets.locator('option').filter({ hasText: one }).count(), 1)
      const secondLiteral = { ...literal, id: 'example-e' }
      await sync([literal, c, a, secondLiteral, b])
      await targets
        .locator('option')
        .filter({ hasText: one + '（2）' })
        .waitFor({ state: 'attached' })
      const names = await targets.locator('option').allTextContents()
      assert.equal(new Set(names).size, names.length)
      assert.doesNotMatch(names.join(' '), /同名 \d+ · 同名/)
      await sync([c, a, b])
      await checkPair()
      await page.locator('.hb-current').click()
      await page.locator('.fc-identity h2').getByText(one).waitFor()
      assert.match(await page.getByLabel('切换控制项目').locator('option:checked').innerText(), /同名 1/)
      return
    }
    await button(page, '查看信任详情').click()
    const trust = page.getByRole('dialog', { name: '本手机的项目信任' })
    await trust.getByText(one, { exact: true }).waitFor()
    await trust.getByText(two, { exact: true }).waitFor()
    await trust.getByLabel('搜索信任项目').fill('同名 2')
    assert.equal(await trust.locator('.tm-read').count(), 0)
    await button(trust, '返回').click()
    await page.locator('.theme-btn').click()
    const verify = async () => {
      await review
        .getByRole('group', { name: '当前接管' })
        .getByText(one + ' · 第 8 轮')
        .waitFor()
      await review
        .getByRole('group', { name: '本次目标' })
        .getByText(two + ' · 第 8 轮')
        .waitFor()
      await confirm.waitFor()
      assert.doesNotMatch(await review.innerHTML(), /example-|offer-/)
    }
    await item(two).locator('.hb-entry').press('Enter')
    await verify()
    await sync([a, b, c])
    await verify()
    await screen(320, 670)
    await screen(390, 925, 'night')
    // A new project takes a literal display name. Both old labels change,
    // even though the project, ticket, task and stored name stayed the same.
    await sync([literal, a, b, c])
    await review.getByRole('alert').waitFor()
    await sync([a, b, c])
    assert.equal(await confirm.count(), 0)
    await button(review, '返回').click()
    await checkPair()
    await page.locator('.hb-current').click()
    await page.locator('.fc-identity h2').getByText(one).waitFor()
    await button(page, '跨项目切换').click()
    const quick = page.getByRole('dialog', { name: '跨项目切换', exact: true })
    const choose = button(quick, '选择任务 · ' + two + ' · 第 8 轮 · ' + title)
    await choose.press('Enter')
    await verify()
    // A raw rename imitates the same caption. Do not let the offer survive.
    await sync([a, { ...b, name: two }, c])
    await review.getByRole('alert').waitFor()
    assert.equal(await confirm.count(), 0)
    await button(review, '返回').click()
    await sync([a, b, c])
    await choose.press('Enter')
    await verify()
    assert.deepEqual(writes, [])
    await confirm.press('Enter')
    await page.locator('.fc-identity h2').getByText(two).waitFor()
    assert.deepEqual(writes, [
      {
        op: 'trust/switch',
        fields: { project: b.id, task: goal.id, ticket: 'offer-' + b.id, confirm: true },
      },
    ])
    await screen(390, 850)
  }
  await exercise(pc, true)
  await exercise(mobile, false)
  console.log(
    '✓ project labels across controls, same names, literal collisions, raw search, reordered board, expiring review, original ID only',
  )
}, 'control')
