// Synthetic isolated hub. All control calls are intercepted. Time comes from the
// mocked computer so the boundary checks do not rely on sleeps or phone clocks.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const [sky, sea, museum] = projects.map((p) => p.id)
  const base = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const status = await call('control/status', { project: sky })
  const sample = Date.now() - 5 * 60000
  const turn = (project, number, title, step, minutes, completed) => ({
    ...base,
    project,
    number,
    title,
    step,
    id: 'turn-' + number,
    thread: 'thread-' + number,
    started: sample - 120 * 60000,
    updated: sample - minutes * 60000,
    cover: null,
    brief: completed === undefined ? undefined : { completed, total: 5, focus: step, stage: '执行中' },
  })
  const pending = turn(sky, 4, '输出四季观星手册', '正在等待确认导出尺寸。', 70)
  const slow = turn(museum, 6, '补齐藏品的年代标签', '对照目录，检查藏品说明与图例。', 62, 2)
  const star = turn(sky, 12, '绘制夏季星图', '复核星等标记与方位线。', 44, 3)
  const tide = turn(sea, 8, '更新海岸潮位表', '核对低潮时间与测站名称。', 30, 1)
  const moon = turn(sky, 7, '绘制月相对照页', '整理新月和满月的拍摄时间。', 20, 0)
  const notes = turn(museum, 9, '翻译展柜解说词', '校对外语译名和印刷格式。', 15)
  const chart = turn(sea, 10, '汇总潮差数据', '标注三座测站的月平均值。', 10, 4)
  const fresh = turn(sky, 11, '制作观星地点索引', '检查地名与海拔。', 10, 1)
  fresh.updated++
  const paused = { ...turn(sea, 1, '整理潮高记录', '保留潮汐曲线草图。', 82, 1), state: 'interrupted' }
  const normal = [pending, slow, star, tide, moon, notes, chart, fresh, paused]
  const unusual = [
    { ...turn(sea, 20, '未来记录', '', -1), updated: sample + 60000 },
    { ...turn(sea, 21, '缺少时间', '', 45), updated: 0 },
    { ...turn(sea, 22, '时间倒置', '', 45), started: sample },
    { ...turn(sea, 23, '等待同步', '', 45, 5), state: 'done' },
    turn(sea, 24, '步骤超出计划', '', 1, 6),
    turn(sea, 25, '无效小数步骤', '', 1, 1.5),
    { ...turn(sea, 26, '已归档', '', 45, 1), archived: true },
  ]
  const writes = []
  const exercise = async (page, local) => {
    let now = sample,
      offline = false,
      expired = false,
      extra = []
    const tasks = () => normal.concat(extra)
    const rows = page.locator('.hl-row,.hb-card')
    const row = (t) => rows.filter({ hasText: t.title })
    const order = page.getByLabel('列表排序')
    const search = page.getByLabel('搜索全项目任务')
    const project = page.getByLabel('筛选任务项目')
    const focus = button(page, '专注筛选')
    const plans = button(page, '有步骤')
    const stale = (n) => button(page, '未更新至少 ' + n + ' 分钟')
    const clear = button(page, '清除专注筛选')
    const total = page.locator('.ha-summary b')
    const expect = async (turns) => {
      assert.deepEqual(
        await rows.locator('.pv-trigger strong,.pv-trigger > span').allTextContents(),
        turns.map((t) => t.title),
      )
    }
    const enter = async () => {
      await page.reload()
      if (local) {
        await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
        await button(page, '全项目任务台').click()
      } else await page.locator('.mobile-nav .command-nav').click()
      await focus.waitFor()
    }
    const sync = async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await focus.waitFor()
    }
    await page.route('**/api/board*', (route) =>
      route.fulfill({ json: { ...board, projects, tasks: tasks() } }),
    )
    await page.route('**/api/control/**', (route) => {
      const op = route.request().url().split('/api/control/')[1]
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({ hub: true, projects: [], inbox: { approve: 1, answer: 0, join: 0 } })
      if (op === 'status') return send({ ...status, local, project: route.request().postDataJSON().project })
      if (op !== 'hub') {
        writes.push(op)
        return route.abort()
      }
      assert.deepEqual(route.request().postDataJSON(), {})
      if (offline) return route.abort()
      return send({
        local,
        serverTime: now,
        activeProject: sky,
        activeTask: pending.id,
        setup: '',
        free: 0,
        devices: [],
        inbox: [
          {
            id: 'sample-approval',
            project: sky,
            task: pending.id,
            source: 'desktop',
            kind: 'approval',
            action: 'approve',
            created: sample,
          },
        ],
        projects: projects.map(({ id }) => ({
          project: id,
          mode: id === sky ? 'active' : 'trusted',
          rights: ['execute', 'approve', 'interrupt'],
          until: expired && id === museum ? sample - 1 : sample + 3600000,
          ticket: local ? '' : 'sample-ticket',
          reason: '',
          tasks: tasks()
            .filter((t) => t.project === id)
            .map((t) => ({
              task: t.id,
              state: t.state === 'done' ? 'running' : t.state,
              current: t === pending,
              approval: t === pending,
              selectable: !local && t !== pending,
            })),
        })),
      })
    })
    const check = async (width, height, shot = '') => {
      await page.setViewportSize({ width, height })
      await page.mouse.move(0, 0)
      await page.evaluate((wide) => {
        document.activeElement?.blur()
        const top = document.querySelector('.hl-tools').getBoundingClientRect().y + scrollY
        window.scrollTo(0, wide ? 0 : top - 68)
      }, local)
      await inspect(page)
      const overflow = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.ha-tools,.ha-tools *,.hl-tools,.hl-rows,.hl-row,.hb-card,.hb-foot,.hl-order',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.scrollWidth, n.clientWidth]),
      )
      assert.deepEqual(overflow, [], width + ' px ' + JSON.stringify(overflow))
      if (shot && process.env.ORBIT_ATTENTION_SHOTS)
        await sharp(await page.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_ATTENTION_SHOTS + '/attention' + shot + '890.webp')
    }
    await enter()
    assert.equal(await rows.count(), 9)
    assert.equal(await total.isVisible(), false)
    await focus.press('Enter')
    await stale(10).click()
    await expect([chart, notes, moon, tide, star, slow])
    assert.equal(await total.innerText(), '6 / 9 项')
    assert.equal(await button(page, '待审批').locator('small').innerText(), '1')
    assert.equal(await page.locator('.hb-current').isVisible(), true)
    await plans.click()
    await expect([chart, moon, tide, star, slow])
    await button(page, '列表视图').click()
    await order.selectOption({ label: '最久未更新' })
    await expect([slow, star, tide, moon, chart])
    assert.equal(await row(moon).locator('progress').getAttribute('value'), '0')
    assert.match(await row(tide).innerText(), /30 分钟前/)
    if (local) {
      for (const width of [960, 1024, 1160, 1280]) await check(width, 900)
      await check(1440, 1000, 'wide')
    } else {
      for (const width of [320, 360, 412, 520, 668, 768, 844]) await check(width, width === 844 ? 390 : 830)
      await check(390, 950, 'phone')
      await page.locator('.theme-btn').click()
      await button(page, '卡片视图').click()
      await stale(30).click()
      await check(320, 670)
      await check(410, 898, 'night')
      await button(page, '列表视图').click()
    }
    if (local) await stale(30).click()
    await expect([slow, star, tide])
    await search.press('ArrowDown')
    await row(slow).locator('.hb-entry:focus').waitFor()
    await row(slow).locator('.pv-trigger').press('End')
    await row(tide).locator('.pv-trigger:focus').waitFor()
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    const preview = page.getByRole('dialog', { name: '任务速览' })
    await preview.getByText(slow.title, { exact: true }).waitFor()
    await page.keyboard.press('ArrowRight')
    await preview.getByText(star.title, { exact: true }).waitFor()
    await button(preview, '定位当前行').click()
    await row(star).locator('.pv-trigger:focus').waitFor()
    await stale(60).press('Enter')
    await expect([slow])
    await page.keyboard.press('Escape')
    await page.locator('.ha-toggle:focus').waitFor()
    assert.equal(await focus.getAttribute('aria-expanded'), 'false')
    assert.match(await page.locator('.ha-summary').innerText(), /有步骤 · 未更新 ≥ 60 分钟/)
    await project.selectOption(sky)
    await search.fill('绘制')
    assert.equal(await total.innerText(), '0 / 2 项')
    await clear.click()
    assert.equal(await search.inputValue(), '绘制')
    assert.equal(await project.inputValue(), sky)
    await expect([star, moon])
    await search.fill('')
    await project.selectOption('')
    await focus.click()
    await stale(10).click()
    await plans.click()
    await row(star).locator('.hp-pin').click()
    await button(page, '仅看固定').click()
    await expect([star])
    await button(page, '仅看固定').click()
    await button(page, '已中断').click()
    assert.equal(await stale(10).count(), 0)
    await expect([paused])
    await button(page, '全部').click()
    await stale(10).click()
    await button(page, '待审批').click()
    await expect([pending])
    assert.ok(await focus.isDisabled())
    await button(page, '全部').click()
    assert.equal(await total.isVisible(), false)
    await focus.click()
    await stale(10).click()
    now++
    await sync()
    await row(fresh).waitFor()
    await expect([slow, star, tide, moon, notes, chart, fresh])
    if (!local) {
      await project.selectOption(museum)
      await row(slow).locator('.pv-trigger').click()
      expired = true
      await sync()
      await preview.locator('[role=alert]').waitFor()
      assert.doesNotMatch(await preview.innerText(), /补齐藏品/)
      await page.keyboard.press('Escape')
      await project
        .locator('option:checked')
        .filter({ hasText: '项目已不在范围内' })
        .waitFor({ state: 'attached' })
      assert.equal(await project.inputValue(), 'removed')
      assert.equal(await total.innerText(), '0 / 0 项')
      await button(page, '重置筛选').click()
      assert.equal(await total.innerText(), '7 / 7 项')
      assert.equal(await clear.count(), 0)
      assert.equal(await row(slow).count(), 0)
      expired = false
      await sync()
      await row(slow).waitFor()
      await stale(30).click()
      offline = true
      await button(page, '同步任务台').click()
      await page.locator('.hs-start').waitFor()
      assert.equal(await rows.count(), 0)
      assert.equal(await total.count(), 0)
      offline = false
      await sync()
      await expect([slow, star, tide])
    }
    extra = unusual
    await enter()
    assert.equal(await order.inputValue(), 'oldest')
    assert.equal(await focus.getAttribute('aria-expanded'), 'false')
    assert.equal(await total.isVisible(), false)
    assert.equal(await row(unusual.at(-1)).count(), 0)
    for (const item of unusual.slice(0, 3)) {
      assert.match(await row(item).innerText(), /待同步/)
      assert.ok(
        (await rows.allTextContents()).findIndex((s) => s.includes(item.title)) >= (await rows.count()) - 3,
      )
    }
    for (const item of unusual.slice(4, 6)) assert.equal(await row(item).locator('progress').count(), 0)
    await focus.click()
    await plans.click()
    await expect([paused, slow, star, tide, moon, chart, fresh])
    await plans.click()
    await stale(30).click()
    await expect([slow, star, tide])
    now = undefined
    await sync()
    await page.getByText(/等待电脑同步时间/).waitFor()
    assert.equal(await rows.count(), 0)
    assert.ok(await stale(10).isDisabled())
    await clear.click()
    assert.equal(await rows.count(), 15)
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(localStorage)
          .filter((k) => k.startsWith('orbit.hub'))
          .sort(),
      ),
      ['orbit.hubOrder', 'orbit.hubView'],
    )
    // The hub does not paginate. Every matching row should be reachable by
    // keyboard and late rows should keep their exact position in the deck.
    now = sample
    extra = Array.from({ length: 120 }, (_, i) =>
      turn(projects[i % 3].id, 100 + i, '样本 ' + i, '检查标注', 31 + (i % 14), i % 5),
    )
    await enter()
    await focus.click()
    await stale(30).click()
    await plans.click()
    assert.equal(await total.innerText(), '123 / 129 项')
    await check(local ? 1250 : 320, 880)
    await row(slow).locator('.pv-trigger').press('End')
    await row(tide).locator('.pv-trigger:focus').waitFor()
    await page.keyboard.press('Enter')
    await preview.getByText('123 / 123', { exact: true }).waitFor()
    assert.ok(await button(preview, '下一项任务').isDisabled())
    await button(preview, '上一项任务').click()
    await preview.getByText('122 / 123', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.unrouteAll({ behavior: 'wait' })
  }
  await exercise(pc, true)
  await exercise(mobile, false)
  assert.deepEqual(writes, [])
  console.log(
    '✓ task focus, timestamps, stale scope, pinned rows, status tabs, sorted preview and keyboard, 320–1440 px',
  )
}, 'control')
