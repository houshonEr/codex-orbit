// Synthetic projects only. The single dummy write is dropped in Playwright.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const turn = {
    ...board.tasks.find((t) => t.project === project && t.state === 'running'),
    title: '优化手机上的星图阅读体验',
    number: 7,
  }
  const older = { ...turn, id: 'previous-demo', number: 6, state: 'done' }
  const image = { ...turn, id: 'image-demo', thread: 'demo-thread', title: '核对夜间图例的配色', number: 17 }
  const outside = { ...board.tasks.find((t) => t.project !== project), title: '其他项目的标题' }
  const large = {
    ...image,
    id: 'long-demo',
    thread: 'another-thread',
    title: '课堂展示版星图 · 检查投影时的图例和星座名称，' + '从教室后排验收远距离阅读效果。'.repeat(10),
  }
  const base = await call('control/status', { project })
  const now = Date.now()
  const rights = ['execute', 'interrupt', 'approve']
  const row = (id, op, state, task, age) => ({
    id: id.padStart(32, '0'),
    op,
    state,
    task: task?.id ?? '',
    created: now - age * 60000,
    updated: now - age * 60000 + 2800,
  })
  const history = [
    row('7613c9ba', 'desktop/steer', 'confirmed', older, 1),
    row('82b46c71', 'desktop/decide', 'received', image, 2),
    row('15a1c005', 'desktop/locate', 'pending', image, 3),
    row('3eef1027', 'respond', 'uncertain', older, 4),
    row('47e3f7c1', 'desktop/steer', 'confirmed', turn, 5),
    row('c404476f', 'desktop/recover', 'failed', outside, 6),
    row('34ac7f32', 'send', 'received', null, 7),
    row('cf142823', 'desktop/suspend', 'confirmed', large, 8),
  ]
  async function exercise(page, local) {
    let records = history,
      track = '',
      offline = false,
      revision = 1,
      channel = 'demo-session',
      until = now + 3600000
    const writes = []
    const desk = page.locator('.rc-page')
    const rows = desk.locator('.rc-row')
    const original = desk.locator('.rc-row[data-original]')
    const target = original.locator('.rc-view')
    const locate = button(desk, '定位本次操作')
    const input = desk.getByRole('searchbox', { name: '搜索操作回执' })
    const marker = (state) => desk.locator('.rc-recheck[data-state="' + state + '"]')
    const refresh = async () => {
      revision++
      await button(desk, '重新核对').click()
    }
    const event = (type) => page.evaluate((name) => window.dispatchEvent(new Event(name)), type)
    const layout = async (width, height, name) => {
      await page.setViewportSize({ width, height })
      await inspect(page)
      const over = await desk.evaluate((n) =>
        [
          n,
          ...n.querySelectorAll(
            '.rc-search,.rc-filters,.rc-tabs,.rc-list,.rc-grid,.rc-view,.rc-name,.rc-collision,.ct-between,.rc-hero,.rc-recheck,.rc-caption,.rc-locate',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      )
      assert.deepEqual(over, [], width + 'px ' + JSON.stringify(over))
      if (process.env.ORBIT_LEDGER_SHOTS && name) {
        await page.mouse.move(0, 0)
        await sharp(await page.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_LEDGER_SHOTS + '/ledger' + name + '900.webp')
      }
    }
    await page.route('**/api/board*', (route) =>
      route.fulfill({ json: { ...board, tasks: [turn, older, image, outside, large] } }),
    )
    await page.route('**/api/control/**', (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: [{ project, enabled: true, running: 1, waiting: 0, queued: 0, rev: String(revision) }],
        })
      if (op === 'hub')
        return send({
          local,
          activeProject: project,
          activeTask: turn.id,
          serverTime: Date.now(),
          devices: [],
          setup: '',
          free: 0,
          projects: [
            {
              project,
              mode: 'temporary',
              until,
              rights,
              reason: '',
              ticket: '',
              tasks: [{ task: turn.id, current: true, state: 'running', selectable: false, approval: false }],
            },
          ],
        })
      if (op === 'status') {
        assert.equal(fields.track, undefined)
        return offline
          ? route.abort()
          : send({
              ...base,
              project: fields.project,
              local,
              enabled: true,
              devices: [],
              until,
              rights,
              serverTime: Date.now(),
              rev: String(revision),
              channel,
              receipts: fields.project === project ? records : [],
              jobs: [],
              desktop: {
                state: 'ready',
                task: turn.id,
                token: 'fixture-token',
                mobile: true,
                supported: true,
                selectable: true,
                condition: 'locked',
                lockReady: true,
                lockAccess: true,
                capabilities: ['steer', 'suspend'],
              },
            })
      }
      writes.push(op)
      if (op === 'desktop/steer') {
        track = fields.track
        offline = true
      }
      return route.abort()
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    const select = page.getByLabel('切换控制项目')
    if ((await select.inputValue()) !== project) await select.selectOption(project)
    await button(page, '操作回执').click()
    await rows.first().waitFor()
    assert.equal(await rows.count(), history.length)
    assert.doesNotMatch(await desk.innerText(), /其他项目的标题/)
    assert.equal(await locate.count(), 0)
    // Check corrupt rows before simulating a delivery so this case is
    // independent of the separate controller-side matching logic.
    records = [
      ...history,
      null,
      { ...history[0], id: 'bad-id' },
      { ...history[1], created: undefined },
      { ...history[2], updated: 0 },
      { ...history[3], updated: 'not a date' },
      { ...history[4], created: Number.MAX_SAFE_INTEGER },
    ]
    await refresh()
    await desk.getByText(/已隐藏编号重复/).waitFor()
    assert.equal(await rows.count(), history.length - 4)
    records = [
      { ...history[0], created: undefined },
      { ...history[1], updated: 0 },
      { ...history[2], updated: 'not a date' },
      { ...history[3], created: Number.MAX_SAFE_INTEGER },
      { ...history[4], task: null },
      { ...history[5], op: 'unavailable' },
      history[6],
    ]
    await refresh()
    await rows.nth(1).waitFor({ state: 'detached' })
    assert.equal(await rows.count(), 1)
    records = history
    await refresh()
    await desk.getByText(/已隐藏编号重复/).waitFor({ state: 'detached' })
    await input.fill('星图 追加 第 7 轮')
    assert.equal(await rows.count(), 1)
    assert.match(await rows.innerText(), /#47E3F7C1/)
    await button(desk, '未核实').click()
    await desk.getByText('没有匹配的回执').waitFor()
    await button(desk, '清除筛选').press('Enter')
    assert.ok(await input.evaluate((el) => el === document.activeElement))
    assert.equal(await input.inputValue(), '')
    assert.equal(await rows.count(), history.length)
    await input.fill('７轮')
    assert.equal(await rows.count(), 1)
    await input.fill('夜间')
    assert.equal(await rows.count(), 2)
    await input.fill('#7613c9ba')
    assert.equal(await rows.count(), 1)
    await input.fill('验收')
    await rows.locator('.rc-view').click()
    await layout(320, 735)
    await button(desk, '清除筛选').click()
    await button(desk, '返回').click()
    assert.deepEqual(writes, [])

    await button(page, '追加指令').click()
    await page.getByLabel('桌面指令').fill('仅用于隔离测试的文本。')
    await button(page, '预览指令').click()
    await button(page, '确认追加').click()
    await page.locator('.rc-lost').waitFor()
    assert.match(track, /^[0-9a-f]{32}$/)
    const code = track.slice(-8)
    const sibling = row(
      (track[0] === 'a' ? 'b' : 'a') + track.slice(1),
      'desktop/steer',
      'confirmed',
      older,
      9,
    )
    const wanted = row(track, 'desktop/steer', 'pending', turn, 10)
    await button(page, '操作回执').click()
    await marker('offline').waitFor()
    assert.equal(await rows.count(), 0)
    records = [...history, sibling, row(track, 'desktop/locate', 'confirmed', turn, 10)]
    offline = false
    await event('online')
    await marker('unknown').waitFor()
    await desk.getByText(/不能据此确认送达/).waitFor()
    assert.equal(await locate.count(), 0)
    assert.equal(await original.count(), 0)
    await input.fill('#' + code)
    assert.equal(await rows.count(), 2)
    records = [
      ...history,
      sibling,
      wanted,
      row('9f682844', 'desktop/decide', 'received', image, 11),
      row('a19940c1', 'desktop/steer', 'confirmed', image, 12),
      row('73d65e4a', 'desktop/recover', 'confirmed', image, 13),
    ]
    await refresh()
    await marker('pending').waitFor()
    assert.equal(await rows.count(), 2)
    assert.equal(await rows.locator('.rc-collision').count(), 2)
    assert.equal(await original.count(), 1)
    await button(desk, '已核实').click()
    assert.equal(await rows.count(), 1)
    assert.equal(await target.count(), 0)
    await locate.press('Enter')
    await page.waitForFunction(() =>
      document.activeElement?.matches('.rc-row[data-original] .rc-view[aria-expanded=true]'),
    )
    assert.equal(await input.inputValue(), '')
    assert.equal(await rows.count(), records.length)
    assert.match(await original.innerText(), /第 7 轮/)
    assert.doesNotMatch(await desk.innerText(), new RegExp(track + '|隔离测试的文本', 'i'))
    assert.ok(await target.evaluate((el) => el.getBoundingClientRect().top < innerHeight))
    await layout(320, 735)
    await layout(722, 320)
    await input.fill(local ? '星图 追加' : '星图 第7轮')
    if (!local) await button(desk, '核对中').click()
    await layout(local ? 1440 : 390, local ? 940 : 910)
    await page.evaluate(() => {
      document.activeElement.blur()
      window.scrollTo(0, 0)
    })
    await layout(local ? 1440 : 390, local ? 1110 : 976, local ? 'wide' : 'phone')
    if (!local) {
      await page.locator('.theme-btn').click()
      await page.setViewportSize({ width: 390, height: 812 })
      await locate.click()
      await layout(390, 812, 'focus')
    }
    await locate.press('Enter')
    await input.focus()
    records = [{ ...wanted, state: 'confirmed' }, sibling, ...history]
    revision++
    await event('online')
    await marker('confirmed').waitFor()
    assert.equal(await target.getAttribute('aria-expanded'), 'true')
    assert.ok(await input.evaluate((el) => el === document.activeElement))
    records = [wanted, sibling, { ...wanted, state: 'confirmed' }]
    await refresh()
    await desk.getByText(/已隐藏编号重复/).waitFor()
    assert.equal(await locate.count(), 0)
    assert.equal(await rows.count(), 1)
    assert.equal(await target.count(), 0)
    records = [sibling]
    await refresh()
    await marker('unknown').waitFor()
    assert.equal(await locate.count(), 0)
    records = [wanted, ...history]
    await refresh()
    await marker('pending').waitFor()
    assert.equal(await target.getAttribute('aria-expanded'), 'false')
    if (local) {
      await input.fill('星图')
      await event('offline')
      await desk.locator('.rc-grid').waitFor({ state: 'detached' })
      assert.equal(await locate.count(), 0)
      await event('online')
      await target.waitFor()
      assert.equal(await input.inputValue(), '')
    }
    offline = true
    await refresh()
    await marker('offline').waitFor()
    assert.equal(await locate.count(), 0)
    assert.equal(await rows.count(), 0)
    offline = false
    await event('online')
    await locate.waitFor()
    if (local) channel = 'new-session'
    else until = Date.now() - 1
    await refresh()
    await desk.getByText(/原授权已结束/).waitFor()
    assert.equal(await desk.locator('.rc-grid,.rc-recheck,.rc-locate').count(), 0)
    // A system offline event unmounts the entire mobile app until it can
    // authenticate again. The previous receipt view must not be reopened.
    if (!local) {
      await event('offline')
      await page.getByText('暂时连不上电脑', { exact: true }).waitFor()
      await event('online')
      await page.locator('.mobile-nav').waitFor()
      assert.equal(await desk.count(), 0)
    }
    assert.deepEqual(writes, ['desktop/steer'])
    await page.unrouteAll({ behavior: 'wait' })
  }
  await exercise(pc, true)
  await exercise(mobile, false)
  console.log(
    '✓ Exact receipt, same suffix and ambiguous id, filters, keyboard, stale, reconnect, no replay and 320 px',
  )
}, 'control')
