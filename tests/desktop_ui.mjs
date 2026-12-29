// Isolated loopback accounts and projects. Windows controls are represented by
// recorded UI states here; the real HTTP controller has separate adapter tests.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

const sheet = (page, name) => page.getByRole('dialog', { name, exact: true })
async function check(page, label, scope = page) {
  await inspect(page)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.ct-page,.ct-sheet,.ct-grid,.ct-panel,.ct-actions,.dt-heading,.dt-receipt,.dt-actions,.dt-device,.ct-command,.dt-foot,.dt-alt',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(overflow, [])
  if (label && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v140', { recursive: true })
    await sharp(await scope.screenshot({ animations: 'disabled' }))
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 93 })
      .toFile('.local/v140/' + label + '140.webp')
  }
}

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const task = board.tasks.find((t) => t.project === project && t.state === 'running').id
  const writes = []
  let cycle = 0
  const off = {
    supported: true,
    state: 'off',
    task: '',
    token: '',
    capabilities: [],
    note: '',
    selectable: false,
    mobile: false,
  }
  let desktop = off
  function update(state, capabilities = [], fields = {}) {
    desktop = {
      ...off,
      selectable: desktop.selectable,
      mobile: desktop.mobile,
      task,
      state,
      token: 'view-' + ++cycle,
      capabilities,
      ...fields,
    }
  }
  const receipt = (text, state = 'confirmed') => ({ text, state, created: Date.now() })
  const ready = (fields = {}) =>
    update('ready', ['steer', 'suspend'], { note: '当前桌面对话已核对，操作沿用桌面权限。', ...fields })
  const ask = (id) =>
    update('ready', ['approve'], {
      approval: {
        id,
        detail: '允许执行本次检查？\nnpm run check:mobile -- --width 390\n检查星图画布在窄屏上的文字间距。',
      },
    })
  function receive(name, fields, local) {
    writes.push({ name, fields, before: desktop, local })
    if (name === 'allow') {
      cycle++
      desktop = { ...(!fields.allowed && desktop.mobile ? off : desktop), selectable: fields.allowed }
    } else if (name === 'connect') ready({ mobile: !local })
    else if (name === 'disconnect') desktop = { ...off, selectable: desktop.selectable }
    else if (name === 'steer')
      update('sending', [], { receipt: receipt('正在核对电脑是否收到追加指令。', 'pending') })
    else if (name === 'suspend') update('paused', ['recover'], { receipt: receipt('当前轮次已中断。') })
    else ready({ receipt: receipt('电脑已处理本次操作。') })
  }
  async function open(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const name = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      if (name.startsWith('desktop/') && fields.project !== project) return route.abort()
      if (fields.project !== project || !(name === 'status' || name.startsWith('desktop/')))
        return route.fallback()
      const response = await route.fetch({
        url: new URL('/api/control/status', req.url()).href,
        postData: { project },
      })
      const status = await response.json()
      if (name.startsWith('desktop/')) receive(name.slice('desktop/'.length), fields, local)
      await route.fulfill({
        response,
        json: {
          ...status,
          desktop,
          rev: status.rev + '-' + cycle + '-' + desktop.state,
          log:
            desktop.state === 'off'
              ? status.log
              : [{ created: Date.now(), label: '连接指定桌面对话', mobile: false }, ...status.log],
        },
      })
    })
    await page
      .locator(local ? '.main-nav' : '.mobile-nav')
      .getByText(local ? '远程控制' : '控制', { exact: true })
      .click()
    const select = page.getByLabel('切换控制项目')
    if ((await select.inputValue()) !== project) await select.selectOption(project)
    await page.locator('.ct-locked,.ct-grid').first().waitFor()
  }

  await open(mobile, false)
  await open(pc, true)
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await mobile.locator('.dt-card,.dt-start').count(), 0)
  await button(pc, '为手机授权').click()
  const permission = sheet(pc, '手机控制授权')
  await permission.getByLabel('中断与排队').check()
  await permission.getByLabel('操作审批').check()
  await button(permission, '核对权限').click()
  await button(permission, '确认授权').click()
  await permission.waitFor({ state: 'detached' })
  await mobile.locator('.lv-row[data-source=independent]').first().click()
  const outside = sheet(mobile, '原客户端任务')
  assert.equal(await button(outside, '连接桌面任务').count(), 0)
  assert.equal(await outside.locator('a[href^="codex:"]').count(), 0)
  await button(outside, '返回').click()
  await button(pc, '连接桌面任务').click()
  const connect = sheet(pc, '连接桌面任务')
  await connect.getByText(/可能包括完全访问/).waitFor()
  assert.equal(writes.length, 0)
  await check(pc, 'connect', connect)
  await button(connect, '确认连接').click()
  await pc.locator('.dt-card[data-desktop=ready]').waitFor()
  await mobile.locator('.dt-card[data-desktop=ready]').waitFor()
  assert.equal(writes[0].fields.task, task)
  const granted = await call('control/status', { project })
  assert.equal(writes[0].fields.device, granted.device)
  assert.equal(writes[0].fields.until, granted.until)
  assert.equal(await button(mobile, '断开接管').count(), 0)
  assert.equal(await button(mobile, '新建任务').count(), 0)
  assert.equal(await button(pc, '打开共享终端').count(), 0)
  assert.equal(await mobile.locator('.lv-row').count(), 0)
  await check(pc, 'desktop')
  await check(mobile, 'phone')
  for (const width of [320, 360, 390, 430, 768, 960, 1130, 1440, 1920]) {
    await pc.setViewportSize({ width, height: 920 })
    await check(pc)
  }
  await pc.setViewportSize({ width: 1440, height: 992 })
  await button(mobile, '追加指令').click()
  const draft = mobile.getByLabel('桌面指令')
  await draft.fill('请先检查\n标题')
  assert.equal(await button(mobile, '预览指令').isDisabled(), true)
  await draft.fill('/help')
  assert.equal(await button(mobile, '预览指令').isDisabled(), true)
  const text = '保留现有星图，优先检查手机端标题和图例之间的间距。'
  await draft.fill(text)
  await button(mobile, '预览指令').click()
  await check(mobile, 'steer')
  await button(mobile, '确认追加').click()
  await mobile.locator('.dt-receipt[data-receipt=pending]').waitFor()
  assert.equal(writes.at(-1).fields.text, text)
  assert.equal(await button(mobile, '追加指令').count(), 0)
  update('blocked', ['locate'], {
    note: '电脑当前显示另一条对话。',
    receipt: receipt('未核实是否送达，请先核对电脑。', 'uncertain'),
  })
  await button(mobile, '在电脑打开原对话').click()
  await sheet(mobile, '在电脑打开原对话')
    .getByText(/不会发送消息/)
    .waitFor()
  await button(mobile, '确认切换对话').click()
  await button(mobile, '暂停任务').click()
  ready()
  await mobile.getByText(/原操作已失效/).waitFor()
  assert.equal(await button(mobile, '确认暂停任务').count(), 0)
  await button(mobile, '返回').click()
  await button(mobile, '暂停任务').click()
  await button(mobile, '确认暂停任务').click()
  await button(mobile, '恢复任务').click()
  await button(mobile, '预览指令').click()
  await check(mobile, 'recover')
  await button(mobile, '确认恢复任务').click()
  await button(mobile, '追加指令').waitFor()
  ask('request-a')
  await button(mobile, '核对并批准').click()
  await check(mobile, 'approval')
  ask('request-b')
  await mobile.getByText(/原操作已失效/).waitFor()
  assert.equal(await button(mobile, '仅允许这一次').count(), 0)
  await button(mobile, '返回').click()
  await button(mobile, '拒绝本次').click()
  await button(mobile, '确认拒绝').click()
  await button(mobile, '追加指令').waitFor()
  assert.equal(writes.at(-1).fields.decision, 'decline')
  ask('request-c')
  await button(mobile, '核对并批准').click()
  await sheet(mobile, '核对桌面审批')
    .locator('pre')
    .filter({ hasText: /npm run/ })
    .waitFor()
  for (const width of [320, 375, 430, 600, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(mobile, '仅允许这一次').click()
  await button(mobile, '追加指令').waitFor()
  assert.equal(writes.at(-1).fields.decision, 'accept')
  await mobile.locator('.theme-btn').click()
  await check(mobile)
  update('blocked', [], { note: '输入框中已有草稿。' })
  await pc.locator('.dt-card[data-desktop=blocked]').waitFor()
  assert.equal(
    await pc.locator('.dt-card a[href^="codex:"]').getAttribute('href'),
    'codex://settings/connections/computer',
  )
  assert.equal(await mobile.locator('.dt-card a[href^="codex:"]').count(), 0)
  update('ended', [], { note: '已出现新轮次。' })
  await pc.locator('.dt-card[data-desktop=ended]').waitFor()
  await button(pc, '断开接管').click()
  await button(pc, '确认断开').click()
  await button(pc, '连接桌面任务').waitFor()
  await mobile.locator('.theme-btn').click()
  await button(pc, '允许手机选任务').click()
  const permit = sheet(pc, '允许手机选任务')
  await permit.getByText(/可能包括完全访问/).waitFor()
  await check(pc, 'permit', permit)
  await button(permit, '确认允许选任务').click()
  await button(mobile, '连接桌面任务').click()
  const remote = sheet(mobile, '连接桌面任务')
  await remote.getByText(/核对原窗口和轮次/).waitFor()
  await check(mobile, 'remote')
  await button(remote, '确认连接').click()
  await button(mobile, '断开接管').click()
  await button(mobile, '确认断开').click()
  await button(mobile, '连接桌面任务').click()
  await button(remote, '确认连接').click()
  await pc.locator('.dt-card[data-desktop=ready]').waitFor()
  await button(mobile, '追加指令').click()
  await draft.fill('这个草稿在撤权时不得送出。')
  await button(mobile, '预览指令').click()
  await button(pc, '关闭手机选任务').click()
  await sheet(pc, '关闭手机选任务')
    .getByText(/将断开由手机建立的接管/)
    .waitFor()
  await button(pc, '确认关闭选任务').click()
  await mobile.getByText(/原操作已失效/).waitFor()
  assert.equal(await button(mobile, '确认追加').count(), 0)
  await button(mobile, '返回').click()
  assert.equal(await button(mobile, '连接桌面任务').count(), 0)
  assert.deepEqual(
    writes.map((w) => w.name),
    [
      'connect',
      'steer',
      'locate',
      'suspend',
      'recover',
      'decide',
      'decide',
      'disconnect',
      'allow',
      'connect',
      'disconnect',
      'connect',
      'allow',
    ],
  )
  const nonces = new Set()
  for (const { name, fields, before, local } of writes) {
    if (name !== 'allow') assert.equal(fields.task, task)
    assert.equal(fields.project, project)
    assert.equal(fields.confirm, true)
    if (name === 'connect' || name === 'allow') {
      assert.equal(fields.device, local ? granted.device : '')
      assert.equal(fields.until, granted.until)
      if (name === 'allow') assert.equal(local, true)
      else if (!local) assert.equal(before.selectable, true)
    } else if (name === 'disconnect') assert.equal(local, !before.mobile)
    else assert.equal(fields.token, before.token)
    if (name === 'decide') assert.equal(fields.request, before.approval.id)
    assert.match(fields.nonce, /^[a-f0-9]{32}$/)
    nonces.add(fields.nonce)
  }
  assert.equal(nonces.size, writes.length)
  console.log(
    '✓ desktop grant, same-turn follow-up, receipt, locate, pause, resume, single decisions, stale requests, disconnect and 320–1920 px layouts',
  )
}, 'control')
