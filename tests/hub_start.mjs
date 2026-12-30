// Only synthetic readers are allowed in this scenario. Record even a failed
// attempt to resume a trusted desktop when entering the setup guide.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const base = await call('control/status', { project: sky })
  const project = (mode = 'trusted') => ({
    project: sky,
    mode,
    rights: mode === 'available' ? [] : ['execute'],
    until: mode === 'available' ? 0 : Date.now() + 3600000,
    reason: '',
    ticket: '',
    tasks: [],
  })
  const other = { ...project('blocked'), project: sea, reason: 'not-for-phone' }
  const writes = []
  let reads = 0
  let state = 'none'
  function hub(local) {
    const grant = project(state === 'temporary' ? 'temporary' : 'trusted')
    if (state === 'expired') grant.until = Date.now() - 1
    if (state === 'turn')
      grant.tasks.push({ task: source.id, state: 'running', current: false, selectable: false })
    return {
      local,
      serverTime: Date.now(),
      activeProject: state === 'temporary' ? sky : '',
      activeTask: '',
      temporaryProject: state === 'temporary' ? sky : '',
      temporaryUntil: state === 'temporary' ? grant.until : 0,
      free: 10,
      inbox: [],
      readiness: { installed: true, listener: true, lockAccess: false, selectable: false, desktop: null },
      devices: local && state !== 'unpaired' ? base.devices : [],
      setup: local ? 'sample-setup' : '',
      projects: local
        ? state === 'empty'
          ? []
          : [project('available'), { ...project('available'), project: sea }]
        : state === 'none'
          ? []
          : [grant, other],
    }
  }
  const panel = (page) => page.locator('.hb-page')
  const guide = (page) => page.getByRole('region', { name: '任务台使用指引' })
  async function enter(page, local) {
    await page.route('**/api/control/**', (route) => {
      const op = route.request().url().split('/api/control/')[1]
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({ hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } })
      if (op === 'hub') {
        reads++
        assert.deepEqual(route.request().postDataJSON(), {})
        return state === 'offline' ? route.abort() : send(hub(local))
      }
      if (op === 'status') {
        const temp = state === 'temporary'
        const item = project()
        return send({
          ...base,
          ...item,
          local,
          enabled: temp,
          parked: false,
          channel: 'example',
          serverTime: Date.now(),
          devices: local ? base.devices : [],
          trust: local || temp ? null : { ...item, id: 'trusted' },
          auto:
            local || temp
              ? null
              : { enabled: true, paused: false, state: 'resume', ticket: 'do-not-resume', task: source.id },
        })
      }
      writes.push(op)
      return route.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await guide(page).waitFor()
  }
  async function check(page, width, height, label = '') {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    await inspect(page)
    assert.deepEqual(
      await panel(page).evaluate((el) =>
        [el, ...el.querySelectorAll('.hs-start,.hs-head,.hs-paths,.hs-paths > div,.hs-foot,button')]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 3)
          .map((n) => n.className),
      ),
      [],
    )
    if (label && process.env.ORBIT_START_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_START_SHOTS + '/' + label + '300.webp')
  }
  async function refresh(page, next) {
    state = next
    const reply = page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
    await button(page, '同步任务台').click()
    await reply
  }
  const privateCheck = async () => {
    assert(!/潮汐观测站|not-for-phone/.test(await panel(mobile).textContent()))
    assert.equal(await button(mobile, '批量信任项目').count(), 0)
  }
  await enter(mobile, false)
  await guide(mobile)
    .getByText(/这台手机尚未获得项目控制权限/)
    .waitFor()
  await privateCheck()
  assert.equal(await panel(mobile).locator('select').count(), 0)
  for (const title of ['只看进度', '发起新任务', '接管桌面对话'])
    await guide(mobile).getByText(title, { exact: true }).waitFor()
  await check(mobile, 320, 690)
  await check(mobile, 390, 844, 'startphone')
  await mobile.locator('.theme-btn').click()
  await check(mobile, 375, 812)
  const before = reads
  state = 'trusted'
  await button(guide(mobile), '重新核对').click()
  await guide(mobile).getByText('暂无进行中或已中断的轮次').waitFor()
  assert(reads > before)
  await privateCheck()
  assert.equal(await mobile.getByLabel('切换控制项目').locator('option').count(), 2)
  await mobile.locator('.hb-member').click()
  await button(mobile, '全项目任务台').click()
  await guide(mobile).waitFor()
  assert.deepEqual(writes, [])
  await refresh(mobile, 'turn')
  await mobile.locator('.hb-card').waitFor()
  await mobile.getByLabel('搜索全项目任务').fill('无匹配的标题')
  await mobile.getByText('暂无匹配任务').waitFor()
  assert.equal(await guide(mobile).count(), 0)
  await button(mobile, '重置筛选').click()
  await mobile.locator('.hb-card').waitFor()
  state = 'offline'
  await button(mobile, '同步任务台').click()
  await mobile.getByText(/暂时无法同步任务台/).waitFor()
  assert(!/星图工作室|潮汐观测站/.test(await panel(mobile).textContent()))
  state = 'expired'
  await button(mobile, '重新核对').click()
  await guide(mobile)
    .getByText(/这台手机尚未获得项目控制权限/)
    .waitFor()
  assert.equal(await panel(mobile).locator('select').count(), 0)
  await refresh(mobile, 'temporary')
  await button(guide(mobile), '进入控制页').click()
  await button(mobile, '新建任务').first().waitFor()
  assert.deepEqual(writes, [])

  state = 'empty'
  await enter(pc, true)
  await guide(pc).getByText('还没有可用项目').waitFor()
  await refresh(pc, 'unpaired')
  await guide(pc)
    .getByText(/批准自己的设备/)
    .waitFor()
  assert.equal(await button(pc, '查看信任设置').count(), 0)
  await refresh(pc, 'available')
  await guide(pc).getByText('尚未为手机设置信任项目').waitFor()
  await button(pc, '查看信任设置').waitFor()
  await check(pc, 1280, 900, 'startwide')
  await button(pc, '查看信任设置').click()
  const dialog = pc.getByRole('dialog', { name: '批量信任项目' })
  await dialog.waitFor()
  assert.equal(await dialog.locator('input:checked').count(), 0)
  await pc.keyboard.press('Escape')
  assert.deepEqual(writes, [])
  console.log('✓ first-use hub, view-only phone, scoped controls, setup, filters and offline recovery')
}, 'control')
