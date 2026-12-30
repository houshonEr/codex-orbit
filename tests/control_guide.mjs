// Static help on the process-local demo. No real devices, projects or commands.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [one, two] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const turn = board.tasks.find((t) => t.project === one && t.state === 'running')
  const base = await call('control/status', { project: one })
  const writes = []
  let offline = false
  const guide = (p) => p.getByRole('dialog', { name: '控制指南' })
  const open = (p) => button(p, '控制指南')
  const search = (p) => guide(p).getByRole('textbox', { name: '搜索控制指南' })
  const card = (p, id) => guide(p).locator('.cg-link[data-id="' + id + '"]')
  const focus = (elem) => elem.evaluate((el) => document.activeElement === el)
  async function setup(page, local) {
    await page.route('**/api/control/**', (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({ hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } })
      if (op === 'status')
        return send({ ...base, project: req.postDataJSON().project, local, enabled: false, devices: [] })
      if (op === 'hub') {
        assert.deepEqual(req.postDataJSON(), {})
        if (offline && !local) return route.abort()
        return send({
          local,
          serverTime: Date.now(),
          activeProject: '',
          activeTask: '',
          inbox: [],
          free: 5,
          readiness: { installed: true, listener: true, lockAccess: false, selectable: false, desktop: null },
          setup: local ? 'dummy-control-setup' : '',
          devices: [],
          projects: [one, two].map((project) => ({
            project,
            mode: 'trusted',
            rights: ['execute'],
            until: Date.now() + 3600000,
            reason: '',
            ticket: local ? '' : 'dummy-control-ticket',
            tasks:
              project === one
                ? [{ task: turn.id, state: 'running', current: false, selectable: !local, approval: false }]
                : [],
          })),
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
    await page.locator('.hb-card').waitFor()
  }
  async function check(page, width, height, label) {
    await page.setViewportSize({ width, height })
    await inspect(page)
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('.hb-hero > div,.cg-title,.cg-dialog,.cg-dialog *')]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => n.className),
    )
    assert.deepEqual(overflow, [])
    assert.equal(await guide(page).locator('a,[href],form').count(), 0)
    assert.doesNotMatch(await guide(page).textContent(), /星图工作室|潮汐观测站|dummy-control-/)
    if (label?.startsWith('help') && process.env.ORBIT_HELP_SHOTS === '1') {
      const dir = '.local/v530'
      await mkdir(dir, { recursive: true })
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .flatten({ background: '#f8f5eb' })
        .webp({ quality: 93 })
        .toFile(dir + '/' + label + '530.webp')
    }
    if (label && process.env.ORBIT_350_SHOTS === '1') {
      const directory = '.local/v350'
      await mkdir(directory, { recursive: true })
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .flatten({ background: '#f8f5eb' })
        .webp({ quality: 93 })
        .toFile(directory + '/' + label + '350.webp')
    }
  }
  await setup(pc, true)
  const filter = pc.locator('.hb-tools input[type=search]')
  await filter.fill('星图')
  await open(pc).click()
  await guide(pc).waitFor()
  await check(pc, 1440, 930, 'learnwide')
  await pc.keyboard.press('/')
  await search(pc).fill('批量 信任')
  await search(pc).press('Enter')
  await guide(pc).locator('h3').filter({ hasText: '怎样多次接管' }).waitFor()
  await check(pc, 1280, 854, 'learntrust')
  await button(guide(pc), '返回目录').click()
  assert.equal(await search(pc).inputValue(), '批量 信任')
  await search(pc).fill('演示无匹配的问题')
  await guide(pc).getByText('未找到相关问题').waitFor()
  await button(guide(pc), '查看全部问题').click()
  assert.equal(await search(pc).inputValue(), '')
  for (const [query, first] of [
    ['怎么发任务？', 'send'],
    ['如何暂停和恢复', 'pause'],
    ['断网怎么办', 'receipt'],
    ['如何切换项目', 'switch'],
    ['为什么切换不了？', 'wait'],
    ['暂不可接管', 'wait'],
    ['如何保存草稿？', 'draft'],
    ['「更换基准」！', 'review'],
    ['我想核对来源。', 'review'],
  ]) {
    await search(pc).fill(query)
    assert.equal(await guide(pc).locator('.cg-link').first().getAttribute('data-id'), first)
  }
  await search(pc).fill('可用时提醒我')
  await search(pc).press('Enter')
  await guide(pc).locator('h3').filter({ hasText: '为什么还不能切换' }).waitFor()
  await check(pc, 1440, 920, 'helpdesk')
  await button(guide(pc), '关闭控制指南').click()
  await guide(pc).waitFor({ state: 'detached' })
  assert.equal(await filter.inputValue(), '星图')

  await setup(mobile, false)
  await open(mobile).click()
  await guide(mobile).waitFor()
  await check(mobile, 390, 844, 'learnphone')
  await check(mobile, 320, 600)
  await search(mobile).fill('锁屏 接管')
  await check(mobile, 390, 844, 'learnsearch')
  await search(mobile).press('ArrowDown')
  assert.ok(await focus(card(mobile, 'lock')))
  await mobile.keyboard.press('Enter')
  await guide(mobile).locator('h3').filter({ hasText: '电脑已锁屏' }).waitFor()
  await check(mobile, 320, 568)
  await check(mobile, 680, 320)
  await check(mobile, 844, 390)
  await check(mobile, 390, 844)
  await guide(mobile).locator('.cg-related button').first().click()
  await button(guide(mobile), '返回上一题').click()
  await guide(mobile).locator('h3').filter({ hasText: '电脑已锁屏' }).waitFor()
  await mobile.keyboard.press('Escape')
  await search(mobile).waitFor()
  assert.equal(await search(mobile).inputValue(), '锁屏 接管')
  await mobile.waitForFunction(() => document.activeElement?.getAttribute('data-id') === 'lock')
  await mobile.keyboard.press('Escape')
  assert.equal(await search(mobile).inputValue(), '')
  await mobile.keyboard.press('Escape')
  await guide(mobile).waitFor({ state: 'detached' })
  await mobile.waitForFunction(() => document.activeElement?.classList.contains('cg-open'))

  await mobile.locator('.theme-btn').click()
  await open(mobile).click()
  await card(mobile, 'lock').click()
  await check(mobile, 390, 882, 'learnlock')
  await button(guide(mobile), '返回目录').click()
  const contents = {
    view: '任务总览',
    send: '新建任务',
    access: '另开临时控制',
    trust: '管理信任',
    switch: '最近接管',
    lock: '无需提前暂停',
    pause: '在原对话开始下一轮',
    approval: '仅允许这一次',
    receipt: '不要重复提交',
    queue: '暂停队列',
    auto: '自动接管会暂停',
    wait: '可用时提醒我',
    review: '更换基准',
    draft: '暂存并关闭',
  }
  for (const [id, text] of Object.entries(contents)) {
    await card(mobile, id).click()
    await guide(mobile).locator('.cg-article').getByText(new RegExp(text)).first().waitFor()
    await check(mobile, 320, 640)
    if (['wait', 'draft', 'review'].includes(id)) {
      await check(mobile, 840, 360)
      await check(mobile, 390, 882, 'help' + id)
    }
    await button(guide(mobile), '返回目录').click()
  }
  await button(guide(mobile), '关闭控制指南').click()
  offline = true
  await button(mobile, '同步任务台').click()
  await mobile.locator('.hs-start').waitFor()
  await open(mobile).click()
  await card(mobile, 'receipt').click()
  await check(mobile, 390, 882, 'learncheck')
  await button(guide(mobile), '关闭控制指南').click()
  assert.deepEqual(writes, [])
  await Promise.all([pc, mobile].map((p) => p.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ local control guide, no commands, keyword filters, navigation, keyboard, offline, 320 px and landscape',
  )
}, 'control')
