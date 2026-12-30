// Project-scoped demo data only. Never let a picker action reach an executor.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [project, other] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const base = await call('control/status', { project })
  const sample = board.tasks.find((t) => t.project === project && t.state === 'done')
  const now = Date.now()
  const turn = (i, number, title, summary, state = 'done') => ({
    ...sample,
    thread: 'conversation-' + i,
    id: 'sample-' + i + '-' + number,
    project,
    number,
    state,
    title,
    summary,
    step: null,
    brief: undefined,
    started: now - i * 3600000 - 180000,
    updated: now - i * 3600000,
  })
  const title = '调整环月观测海报'
  const a = { ...turn(1, 6, title, '采用青绿色夜景，月面右侧补上轨道刻度。'), step: '已核实轨道间距。' }
  const b = turn(2, 6, title, '保留琥珀色山脊，加强黄昏时分的层次。')
  const paused = turn(3, 4, '调整手机星图的观测参数', '已调整纬度标注，等待校对小屏布局。', 'interrupted')
  const busy = turn(4, 8, '核对观测站的地平坐标', '正在校准北方方位标。', 'running')
  const archive = { ...turn(5, 9, '校对第一版天区目录', '旧版目录备查。'), archived: true }
  const held = turn(6, 7, '更新晨星亮度图例', '沿用新版亮度标尺。')
  const newer = { ...turn(1, 7, '细化月面轨迹', '最新一轮已调整轨迹粗细。'), updated: now }
  const more = Array.from({ length: 28 }, (_, i) =>
    turn(i + 7, 20 + i, '制作第 ' + (i + 1) + ' 版星表', '替换北天星表中的三组图例。'),
  )
  const rows = [
    a,
    b,
    paused,
    busy,
    archive,
    held,
    ...more,
    { ...turn(1, 1, '不应出现的历史轮次', '历史内容'), updated: now + 1 },
    turn(5, 8, '归档前的旧版目录', '旧版内容'),
    { ...turn(51, 6, '其他项目专用标题', '不属于当前项目'), project: other },
    { ...turn(52, 6, '无对话来源', '没有线程'), thread: '' },
  ]
  const dialog = (page, name = '新建远程任务') => page.getByRole('dialog', { name, exact: true })
  const shots = process.env.ORBIT_THREAD_SHOTS
  const previews = [],
    writes = []
  let moved = false,
    execute = true,
    occupied = false
  const status = (local) => ({
    ...base,
    local,
    project,
    enabled: true,
    resumed: false,
    rights: execute ? ['execute'] : ['approve'],
    until: now + 3600000,
    serverTime: Date.now(),
    channel: 'example-only',
    rev: String(occupied) + execute,
    desktop: null,
    auto: null,
    trust: null,
    pick: null,
    devices: [],
    jobs: !occupied
      ? []
      : [
          {
            id: 'synthetic',
            thread: held.thread,
            task: held.id,
            mode: 'resume',
            title: held.title,
            prompt: '检查星表',
            write: false,
            created: now,
            updated: now,
            state: 'running',
            mobile: false,
            text: '核对中',
            question: null,
          },
        ],
  })
  const refresh = (page) => page.evaluate(() => window.dispatchEvent(new Event('online')))
  const shot = async (page, width, height, label) => {
    await page.setViewportSize({ width, height })
    await inspect(page)
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'dialog[open],.popup-body,.tf-picker,.tf-header,.tf-panel,.tf-filters,.tf-item,.tf-list,.tf-selected,.ct-sheet footer',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.className),
      ),
      [],
    )
    if (shots && label)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(shots + '/thread' + label + '450.webp')
  }
  async function enter(page, local) {
    await page.route('**/api/board*', (r) =>
      r.fulfill({ json: { ...board, tasks: moved ? [newer, ...rows] : rows } }),
    )
    await page.route('**/api/control/**', (r) => {
      const req = r.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => r.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: [
            { project, enabled: true, canExecute: execute, waiting: 0, queued: 0, running: 0, rev: 'demo' },
          ],
        })
      if (op === 'hub')
        return send({
          local,
          serverTime: Date.now(),
          activeProject: project,
          activeTask: '',
          temporaryProject: project,
          temporaryUntil: now + 3600000,
          setup: '',
          free: 0,
          devices: [],
          projects: [
            {
              project,
              mode: 'temporary',
              rights: ['execute'],
              until: now + 3600000,
              ticket: '',
              tasks: [],
              reason: '',
            },
          ],
        })
      if (op === 'status') return send({ ...status(local), project: fields.project })
      if (op === 'preview') {
        previews.push(fields)
        return send({
          id: 'sample-preview',
          ticket: 'test-ticket',
          prompt: fields.prompt,
          caption: '海报参考图',
          until: Date.now() + 120000,
        })
      }
      writes.push(op)
      return r.abort()
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else {
      await page.locator('.mobile-nav .command-nav').click()
      await page.locator('.hb-member').first().click()
    }
    const projectChoice = page.getByLabel('切换控制项目')
    if ((await projectChoice.inputValue()) !== project) await projectChoice.selectOption(project)
    await button(page, '新建任务').first().click()
    const form = dialog(page)
    await form.getByLabel('任务要求').fill('保持画面布局，只核对图例。')
    await button(form, '引用成果').click()
    await form.getByLabel('引用快照').selectOption({ index: 1 })
    await form.locator('.ct-attach img').waitFor()
    await button(form, local ? '继续对话' : '创建分支').click()
    await button(form, '查找对话').click()
    await form.locator('.tf-item').first().waitFor()
    return form
  }
  const top = (form) =>
    form.locator('.popup-body').evaluate((el) => {
      el.scrollTop = 0
    })
  const checkDraft = async (form, src) => {
    assert.equal(await form.getByLabel('任务要求').inputValue(), '保持画面布局，只核对图例。')
    assert.equal(await form.locator('.ct-attach img').getAttribute('src'), src)
  }
  const desk = await enter(pc, true)
  const previousImage = await desk.locator('.ct-attach img').getAttribute('src')
  const native = desk.getByLabel('原始对话', { exact: true })
  const query = desk.getByLabel('搜索原始对话')
  const result = desk.locator('.tf-item')
  assert.equal(await native.locator('option').count(), 35)
  assert.equal(await result.count(), 12)
  assert(!/其他项目专用标题|归档前的旧版目录|不应出现的历史轮次|无对话来源/.test(await desk.textContent()))
  await top(desk)
  await shot(pc, 1320, 994, 'wide')
  await desk.locator('.tf-more').click()
  assert.equal(await result.count(), 24)
  await query.fill('轨道间距')
  assert.equal(await result.count(), 1)
  assert.match(await result.first().innerText(), /已核实轨道间距/)
  await query.fill('6')
  assert.equal(await result.count(), 2)
  await query.fill('第 ６ 轮')
  assert.equal(await result.count(), 2)
  assert.match(await result.nth(1).innerText(), /同名 2\/2/)
  await query.press('ArrowDown')
  await pc.keyboard.press('ArrowDown')
  assert(await result.nth(1).evaluate((el) => document.activeElement === el))
  await pc.keyboard.press('ArrowUp')
  await pc.keyboard.press('Enter')
  await desk.locator('.tf-panel').waitFor({ state: 'hidden' })
  assert.equal(await native.inputValue(), a.thread)
  await checkDraft(desk, previousImage)
  await button(desk, '查找对话').click()
  await query.press('Escape')
  assert.equal(await query.inputValue(), '')
  await query.fill('琥珀色')
  assert.equal(await result.count(), 1)
  await query.press('Escape')
  await query.press('Escape')
  await desk.locator('.tf-panel').waitFor({ state: 'hidden' })
  assert.equal(await native.inputValue(), a.thread)
  await native.selectOption(b.thread)
  await desk
    .locator('.tf-selected')
    .getByText(/琥珀色/)
    .waitFor()
  await checkDraft(desk, previousImage)
  assert.equal(previews.length, 0)
  await native.selectOption(a.thread)
  await button(desk, '预览执行').click()
  const preview = dialog(pc, '确认远程任务')
  await button(preview, '确认执行').waitFor()
  assert.equal(previews.length, 1)
  assert.equal(previews[0].task, a.id)
  assert.equal(previews[0].mode, 'resume')
  assert.equal(previews[0].expectedThread, a.thread)
  assert(previews[0].image)
  assert.equal(await preview.locator('.tf-selected').count(), 1)
  moved = true
  await refresh(pc)
  await preview.getByText(/最新轮次已变化/).waitFor()
  assert(await button(preview, '确认执行').isDisabled())
  await button(preview, '返回修改').click()
  await desk.getByText(/最新轮次已变化/).waitFor()
  assert.equal(await native.inputValue(), '')
  assert(await button(desk, '预览执行').isDisabled())
  await checkDraft(desk, previousImage)
  await top(desk)
  await shot(pc, 1160, 972, 'changed')
  await native.selectOption(a.thread)
  await desk.locator('.tf-selected').getByText(newer.title).waitFor()
  await desk.locator('.popup-inside header button').first().click()
  moved = false
  const form = await enter(mobile, false)
  const source = await form.locator('.ct-attach img').getAttribute('src')
  const search = form.getByLabel('搜索原始对话')
  const list = form.locator('.tf-item')
  await search.fill('环月')
  assert.equal(await list.count(), 2)
  for (const width of [320, 360, 428, 768]) await shot(mobile, width, 820)
  await top(form)
  await shot(mobile, 390, 895, 'phone')
  await search.fill('无匹配的摘要')
  await form.locator('.tf-empty').waitFor()
  await button(form, '清空对话搜索').click()
  await form.locator('.tf-filters button').filter({ hasText: '不可选' }).click()
  assert.equal(await list.count(), 2)
  assert.equal(await form.locator('.tf-item:disabled').count(), 2)
  assert(await form.locator('option[value="' + archive.thread + '"]').isDisabled())
  assert(await form.locator('option[value="' + busy.thread + '"]').isDisabled())
  occupied = true
  await refresh(mobile)
  await list.filter({ hasText: '控制任务占用' }).waitFor()
  assert.equal(await form.locator('.tf-item:disabled').count(), 3)
  await top(form)
  await shot(mobile, 390, 943, 'blocked')
  occupied = false
  await refresh(mobile)
  await button(form, '预览执行').waitFor()
  await form.locator('.tf-filters button').filter({ hasText: '已中断' }).click()
  assert.equal(await list.count(), 1)
  await list.first().click()
  await checkDraft(form, source)
  assert.equal(await form.getByLabel('原始对话', { exact: true }).inputValue(), paused.thread)
  assert.equal(previews.length, 1)
  await button(form, '预览执行').click()
  const review = dialog(mobile, '确认远程任务')
  await review.locator('.tf-selected').waitFor()
  assert.equal(previews.length, 2)
  assert.equal(previews[1].task, paused.id)
  assert.equal(previews[1].mode, 'fork')
  assert.equal(previews[1].expectedThread, paused.thread)
  assert(previews[1].image)
  await shot(mobile, 390, 903, 'review')
  await button(review, '返回修改').click()
  await checkDraft(form, source)
  await mobile.keyboard.press('Escape')
  await mobile.locator('.theme-btn').click()
  await button(mobile, '新建任务').first().click()
  await button(form, '继续对话').click()
  await button(form, '查找对话').click()
  await search.fill('环月')
  await top(form)
  await shot(mobile, 390, 919, 'night')
  execute = false
  await refresh(mobile)
  await form.waitFor({ state: 'detached' })
  assert.equal(await button(mobile, '新建任务').count(), 0)
  assert.deepEqual(writes, [])
  assert.equal(previews.length, 2)
  console.log(
    '✓ thread finder, latest only, search and keyboard, blocked and stale sources, retained drafts, images and permissions',
  )
}, 'control')
