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
        '.wq-page,.wq-metrics,.wq-list,.wq-project,.wq-active,.wq-head,.wq-row,.wq-actions,.wq-summary,.wq-filter',
      ),
      ...document.querySelectorAll(
        '.fc-hero,.fc-grid,.fc-nav,.fc-identity,.fc-plan,.fc-checked,.dt-card,.dt-card .ct-pending',
      ),
      ...document.querySelectorAll(
        '.kp-banner,.kp-copy,.kp-head,.kp-actions,.kp-note,.hp-shelf,.hp-head,.hp-toggle,.hp-list,.hp-cell,.hp-project,.hp-bottom,.hp-open,.hp-pin,.hp-actions',
      ),
      ...document.querySelectorAll(
        '.pv-line,.pv-topic,.pv-nav,.pv-stats,.pv-sheet,.pv-trigger,.rd-page,.rd-grid,.rd-summary,.rd-project,.rd-lead,.rd-tasks,.rd-access,.rd-line,.dl-panel,.dl-question,.dl-countdown',
      ),
      ...document.querySelectorAll(
        '.ct-page,.ct-sheet,.ct-grid,.ct-panel,.ct-actions,.dt-heading,.dt-receipt,.dt-actions,.dt-device,.ct-command,.dt-foot,.dt-alt,.dt-background,.dt-lock,.dt-days,.dt-trust,.lv-clipboard,.dt-auto,.dt-auto-stages,.dt-project,.pk-option,.pk-list,.pk-head,.pk-steps,.pk-search,.pk-selected,.hb-grid,.hb-tabs,.hb-tools,.hb-scope,.hb-foot,.hb-tasks,.hb-current,.ib-tabs,.ib-list,.ib-detail,.ib-item,.ib-paper,.ib-columns,.rc-page,.rc-view,.rc-list,.rc-recheck,.rc-tabs,.rc-grid,.ct-toolbar,.tm-page,.tm-rule,.tm-editor,.tm-warning,.tm-diffs,.tm-grid,.tm-actions,.tm-result',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(overflow, [])
  if (label && /(?:240|250|260|270|280|300)$/.test(label)) {
    const version = label.slice(-3)
    if (['1', label].includes(process.env['ORBIT_' + version + '_SHOTS'])) {
      const dir = '.local/v' + version
      await mkdir(dir, { recursive: true })
      await sharp(await scope.screenshot({ animations: 'disabled' }))
        .flatten({ background: '#f8f5eb' })
        .webp({ quality: 93 })
        .toFile(dir + '/' + label + '.webp')
    }
    return
  }
  const current = label?.endsWith('150')
  const lockShot = label?.endsWith('160')
  const trustShot = label?.endsWith('170')
  const automaticShot = label?.endsWith('180')
  const pickerShot = label?.endsWith('190')
  const hubShot = label?.endsWith('200')
  const inboxShot = label?.endsWith('210')
  const receiptShot = label?.endsWith('220')
  const policyShot = label?.endsWith('230')
  if (
    label &&
    (policyShot
      ? ['1', label].includes(process.env.ORBIT_230_SHOTS)
      : receiptShot
        ? ['1', label].includes(process.env.ORBIT_220_SHOTS)
        : inboxShot
          ? ['1', label].includes(process.env.ORBIT_210_SHOTS)
          : hubShot
            ? ['1', label].includes(process.env.ORBIT_200_SHOTS)
            : pickerShot
              ? ['1', label].includes(process.env.ORBIT_190_SHOTS)
              : automaticShot
                ? ['1', label].includes(process.env.ORBIT_180_SHOTS)
                : trustShot
                  ? ['1', label].includes(process.env.ORBIT_170_SHOTS)
                  : lockShot
                    ? ['1', label].includes(process.env.ORBIT_160_SHOTS)
                    : process.env.ORBIT_PROJECT_SHOTS === '1' ||
                      (current && ['1', label].includes(process.env.ORBIT_150_SHOTS)))
  ) {
    const dir = policyShot
      ? '.local/v230'
      : receiptShot
        ? '.local/v220'
        : inboxShot
          ? '.local/v210'
          : hubShot
            ? '.local/v200'
            : pickerShot
              ? '.local/v190'
              : automaticShot
                ? '.local/v180'
                : trustShot
                  ? '.local/v170'
                  : lockShot
                    ? '.local/v160'
                    : current
                      ? '.local/v150'
                      : '.local/v140'
    await mkdir(dir, { recursive: true })
    await sharp(await scope.screenshot({ animations: 'disabled' }))
      .flatten({ background: '#f8f5eb' })
      .webp({ quality: 93 })
      .toFile(
        dir +
          '/' +
          label +
          (current ||
          lockShot ||
          trustShot ||
          automaticShot ||
          pickerShot ||
          hubShot ||
          inboxShot ||
          receiptShot ||
          policyShot
            ? ''
            : '140') +
          '.webp',
      )
  }
}

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const source = board.tasks.find((t) => t.project === project && t.state === 'running')
  const task = source.id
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
    lockAccess: false,
    lockReady: false,
    mobile: false,
  }
  let desktop = off
  let trust = null
  let expired = false
  let resumed = false
  let resumedUntil
  const trustedWrites = []
  let auto = null
  let dropped = false
  const returns = []
  async function visibility(hidden) {
    await mobile.evaluate((value) => {
      if (value) {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      } else {
        delete document.hidden
        delete document.visibilityState
      }
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  }
  const automatic = (state) => {
    const token = (++cycle).toString(16).padStart(32, '0')
    auto = {
      state,
      enabled: state !== 'off',
      paused: state === 'paused',
      task: ['connect', 'checking', 'reveal', 'ready', 'manual'].includes(state) ? task : '',
      ticket: ['resume', 'connect', 'reveal'].includes(state) ? token : '',
    }
  }
  function advance(fields, local) {
    returns.push({ state: auto.state, fields, local, id: trust.id, ticket: auto.ticket })
    if (auto.state === 'resume') {
      trust = { ...trust, id: 'automatic-lease' }
      resumedUntil = Date.now() + 480 * 60000
      resumed = true
      expired = false
      desktop = { ...off, selectable: true, lockAccess: true }
      automatic('connect')
    } else if (auto.state === 'connect') {
      update('blocked', ['reveal'], {
        mobile: true,
        condition: 'locked',
        note: '电脑已锁定，Codex 已最小化。',
      })
      automatic('reveal')
    } else if (auto.state === 'reveal') {
      update('checking', [], { mobile: true, condition: 'locked', note: '正在核对原窗口与轮次。' })
      automatic('checking')
    }
  }
  function trusted(name, fields, local) {
    cycle++
    trustedWrites.push({ name, fields, local })
    if (name === 'trust/auto') {
      trust = { ...trust, id: 'auto-' + cycle }
      automatic(fields.allowed ? 'resume' : 'off')
    } else if (name === 'trust/save') {
      trust = {
        id: 'example-trust',
        project,
        device: granted.device,
        rights: granted.rights,
        until: Date.now() + fields.days * 86400000,
      }
    } else if (name === 'trust/resume') {
      trust = { ...trust, id: 'renewed-trust' }
      resumedUntil = Date.now() + 480 * 60000
      resumed = true
      expired = false
      desktop = { ...off, selectable: true, lockAccess: true }
      if (auto?.enabled) automatic('choose')
    } else {
      if (auto?.enabled) automatic('paused')
      if (name === 'trust/forget') trust = null
      resumed = false
      expired = true
      desktop = off
    }
  }
  let job
  let queued
  function update(state, capabilities = [], fields = {}) {
    desktop = {
      ...off,
      selectable: desktop.selectable,
      lockAccess: desktop.lockAccess,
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
  const minimized = () =>
    update('blocked', ['restore', 'probe'], {
      condition: 'minimized',
      note: 'Codex 主窗口已最小化。还原会在电脑上显示窗口内容。',
      background: 'offline',
      backgroundNote: '未连上兼容的官方后台服务，无法在锁屏时直接接入这个窗口。',
    })
  const locked = (caps = ['probe']) =>
    update('blocked', caps, {
      condition: 'locked',
      background: 'external',
      backgroundNote: '当前轮次由独立客户端执行，官方后台服务未托管这一轮。',
    })
  const secure = { condition: 'locked', lockReady: true }
  const ask = (id, fields = {}) =>
    update('ready', ['approve'], {
      approval: {
        id,
        detail: '允许执行本次检查？\nnpm run check:mobile -- --width 390\n检查星图画布在窄屏上的文字间距。',
      },
      ...fields,
    })
  function receive(name, fields, local) {
    writes.push({ name, fields, before: desktop, local })
    if (auto?.enabled && name === 'disconnect') {
      desktop = { ...off, selectable: true, lockAccess: true }
      automatic('paused')
      return
    }
    if (auto?.enabled && name === 'connect') {
      ready({ ...secure, mobile: !local })
      automatic('ready')
      return
    }
    if (name === 'locked') {
      assert.ok(local)
      cycle++
      desktop = { ...desktop, lockAccess: fields.allowed }
      if (!fields.allowed && desktop.condition === 'locked') locked()
      return
    }
    if (desktop.lockReady) {
      if (name === 'suspend')
        update('paused', ['recover', 'handoff'], {
          ...secure,
          receipt: receipt('电脑已确认本轮中断，已有文件改动保留。'),
        })
      else
        ready({
          ...secure,
          receipt: receipt(name === 'steer' ? '已在原轮次核对追加内容。' : '电脑已处理本次操作。'),
        })
      return
    }
    if (name === 'allow') {
      cycle++
      desktop = { ...(!fields.allowed && desktop.mobile ? off : desktop), selectable: fields.allowed }
    } else if (name === 'connect' && resumed)
      update('blocked', ['reveal'], {
        mobile: true,
        condition: 'locked',
        note: '电脑已锁定，Codex 已最小化。可以先唤起原窗口，再核对所选对话。',
      })
    else if (name === 'reveal')
      update('blocked', ['locate'], {
        condition: 'locked',
        note: '桌面未选中这条对话。请先核对标题，再在电脑打开原对话。',
      })
    else if (name === 'connect') ready({ mobile: !local, ...(desktop.lockAccess && secure) })
    else if (name === 'disconnect')
      desktop = { ...off, selectable: desktop.selectable, lockAccess: desktop.lockAccess }
    else if (name === 'locate' && desktop.condition === 'locked') ready(secure)
    else if (name === 'steer')
      update('sending', [], { receipt: receipt('正在核对电脑是否收到追加指令。', 'pending') })
    else if (name === 'suspend')
      update('paused', ['recover', 'handoff'], { receipt: receipt('当前轮次已中断。') })
    else if (name === 'probe')
      update('blocked', ['probe', 'join'], { condition: 'locked', background: 'available' })
    else if (name === 'message') {
      queued = {
        id: 'next-turn',
        mobile: !local,
        task,
        state: 'queued',
        text: fields.text,
        created: Date.now(),
      }
      locked(['message', 'probe'])
    } else if (name === 'join' || name === 'handoff' || name === 'branch') {
      job = {
        id: 'job-' + ++cycle,
        mode: name === 'join' ? 'attach' : name === 'branch' ? 'fork' : 'resume',
        background: name === 'join',
        handoff: name !== 'join',
        shared: false,
        task,
        thread: name === 'branch' ? 'new-thread' : source.thread,
        point: 'turn',
        title: source.title,
        prompt: fields.text || source.title,
        state: 'running',
        question: null,
        created: Date.now(),
        updated: Date.now(),
        caption: '',
        text: '正在逐项核对手机端的星座标注与图例间距。',
        write: !!fields.write,
        mobile: !local,
      }
      desktop = { ...off, selectable: desktop.selectable }
    } else ready({ receipt: receipt('电脑已处理本次操作。') })
  }
  async function open(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const name = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      if (auto && name === 'summary') {
        const other = board.projects.find((p) => p.name === '潮汐观测站')
        const row = {
          trusted: true,
          enabled: false,
          automatic: false,
          canExecute: false,
          waiting: 0,
          queued: 0,
          running: 0,
          activeThread: '',
          rev: 'mock-' + cycle,
        }
        return route.fulfill({
          json: {
            projects: [
              { ...row, project: other.id },
              { ...row, project, enabled: resumed, automatic: auto.enabled && !auto.paused },
            ],
          },
        })
      }
      if (name.startsWith('desktop/') && fields.project !== project) return route.abort()
      if (
        fields.project !== project ||
        !(name === 'status' || name.startsWith('desktop/') || name.startsWith('trust/'))
      )
        return route.fallback()
      const response = await route.fetch({
        url: new URL('/api/control/status', req.url()).href,
        postData: { project },
      })
      const status = await response.json()
      // This legacy fixture simulates grant changes independently of the
      // loopback service, which keeps its original temporary grant active.
      delete status.temporaryProject
      delete status.temporaryUntil
      delete status.parked
      // A pre-receipt service still requires the original exact request shapes.
      delete status.receipts
      if (name.startsWith('desktop/')) receive(name.slice('desktop/'.length), fields, local)
      if (name === 'trust/return') {
        if (dropped) {
          returns.push({ state: auto.state, fields, local, id: trust.id, ticket: auto.ticket })
          return route.abort()
        }
        advance(fields, local)
        if (returns.at(-1).state === 'connect') await visibility(true)
        // Another tab completed the grant before our request arrived. The
        // client must read the new lease and continue, without a second resume.
        if (returns.at(-1).state === 'resume')
          return route.fulfill({ status: 409, json: { error: '操作状态已变化。' } })
      } else if (name.startsWith('trust/')) trusted(name, fields, local)
      await route.fulfill({
        response,
        json: {
          ...status,
          trust: trust && { ...trust, device: local ? trust.device : '' },
          auto: auto && { ...auto, ticket: local ? '' : auto.ticket },
          resumed,
          ...(expired && {
            enabled: false,
            rights: [],
            device: '',
            until: 0,
            channel: local ? status.channel : '',
          }),
          ...(resumed && {
            enabled: true,
            until: resumedUntil,
            channel: local ? status.channel : 'renewed-channel',
          }),
          desktop,
          ...(job && { jobs: [job] }),
          ...(queued || desktop.capabilities.includes('message')
            ? { live: { ...status.live, nativeAllowed: true, messages: queued ? [queued] : [] } }
            : {}),
          rev: status.rev + '-' + cycle + '-' + desktop.state,
          log:
            desktop.state === 'off'
              ? status.log
              : [{ created: Date.now(), label: '连接指定桌面对话', mobile: false }, ...status.log],
        },
      })
    })
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else {
      await page.locator('button.stretch').filter({ hasText: source.title }).first().click()
      await button(page, '电脑任务 · 查看控制方式').click()
    }
    const select = page.getByLabel('切换控制项目')
    if ((await select.inputValue()) !== project) await select.selectOption(project)
    await page.locator('.ct-locked,.ct-grid').first().waitFor()
  }

  await open(mobile, false)
  await open(pc, true)
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await mobile.locator('.ct-locked a[href^="chatgpt:"]').getAttribute('href'), 'chatgpt://codex')
  assert.equal(await mobile.locator('.dt-card,.dt-start').count(), 0)
  await button(pc, '为手机授权').click()
  const permission = sheet(pc, '手机控制授权')
  await permission.getByLabel('中断与排队').check()
  await permission.getByLabel('操作审批').check()
  await button(permission, '核对权限').click()
  await button(permission, '确认授权').click()
  await permission.waitFor({ state: 'detached' })
  await button(sheet(mobile, '原客户端任务'), '返回').click()
  await mobile.locator('.lv-row[data-source=independent]').first().click()
  const outside = sheet(mobile, '原客户端任务')
  assert.equal(await button(outside, '连接桌面任务').count(), 0)
  assert.equal(await outside.locator('a[href^="codex:"]').count(), 0)
  assert.equal(await outside.locator('a[href^="chatgpt:"]').getAttribute('href'), 'chatgpt://codex')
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
  await mobile.locator('.dt-card[data-desktop=ready]').waitFor()
  minimized()
  await button(mobile, '还原最小化窗口').waitFor()
  await button(pc, '还原最小化窗口').waitFor()
  await button(pc, '允许手机留言').waitFor()
  await check(pc, 'minimized150')
  await button(mobile, '还原最小化窗口').click()
  await sheet(mobile, '还原最小化窗口')
    .getByText(/可能正在显示其他对话/)
    .waitFor()
  await check(mobile, 'restore150')
  locked()
  await mobile.getByText(/原操作已失效/).waitFor()
  assert.equal(await button(mobile, '确认还原窗口').count(), 0)
  await button(mobile, '返回').click()
  assert.equal(writes.at(-1).name, 'locate')
  minimized()
  await button(mobile, '还原最小化窗口').click()
  await button(mobile, '确认还原窗口').click()
  await button(mobile, '追加指令').waitFor()
  assert.equal(writes.at(-1).fields.text, undefined)
  await button(mobile, '暂停任务').click()
  ready()
  await mobile.getByText(/原操作已失效/).waitFor()
  assert.equal(await button(mobile, '确认暂停任务').count(), 0)
  await button(mobile, '返回').click()
  await button(mobile, '暂停任务').click()
  await button(mobile, '确认暂停任务').click()
  await button(mobile, '转到后台继续').waitFor()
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
  await button(pc, '收起回执').click()
  await button(mobile, '连接桌面任务').click()
  const remote = sheet(mobile, '连接桌面任务')
  await remote.getByText(/核对原窗口和轮次/).waitFor()
  await check(mobile, 'remote')
  await button(remote, '确认连接').click()
  await button(mobile, '断开接管').click()
  await button(mobile, '确认断开').click()
  await button(mobile, '连接桌面任务').click()
  await button(remote, '确认连接').click()
  await mobile.locator('.dt-card[data-desktop=ready]').waitFor()
  await pc.locator('.dt-card[data-desktop=ready]').waitFor()
  locked(['message', 'probe'])
  await mobile.getByText(/解锁后不会自动发送/).waitFor()
  await mobile.locator('.dt-alt .lv-clipboard button').waitFor()
  assert.equal(await button(mobile, '追加指令').count(), 0)
  assert.equal(await button(mobile, '还原最小化窗口').count(), 0)
  assert.equal(await button(mobile, '接入后台').count(), 0)
  const card = mobile.locator('.dt-card')
  await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await check(mobile, 'locked150')
  await button(mobile, '下一轮留言').click()
  const message = sheet(mobile, '下一轮留言')
  await message.getByLabel('留言内容').fill('下一轮请检查星图在手机端的边距。')
  await button(message, '预览留言').click()
  await message.getByText(/撤权、中断或到期不会自动撤回/).waitFor()
  await button(message, '确认提交留言').click()
  await button(mobile, '撤回留言').waitFor()
  assert.equal(writes.at(-1).fields.text, '下一轮请检查星图在手机端的边距。')
  queued = undefined
  locked()
  await button(mobile, '下一轮留言').waitFor({ state: 'detached' })
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(card, '重新检查').click()
  await button(card, '接入后台').waitFor()
  assert.equal(await button(card, '重新检查').count(), 1)
  await button(card, '接入后台').click()
  await sheet(mobile, '接入后台')
    .getByText(/不会重新发起任务/)
    .waitFor()
  await check(mobile, 'join150')
  await button(mobile, '确认接入本轮').click()
  await mobile.getByText('Codex 后台', { exact: true }).waitFor()
  await button(mobile, '追加指令').waitFor()
  await button(mobile, '暂停任务').waitFor()
  assert.equal(await mobile.locator('.dt-card').count(), 0)
  assert.equal(writes.at(-1).fields.text, undefined)
  job = undefined
  update('blocked', ['handoff'], {
    condition: 'locked',
    mobile: true,
    receipt: receipt('电脑已确认本轮中断，已有文件改动保留。'),
  })
  await button(mobile, '转到后台继续').click()
  const handoff = sheet(mobile, '转到后台继续')
  assert.equal(await button(handoff, '只读分析').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(handoff, '新建对话分支').getAttribute('aria-pressed'), 'true')
  await button(handoff, '原对话').click()
  await handoff.getByText(/续接会失败/).waitFor()
  await button(handoff, '允许写入项目').click()
  await draft.fill(text)
  await button(handoff, '预览指令').click()
  await handoff.getByText(/原对话 · 允许写入项目/).waitFor()
  await button(handoff, '确认转到后台').click()
  await mobile.getByText('星轨后台续接').waitFor()
  await pc.getByText('星轨后台续接').waitFor()
  await pc.getByText(/可锁屏或最小化/).waitFor()
  assert.equal(writes.at(-1).fields.write, true)
  assert.equal(writes.at(-1).fields.text, text)
  await check(pc, 'background150')
  // A busy original conversation can reject the resume. The same desktop
  // card must remain available for an explicit retry in a new branch.
  job = { ...job, state: 'failed', text: '原对话仍被占用。' }
  update('blocked', ['handoff'], { condition: 'locked', mobile: true })
  await button(mobile, '转到后台继续').click()
  assert.equal(await button(handoff, '只读分析').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(handoff, '新建对话分支').getAttribute('aria-pressed'), 'true')
  await handoff.getByText(/复制对话上下文.*共用项目文件/).waitFor()
  await draft.fill(text)
  for (const width of [320, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await check(mobile, 'handoff150')
  await button(handoff, '预览指令').click()
  await handoff.getByText(/新建对话分支 · 只读分析/).waitFor()
  await button(handoff, '确认转到后台').click()
  await mobile.getByText('星轨后台分支').waitFor()
  assert.equal(writes.at(-1).fields.write, false)
  assert.equal(writes.at(-1).fields.text, text)
  assert.equal(await mobile.locator('.dt-card').count(), 0)
  job = undefined
  ready({ mobile: true, selectable: true })
  await pc.locator('.dt-card[data-desktop=ready]').waitFor()
  await mobile.locator('.dt-card[data-desktop=ready]').waitFor()

  // Only the PC can opt in. A phone can still choose an active conversation after lock.
  await button(mobile, '断开接管').click()
  await button(mobile, '确认断开').click()
  await button(pc, '连接桌面任务').waitFor()
  await button(pc, '允许锁屏接管').click()
  const lockGrant = sheet(pc, '允许锁屏接管')
  await lockGrant.getByText(/Windows 保持锁定/).waitFor()
  await lockGrant.getByText(/已允许手机选任务/).waitFor()
  await check(pc, 'lockgrant160')
  assert.equal(writes.at(-1).name, 'disconnect')
  await button(lockGrant, '确认允许锁屏接管').click()
  await button(pc, '收起回执').click()
  assert.equal(writes.at(-1).fields.allowed, true)
  assert.equal(await button(mobile, '允许锁屏接管').count(), 0)
  await mobile.getByText(/本设备已获锁屏接管许可/).waitFor()
  await button(mobile, '连接桌面任务').click()
  await remote.getByText('已允许锁屏接管').waitFor()
  await button(remote, '确认连接').click()
  await card.getByText('锁屏接管中').waitFor()
  await pc.locator('.dt-card[data-lock=true]').waitFor()
  await pc.evaluate(() => window.scrollTo(0, 0))
  await check(pc, 'lockdesk160')
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'lockphone160')
  assert.equal(await card.locator('.dt-background,.dt-alt').count(), 0)
  await button(mobile, '追加指令').click()
  await draft.fill(text)
  await button(mobile, '预览指令').click()
  await sheet(mobile, '追加指令')
    .getByText(/原桌面应用权限/)
    .waitFor()
  await check(mobile, 'locksteer160')
  assert.equal(writes.at(-1).name, 'connect')
  await button(mobile, '确认追加').click()
  await card.getByText(/已在原轮次核对/).waitFor()
  assert.equal(writes.at(-1).fields.text, text)
  await button(mobile, '暂停任务').click()
  await button(mobile, '确认暂停任务').click()
  await button(mobile, '恢复任务').waitFor()
  assert.equal(await button(mobile, '转到后台继续').count(), 0)
  await button(mobile, '恢复任务').click()
  await button(mobile, '预览指令').click()
  await sheet(mobile, '恢复桌面任务')
    .getByText(/另起一轮/)
    .waitFor()
  await check(mobile, 'lockrecover160')
  await button(mobile, '确认恢复任务').click()
  await card.getByText('锁屏接管中').waitFor()
  ask('locked-request', secure)
  await button(mobile, '核对并批准').click()
  await sheet(mobile, '核对桌面审批')
    .getByText(/Windows 保持锁定/)
    .waitFor()
  await check(mobile, 'lockapproval160')
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(mobile, '仅允许这一次').click()
  await card.getByText('锁屏接管中').waitFor()
  assert.equal(writes.at(-1).fields.decision, 'accept')
  ask('locked-second', secure)
  await button(mobile, '拒绝本次').click()
  await button(mobile, '确认拒绝').click()
  await card.getByText('锁屏接管中').waitFor()
  assert.equal(writes.at(-1).fields.decision, 'decline')
  // If proof is missing, never render actionable approvals or stale controls.
  ask('locked-invalid', { condition: 'locked', lockReady: false })
  await card.getByText('桌面已锁定').waitFor()
  assert.equal(await card.getByText(/npm run/).count(), 0)
  assert.equal(await button(mobile, '核对并批准').count(), 0)
  update('blocked', ['locate', 'probe'], {
    condition: 'locked',
    note: '当前窗口显示其他对话。请先定位并核对原对话。',
    background: 'external',
    backgroundNote: '当前轮次由独立客户端执行。',
  })
  await button(card, '在电脑打开原对话').waitFor()
  assert.equal(await button(card, '追加指令').count(), 0)
  assert.equal(await button(card, '还原最小化窗口').count(), 0)
  await card.getByText(/当前窗口显示其他对话/).waitFor()
  const launcher = card.locator('a[href^="chatgpt:"]')
  assert.equal(await launcher.getAttribute('href'), 'chatgpt://codex')
  assert.equal(await launcher.getAttribute('referrerpolicy'), 'no-referrer')
  await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await check(mobile, 'lockhelp160')
  await button(mobile, '在电脑打开原对话').click()
  await sheet(mobile, '在电脑打开原对话')
    .getByText(/不会发送消息/)
    .waitFor()
  await button(mobile, '确认切换对话').click()
  await card.getByText('锁屏接管中').waitFor()
  await mobile.locator('.theme-btn').click()
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await mobile.locator('.theme-btn').click()
  await button(mobile, '暂停任务').click()
  await button(pc, '关闭锁屏接管').click()
  await button(pc, '确认关闭锁屏接管').click()
  await mobile.getByText(/原操作已失效/).waitFor()
  await button(mobile, '返回').click()
  assert.equal(writes.at(-1).fields.allowed, false)
  assert.equal(await button(mobile, '确认暂停任务').count(), 0)
  assert.equal(desktop.selectable, true)
  ready({ mobile: true, selectable: true })
  await pc.locator('.dt-card[data-desktop=ready]').waitFor()
  await mobile.locator('.dt-card[data-desktop=ready]').waitFor()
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
      'restore',
      'suspend',
      'recover',
      'decide',
      'decide',
      'disconnect',
      'allow',
      'connect',
      'disconnect',
      'connect',
      'message',
      'probe',
      'join',
      'handoff',
      'branch',
      'disconnect',
      'locked',
      'connect',
      'steer',
      'suspend',
      'recover',
      'decide',
      'decide',
      'locate',
      'locked',
      'allow',
    ],
  )
  const nonces = new Set()
  for (const { name, fields, before, local } of writes) {
    const option = name === 'allow' || name === 'locked'
    if (!option) assert.equal(fields.task, task)
    assert.equal(fields.project, project)
    assert.equal(fields.confirm, true)
    if (name === 'connect' || option) {
      assert.equal(fields.device, local ? granted.device : '')
      assert.equal(fields.until, granted.until)
      if (option) assert.equal(local, true)
      else if (!local) assert.equal(before.selectable, true)
    } else if (name === 'disconnect') assert.equal(local, !before.mobile)
    else assert.equal(fields.token, before.token)
    if (name === 'decide') assert.equal(fields.request, before.approval.id)
    assert.match(fields.nonce, /^[a-f0-9]{32}$/)
    nonces.add(fields.nonce)
  }
  assert.equal(nonces.size, writes.length)
  // A durable trust is independent of the short-lived grant. Neither opening
  // this screen nor refreshing its status may restart control on a phone.
  assert.equal(await button(pc, '信任此手机').count(), 0)
  desktop = { ...off, selectable: true, lockAccess: true }
  cycle++
  await button(pc, '同步控制状态').click()
  await button(pc, '信任此手机').waitFor()
  await button(pc, '90 天').click()
  await check(pc, 'trustdesk170', pc.locator('.ct-pass'))
  await button(pc, '信任此手机').click()
  const save = sheet(pc, '信任此手机')
  await save.getByText('信任 90 天').waitFor()
  await check(pc, 'trustsave170', save)
  assert.equal(trustedWrites.length, 0)
  await button(save, '确认信任').click()
  await button(pc, '移除信任').waitFor()
  assert.equal(trustedWrites[0].fields.days, 90)
  assert.equal(trustedWrites[0].fields.until, granted.until)
  assert.equal(trustedWrites[0].fields.device, granted.device)
  assert.equal(await button(mobile, '移除信任').count(), 0)
  await button(pc, '关闭锁屏接管').click()
  await sheet(pc, '关闭锁屏接管')
    .getByText(/同时移除此项目/)
    .waitFor()
  await button(pc, '返回').click()
  await button(pc, '结束本次接管').click()
  await button(pc, '确认结束').click()
  await pc.getByText(/如需更换设备/).waitFor()
  assert.equal(await button(pc, '开启手机控制').count(), 0)
  assert.equal(trustedWrites[1].fields.id, 'example-trust')
  await mobile.setViewportSize({ width: 390, height: 844 })
  const resume = button(mobile, '恢复桌面接管')
  await resume.waitFor()
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'trustphone170')
  await button(mobile, '检查授权').click()
  assert.equal(trustedWrites.length, 2)
  await resume.click()
  const resumeSheet = sheet(mobile, '恢复桌面接管')
  await resumeSheet.getByText(/最多 8 小时/).waitFor()
  await check(mobile, 'trustresume170')
  await mobile.setViewportSize({ width: 320, height: 680 })
  await check(mobile)
  assert.equal(trustedWrites.length, 2)
  await button(resumeSheet, '确认恢复接管').click()
  await button(mobile, '连接桌面任务').waitFor()
  assert.deepEqual(Object.keys(trustedWrites[2].fields).sort(), ['confirm', 'id', 'nonce', 'project'])
  assert.equal(trustedWrites[2].fields.id, 'example-trust')
  assert.equal(await mobile.locator('.ct-queue,.ct-history,.lv-row,.dt-background').count(), 0)
  assert.equal(await button(mobile, '新建任务').count(), 0)
  await check(mobile)
  await mobile.setViewportSize({ width: 390, height: 844 })
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'trustactive170')
  await button(mobile, '连接桌面任务').click()
  await button(mobile, '确认连接').click()
  await button(mobile, '唤起并核对').click()
  const reveal = sheet(mobile, '唤起并核对')
  await reveal.getByText('Windows 保持锁定').waitFor()
  await check(mobile, 'reveal170')
  assert.equal(writes.at(-1).name, 'connect')
  await button(reveal, '确认唤起窗口').click()
  await button(mobile, '在电脑打开原对话').waitFor()
  assert.equal(writes.at(-1).name, 'reveal')
  assert.equal(writes.at(-1).fields.token, writes.at(-1).before.token)
  assert.deepEqual(Object.keys(writes.at(-1).fields).sort(), [
    'channel',
    'confirm',
    'nonce',
    'project',
    'task',
    'token',
  ])
  await button(mobile, '在电脑打开原对话').click()
  await button(mobile, '确认切换对话').click()
  await card.getByText('锁屏接管中').waitFor()
  await button(pc, '同步控制状态').click()
  await pc.locator('.dt-card').getByText('锁屏接管中').waitFor()
  assert.equal(await pc.getByText(/已结束接管/).count(), 0)
  await pc.setViewportSize({ width: 1440, height: 940 })
  await pc.evaluate(() => window.scrollTo(0, 0))
  await check(pc, 'trustwide170')
  await button(mobile, '结束本次接管').click()
  await sheet(mobile, '结束本次接管')
    .getByText(/保留手机信任/)
    .waitFor()
  await check(mobile, 'trustend170')
  await button(mobile, '确认结束').click()
  await resume.waitFor()
  assert.equal(trustedWrites[3].fields.channel, 'renewed-channel')
  assert.equal(trustedWrites[3].fields.id, 'renewed-trust')
  await button(pc, '同步控制状态').click()
  await pc.getByText(/如需更换设备/).waitFor()
  await button(pc, '移除信任').click()
  await button(pc, '确认移除').click()
  await button(pc, '开启手机控制').waitFor()
  await mobile.locator('.ct-locked').waitFor()
  assert.deepEqual(
    trustedWrites.map(({ name, local }) => [name, local]),
    [
      ['trust/save', true],
      ['trust/end', true],
      ['trust/resume', false],
      ['trust/end', false],
      ['trust/forget', true],
    ],
  )
  for (const { name, fields, local } of trustedWrites) {
    if (local) assert.equal(fields.channel, granted.channel)
    assert.equal(fields.confirm, true)
    assert.equal(fields.project, project)
    assert.match(fields.nonce, /^[a-f0-9]{32}$/)
    assert.ok(!nonces.has(fields.nonce), name)
    nonces.add(fields.nonce)
  }
  console.log('✓ project trust, explicit desktop-only resume, locked reveal, phone and PC end, forget')
  // Auto-connect is opt-in. Home, project selection and hidden pages are passive.
  await mobile.locator('.mobile-nav').getByText('总览', { exact: true }).click()
  trust = {
    id: 'automatic-device',
    project,
    device: granted.device,
    rights: granted.rights,
    until: Date.now() + 90 * 86400000,
  }
  automatic('off')
  await button(pc, '同步控制状态').click()
  await button(pc, '开启自动接管').click()
  const grantAuto = sheet(pc, '开启自动接管')
  await grantAuto.getByText(/多条任务需手选/).waitFor()
  await check(pc, 'autosave180', grantAuto)
  await button(grantAuto, '确认开启').click()
  await button(pc, '关闭自动接管').waitFor()
  const permissionAuto = trustedWrites.at(-1)
  assert.equal(permissionAuto.name, 'trust/auto')
  assert.equal(permissionAuto.local, true)
  assert.equal(permissionAuto.fields.allowed, true)
  assert.equal(permissionAuto.fields.id, 'automatic-device')
  assert.equal(permissionAuto.fields.channel, granted.channel)
  assert.equal(permissionAuto.fields.confirm, true)
  assert.match(permissionAuto.fields.nonce, /^[a-f0-9]{32}$/)
  await mobile.reload()
  await button(mobile, '选择项目').click()
  await mobile.getByText('选择接管项目').waitFor()
  await check(mobile, 'autochoose180')
  assert.equal(returns.length, 0)
  await visibility(true)
  // The summary is deliberately dropped when hidden. Its loss must not
  // select the default project or run automatic return on foregrounding.
  await mobile.getByText('重新核对项目', { exact: true }).waitFor({ state: 'attached' })
  assert.equal(await mobile.locator('.dt-project,.dt-card').count(), 0)
  assert.equal(returns.length, 0)
  await visibility(false)
  const chosenProject = mobile.locator('.dt-project').filter({ hasText: '星图工作室' })
  await chosenProject.waitFor()
  assert.equal(returns.length, 0)
  // The user selected the project just as the tab went into the background.
  await chosenProject.evaluate((el) => {
    el.click()
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await mobile.getByText(/正在核对电脑与项目权限/).waitFor({ state: 'attached' })
  assert.equal(returns.length, 0)
  await visibility(false)
  // The host issues a different ticket while the phone is hidden. The old
  // reveal must not be posted before the first fresh foreground status read.
  await mobile.locator('.dt-card[data-desktop=blocked]').waitFor({ state: 'attached' })
  assert.equal(returns.length, 2)
  const obsolete = auto.ticket
  automatic('reveal')
  const currentTicket = auto.ticket
  await visibility(false)
  const progress = mobile.locator('.dt-auto')
  await progress.getByText('正在核对原窗口').waitFor()
  assert.deepEqual(
    returns.map((i) => i.state),
    ['resume', 'connect', 'reveal'],
  )
  assert.equal(returns[2].fields.ticket, currentTicket)
  assert.notEqual(returns[2].fields.ticket, obsolete)
  for (const entry of returns) {
    assert.equal(entry.local, false)
    assert.deepEqual(entry.fields, { project, id: entry.id, ticket: entry.ticket })
  }
  assert.equal(await button(mobile, '新建任务').count(), 0)
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'autowatch180')
  ready({ ...secure, mobile: true })
  automatic('ready')
  await button(mobile, '同步控制状态').click()
  await progress.getByText('原轮次已连接').waitFor()
  await button(mobile, '追加指令').waitFor()
  await check(mobile, 'autoready180')
  await button(pc, '同步控制状态').click()
  await pc.locator('.dt-auto').getByText('原轮次已连接').waitFor()
  await pc.setViewportSize({ width: 1440, height: 1040 })
  await pc.evaluate(() => window.scrollTo(0, 0))
  await check(pc, 'autowide180')
  for (const width of [320, 360, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(mobile, '断开接管').click()
  await sheet(mobile, '断开桌面接管')
    .getByText(/自动接管将暂停/)
    .waitFor()
  await button(mobile, '确认断开').click()
  await progress.getByText('自动接管已暂停').waitFor()
  await button(mobile, '同步控制状态').click()
  await button(mobile, '连接桌面任务').click()
  await button(mobile, '确认连接').click()
  await progress.getByText('原轮次已连接').waitFor()
  await button(mobile, '结束本次接管').click()
  await button(mobile, '确认结束').click()
  await resume.waitFor()
  await progress.getByText('自动接管已暂停').waitFor()
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'autopause180')
  assert.equal(returns.length, 3)
  await resume.click()
  await button(mobile, '确认恢复接管').click()
  await progress.getByText('请选择桌面任务').waitFor()
  assert.equal(returns.length, 3)
  automatic('stale')
  await button(mobile, '同步控制状态').click()
  await progress.getByText(/原轮次已结束/).waitFor()
  assert.equal(returns.length, 3)
  dropped = true
  update('blocked', ['reveal'], { mobile: true, condition: 'locked', note: '电脑已锁定，Codex 已最小化。' })
  automatic('reveal')
  await button(mobile, '同步控制状态').click()
  await progress.getByText(/窗口唤起结果未确认/).waitFor()
  await button(mobile, '唤起并核对').waitFor()
  await button(mobile, '同步控制状态').click()
  await check(mobile)
  assert.equal(returns.length, 4)
  assert.equal(returns.at(-1).state, 'reveal')
  await button(pc, '同步控制状态').click()
  await pc.locator('.dt-card').getByText('桌面已锁定').waitFor()
  await button(pc, '关闭自动接管').click()
  await button(sheet(pc, '关闭自动接管'), '确认关闭').click()
  await button(pc, '开启自动接管').waitFor()
  assert.equal(trustedWrites.at(-1).fields.allowed, false)
  assert.equal(returns.length, 4)
  // Polling may still be resolving a synthetic status response when WebKit closes.
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ foreground-only auto return, explicit project, pinned turn, one locked reveal, disconnect, end, select, failed receipt',
  )
  console.log(
    '✓ desktop grants, lock opt-in, revocation and same-turn actions, mobile app link, receipt, locate, restore, queued message, probe, join, handoff, pause, resume, single decisions, stale requests, disconnect and 320–1920 px layouts',
  )
}, 'control')

// One explicit phone selection drives the server-managed route. This fixture
// has a separate account, two synthetic projects and no desktop automation.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const other = board.projects.find((p) => p.name === '潮汐观测站').id
  const source = board.tasks.find((t) => t.project === project && t.state === 'running')
  const baseline = await call('control/status', { project })
  const now = Date.now()
  function sample(index, pid, title, step, completed, total) {
    return {
      ...source,
      id: 'example-pick-' + index,
      thread: 'thread-' + index,
      project: pid,
      number: index,
      title,
      step,
      brief: { focus: step, completed, total, stage: '进行中' },
      updated: now - index * 30000,
      started: now - index * 90000,
    }
  }
  const target = sample(3, project, '校准深色星图的图例与对比度', '核对暗色背景下的星等标记', 3, 5)
  const third = sample(7, project, '整理观测日志与导出模板', '生成多设备导出预览', 2, 6)
  const fourth = sample(8, project, '对齐观测站的月相时间线', '校验跨时区的观测日期', 4, 5)
  const tidal = sample(4, other, '优化潮汐图上的水位刻度', '检查低潮区间的数值精度', 2, 4)
  const extras = [target, third, fourth, tidal]
  const writes = []
  const unexpected = []
  const rights = ['execute', 'interrupt', 'approve']
  let current = source
  let phase = ''
  let cycle = 10
  let next = ''
  const ticket = () => cycle.toString(16).padStart(32, '0')
  const move = (state) => {
    phase = state
    cycle++
  }
  function status(id, local) {
    const enabled = current.project === id
    const choices = [source, ...extras].filter(
      (t) => t.project === id && (t.id !== current.id || phase === 'manual'),
    )
    const routing = ['checking', 'reveal', 'locate'].includes(phase)
    const selectable = !local && !routing && choices.length
    const desktop = {
      supported: true,
      state: 'off',
      task: '',
      token: '',
      capabilities: [],
      selectable: enabled,
      lockAccess: enabled,
      mobile: true,
    }
    if (enabled)
      Object.assign(desktop, {
        state: routing ? 'checking' : phase === 'manual' ? 'blocked' : 'ready',
        task: current.id,
        token: 'demo-' + cycle,
        capabilities:
          phase === 'reveal'
            ? ['reveal']
            : routing
              ? []
              : phase === 'manual'
                ? ['locate']
                : ['steer', 'suspend'],
        condition: 'locked',
        lockReady: !routing && phase !== 'manual',
        note: phase === 'manual' ? '请重新定位所选对话。' : '',
      })
    const pick = {
      phase: enabled ? phase : '',
      target: enabled && phase ? current.id : '',
      ticket: selectable ? ticket() : '',
      tasks: selectable ? choices.map((t) => t.id) : [],
      fromProject: selectable ? current.project : '',
      fromTask: selectable ? current.id : '',
    }
    return {
      ...baseline,
      project: id,
      local,
      enabled,
      resumed: enabled,
      serverTime: Date.now(),
      device: local && enabled ? baseline.devices[0].id : '',
      devices: local ? baseline.devices : [],
      channel: enabled ? 'example-channel' : '',
      rights: enabled ? rights : [],
      until: enabled ? now + 240 * 60000 : 0,
      desktop,
      pick,
      other: local && !enabled ? current.project : '',
      rev: 'switch-' + id + '-' + cycle,
      trust: {
        id: 'example-trust-' + id,
        project: id,
        device: local ? baseline.devices[0].id : '',
        rights,
        until: now + 30 * 86400000,
      },
      // A stale v1.8 reveal or cross-project grant must never race the explicit choice.
      auto: {
        enabled: true,
        paused: false,
        state: !enabled ? 'resume' : phase === 'reveal' ? 'reveal' : 'ready',
        task: current.id,
        ticket: !enabled || phase === 'reveal' ? 'a'.repeat(32) : '',
      },
    }
  }
  async function setup(page, local) {
    await page.route('**/api/board*', async (route) => {
      const headers = route.request().headers()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await route.fetch({ headers })
      if (response.status() !== 200 || response.headers()['x-orbit-delta']) return route.fallback()
      const data = await response.json()
      return route.fulfill({ response, json: { ...data, tasks: [...extras, ...data.tasks] } })
    })
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const name = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      if (name === 'summary')
        return route.fulfill({
          json: {
            projects: [project, other].map((pid) => ({
              project: pid,
              enabled: pid === current.project,
              trusted: true,
              automatic: true,
              waiting: 0,
              queued: 0,
              running: 0,
              activeThread: '',
              rev: 'v' + cycle,
            })),
          },
        })
      if (name === 'status') return route.fulfill({ json: status(fields.project, local) })
      if (name !== 'trust/pick' || local) {
        unexpected.push(name)
        return route.abort()
      }
      writes.push({ fields, ticket: ticket() })
      if (next) {
        const outcome = next
        next = ''
        cycle++
        return outcome === 'conflict'
          ? route.fulfill({ status: 409, json: { error: '接管目标已变化' } })
          : route.abort()
      }
      current = [source, ...extras].find((t) => t.id === fields.task)
      move('checking')
      return route.fulfill({ json: status(fields.project, local) })
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    if (!local) await page.locator('.dt-project').filter({ hasText: '星图工作室' }).click()
    const select = page.getByLabel('切换控制项目')
    if ((await select.inputValue()) !== project) await select.selectOption(project)
    await page.locator('.dt-card').waitFor()
  }
  await setup(mobile, false)
  await setup(pc, true)
  const list = mobile.locator('.pk-switch')
  const confirm = sheet(mobile, '确认接管任务')
  const search = mobile.getByLabel('搜索可接管任务')
  const option = list.locator('.pk-option').filter({ hasText: target.title })
  const refresh = async (page = mobile) => button(page, '同步控制状态').click()
  const openList = async () => {
    if (!(await search.isVisible())) await button(mobile, '切换任务').click()
    await search.waitFor()
  }
  await openList()
  assert.equal(await list.locator('.pk-option').count(), 3)
  await mobile.setViewportSize({ width: 390, height: 1000 })
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'picklist190')
  await mobile.setViewportSize({ width: 390, height: 844 })
  await search.fill('不存在的项目')
  await list.getByText(/未找到匹配/).waitFor()
  await search.press('Escape')
  await search.fill('图例')
  assert.equal(await list.locator('.pk-option').count(), 1)
  await search.press('ArrowDown')
  assert.equal(await option.evaluate((el) => el === document.activeElement), true)
  await mobile.keyboard.press('Enter')
  await confirm.getByText(/不会被暂停/).waitFor()
  cycle++
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await confirm.getByText(/任务、来源或授权已变化/).waitFor()
  assert.equal(await button(confirm, '确认接管').count(), 0)
  await mobile.keyboard.press('Escape')
  assert.equal(writes.length, 0)
  for (const reason of ['conflict', 'offline']) {
    next = reason
    await openList()
    await option.click()
    await button(confirm, '确认接管').click()
    await mobile.getByText(reason === 'conflict' ? /接管目标或授权已变化/ : /未收到接管回执/).waitFor()
    await refresh()
  }
  assert.equal(writes.length, 2)
  await openList()
  await option.click()
  await check(mobile, 'pickconfirm190')
  await button(confirm, '确认接管').click()
  await list.getByText('正在核对原轮次').waitFor()
  for (const [state, text] of [
    ['reveal', '正在唤起窗口'],
    ['locate', '正在定位原对话'],
  ]) {
    move(state)
    await refresh()
    await list.getByText(text).waitFor()
    assert.equal(await button(mobile, '追加指令').count(), 0)
  }
  await mobile.evaluate(() => window.scrollTo(0, 0))
  await check(mobile, 'pickroute190')
  move('ready')
  await refresh()
  await button(mobile, '追加指令').waitFor()
  await list.getByText('接管就绪').waitFor()
  await mobile.setViewportSize({ width: 390, height: 932 })
  await mobile.locator('.theme-btn').click()
  await check(mobile, 'pickready190')
  await refresh(pc)
  await pc.locator('.pk-switch').getByText('接管就绪').waitFor()
  assert.equal(await button(pc, '切换任务').count(), 0)
  await pc.setViewportSize({ width: 1440, height: 1024 })
  await pc.evaluate(() => window.scrollTo(0, 0))
  await check(pc, 'pickwide190')
  await pc.locator('.theme-btn').click()
  await check(pc)
  move('manual')
  await refresh()
  await list.getByText('需要手动核对').waitFor()
  await openList()
  await list.getByRole('button', { name: /重新定位/ }).click()
  await confirm.getByText(/重新定位当前对话/).waitFor()
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(confirm, '确认接管').click()
  await list.getByText('正在核对原轮次').waitFor()
  move('ready')
  await refresh()
  await list.getByText('接管就绪').waitFor()
  await mobile.locator('.theme-btn').click()
  await mobile.getByLabel('切换控制项目').selectOption(other)
  await list.locator('.pk-source').getByText(target.title).waitFor()
  assert.equal(await mobile.locator('.dt-auto').count(), 0)
  await list.locator('.pk-option').filter({ hasText: tidal.title }).click()
  await confirm.getByText(/原项目的本次手机控制将结束/).waitFor()
  await check(mobile, 'pickother190')
  await button(confirm, '确认接管').click()
  await list.getByText('正在核对原轮次').waitFor()
  move('ready')
  await refresh()
  await mobile.locator('.dt-card').getByText(tidal.title).waitFor()
  assert.deepEqual(
    writes.map((w) => w.fields.task),
    [target.id, target.id, target.id, target.id, tidal.id],
  )
  for (const entry of writes)
    assert.deepEqual(entry.fields, {
      project: entry.fields.task === tidal.id ? other : project,
      task: entry.fields.task,
      ticket: entry.ticket,
      confirm: true,
    })
  assert.deepEqual(unexpected, [])
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ trusted task picker, keyboard, stale and lost delivery, same-turn locate, cross-project selection, PC progress and dark layouts',
  )
}, 'control')

// Synthetic hub with a current approval, running and interrupted desktop turns.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const [sky, sea, museum] = projects
  const baseline = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = Date.now()
  const sample = (project, n, title, step, state = 'running') => ({
    ...source,
    id: 'demo-turn-' + n,
    thread: 'example-' + n,
    project,
    title,
    step,
    state,
    number: n,
    updated: now - n * 30000,
    brief: { completed: (n % 4) + 1, total: 5, focus: step, stage: '执行中' },
  })
  const stopped = sample(sea, 3, '恢复潮汐图的夜间标尺', '已完成标尺布局，待检查月相注释。', 'interrupted')
  const art = sample(museum, 4, '整理展厅的藏品索引', '正在核对展签编号与缩略图顺序。')
  const extras = [
    stopped,
    art,
    sample(sea, 2, '生成沿岸观测周报', '对齐七日潮高趋势与观测时间。'),
    sample(sky, 8, '统一星座图例与导出配色', '正在调整暗色背景下的图例对比度。'),
    sample(museum, 5, '优化票根的打印尺寸', '已生成首版预览，待核对安全边距。', 'interrupted'),
  ]
  const tasks = [source, ...extras]
  const rights = ['execute', 'interrupt', 'approve']
  let current = source
  let cycle = 30
  let enrolled = false
  let dropped = false
  let lostRead = false
  let noCurrentTask = false
  let reads = 0
  const sent = []
  const ticket = () => cycle.toString(16).padStart(32, '0')
  const until = now + 120 * 60000
  const hub = (local) => ({
    local,
    activeProject: current.project,
    activeTask: noCurrentTask ? '' : current.id,
    devices: local ? baseline.devices : [],
    setup: local ? ticket() : '',
    free: local ? 10 : 0,
    projects: projects.map((project) => ({
      project,
      rights,
      until: local && !enrolled && project !== current.project ? 0 : now + 30 * 86400000,
      mode: project === current.project ? 'active' : local && !enrolled ? 'available' : 'trusted',
      reason: '',
      tasks: tasks
        .filter((t) => t.project === project)
        .map((t) => ({
          task: t.id,
          state: t.state,
          current: !noCurrentTask && t === current,
          approval: t === source && t === current,
          selectable: !local && t !== current,
        })),
      ticket: local ? '' : ticket(),
    })),
  })
  const status = (project, local) => {
    const active = project === current.project
    const interrupted = current.state === 'interrupted'
    return {
      ...baseline,
      project,
      local,
      enabled: active,
      resumed: active,
      rights,
      serverTime: Date.now(),
      channel: 'example-hub',
      until,
      rev: 'example-' + cycle,
      devices: local ? baseline.devices : [],
      device: local ? baseline.devices[0].id : '',
      trust: { id: 'project-rule', project, rights, device: '', until: now + 30 * 86400000 },
      pick: active
        ? { phase: 'ready', target: current.id, tasks: [], ticket: '', fromProject: '', fromTask: '' }
        : null,
      desktop: active
        ? {
            state: interrupted ? 'paused' : 'ready',
            task: current.id,
            token: 'selected-turn',
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: interrupted ? ['recover'] : current === source ? ['approve'] : ['steer', 'suspend'],
            approval: current === source ? { id: 'demo', detail: '核对星图图例间距' } : null,
          }
        : null,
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
      return route.fulfill({ response, json: { ...value, tasks: [...extras, ...value.tasks] } })
    })
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      if (op === 'summary')
        return route.fulfill({
          json: {
            hub: local,
            projects: projects.map((project) => ({
              project,
              hub: !local,
              enabled: project === current.project,
              trusted: true,
              automatic: true,
              waiting: 0,
              queued: 0,
              running: 1,
              canExecute: false,
              rev: String(cycle),
            })),
          },
        })
      if (op === 'status') return route.fulfill({ json: status(fields.project, local) })
      if (op === 'hub') {
        reads++
        assert.deepEqual(fields, {})
        if (lostRead && !local) return route.abort()
        return route.fulfill({ json: hub(local) })
      }
      sent.push({ op, fields, local, ticket: ticket() })
      cycle++
      if (op === 'trust/batch' && local) {
        enrolled = true
        return route.fulfill({ json: hub(true) })
      }
      if (dropped && !local) lostRead = true
      if (op !== 'trust/switch' || local || dropped) return route.abort()
      current = tasks.find((t) => t.id === fields.task)
      return route.fulfill({ json: status(fields.project, false) })
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    if (local) await button(page, '全项目任务台').click()
    await page.locator('.hb-card').first().waitFor()
  }
  await setup(pc, true)
  await setup(mobile, false)
  await pc.setViewportSize({ width: 1440, height: 1160 })
  await mobile.setViewportSize({ width: 390, height: 878 })
  await check(pc, 'hubwide200')
  await check(mobile, 'hubtasks200')
  lostRead = true
  await button(mobile, '同步任务台').click()
  await mobile.getByText(/暂时无法同步任务台/).waitFor()
  lostRead = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.getByText(/暂时无法同步任务台/).waitFor({ state: 'detached' })
  await mobile.locator('.hb-current').click()
  await button(mobile, '核对并批准').waitFor()
  await button(mobile, '全项目任务台').click()
  await mobile.locator('.hb-card').first().waitFor()
  assert.equal(sent.length, 0)
  assert.equal(await button(mobile, '批量信任项目').count(), 0)
  await button(pc, '批量信任项目').click()
  const batch = sheet(pc, '批量信任项目')
  assert.equal(await batch.locator('input:checked').count(), 0)
  await batch.getByLabel('选择已批准的手机').selectOption({ index: 1 })
  await button(batch, '全选可用项目').click()
  assert.equal(await batch.locator('.hb-scope input:checked').count(), 2)
  assert.equal(await button(batch, '核对设置').isDisabled(), true)
  await batch.getByLabel(/执行 · 必选/).check()
  await batch.getByLabel(/允许中断本轮/).check()
  await batch.getByLabel(/仅处理单次请求/).check()
  await button(batch, '90 天').click()
  await check(pc, 'hubgrant200', batch)
  await button(batch, '核对设置').click()
  assert.equal(sent.length, 0)
  await button(sheet(pc, '核对项目信任'), '确认批量信任').click()
  await pc.getByText(/已为 2 个项目设置/).waitFor()
  assert.deepEqual(sent[0].fields, {
    ticket: sent[0].ticket,
    projects: [sea, museum],
    device: baseline.devices[0].id,
    rights,
    days: 90,
    confirm: true,
  })
  await button(mobile, '待审批').click()
  assert.equal(await mobile.locator('.hb-card').count(), 1)
  await button(mobile, '进行中').click()
  assert.equal(await mobile.locator('.hb-card').count(), 4)
  await button(mobile, '已中断').click()
  assert.equal(await mobile.locator('.hb-card').count(), 2)
  await mobile.locator('.theme-btn').click()
  await check(mobile, 'hubfilter200')
  const search = mobile.getByLabel('搜索全项目任务')
  await search.fill('潮汐')
  await search.press('ArrowDown')
  await mobile.keyboard.press('Enter')
  const review = sheet(mobile, '定位已中断的任务')
  await review.getByText(/不会恢复执行/).waitFor()
  await check(mobile, 'hubselect200')
  assert.equal(sent.length, 1)
  cycle++
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await review.getByText(/任务或授权已变化/).waitFor()
  await mobile.keyboard.press('Escape')
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 390, height: 954 })
  const choose = async () => {
    await mobile.locator('.hb-entry').first().click()
    await button(review, '确认定位').click()
  }
  await choose()
  await button(mobile, '恢复任务').waitFor()
  await check(mobile, 'hubresume200')
  assert.deepEqual(sent[1].fields, { project: sea, task: stopped.id, ticket: sent[1].ticket, confirm: true })
  assert.equal(sent.length, 2)
  const idleReads = reads
  await button(mobile, '全项目任务台').click()
  await mobile.locator('.hb-card').first().waitFor()
  assert.ok(reads > idleReads)
  await button(mobile, '全部').click()
  await search.fill('藏品')
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  dropped = true
  await mobile.locator('.hb-entry').first().click()
  await button(sheet(mobile, '确认接管任务'), '确认接管').click()
  await mobile.getByText(/未收到回执/).waitFor()
  lostRead = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.getByText(/未收到回执/).waitFor()
  assert.equal(sent.length, 3)
  await button(sheet(mobile, '确认接管任务'), '返回').click()
  dropped = false
  noCurrentTask = true
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.locator('.hb-current').waitFor({ state: 'detached' })
  await mobile.locator('.hb-entry').first().click()
  await sheet(mobile, '确认接管任务')
    .getByText(/切换后将结束「潮汐观测站」/)
    .waitFor()
  noCurrentTask = false
  await button(sheet(mobile, '确认接管任务'), '确认接管').click()
  await button(mobile, '追加指令').waitFor()
  await button(mobile, '暂停任务').waitFor()
  assert.equal(current.id, art.id)
  assert.deepEqual(
    sent.map((s) => s.op),
    ['trust/batch', 'trust/switch', 'trust/switch', 'trust/switch'],
  )
  await Promise.all([mobile, pc].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ hub aggregation, batch scope, current approval, interrupted switch, lost reply, filter and keyboard, 320–1440 px',
  )
}, 'control')

// Synthetic inbox. List IDs and operation IDs must never be interchangeable.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const [sky, sea, museum] = projects
  const baseline = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = Date.now()
  const sample = (project, n, title) => ({
    ...source,
    id: 'demo-review-' + n,
    thread: 'inbox-thread-' + n,
    project,
    title,
    number: n,
    updated: now - n * 30000,
  })
  const tide = sample(sea, 4, '确认潮汐周报的时间范围')
  const exhibit = sample(museum, 7, '整理展厅的藏品索引')
  const legend = sample(sky, 2, '统一星座图例与导出配色')
  const map = sample(sky, 5, '检查星座连线与标注')
  const tasks = [source, tide, exhibit, legend, map]
  const entry = (task, source, kind, action, n) => ({
    id: 'entry-' + n,
    project: task.project,
    task: task.id,
    source,
    kind,
    action,
    created: now - 60000 * n,
  })
  const desktop = entry(source, 'desktop', 'approval', 'approve', 8)
  const question = entry(tide, 'control', 'input', 'answer', 5)
  const hints = [source, legend, map].map((t, i) => ({
    ...entry(t, 'terminal', i === 1 ? 'input' : 'approval', 'join', i + 1),
    created: 0,
  }))
  const replies = { ...question, id: 'entry-question', project: sky, task: legend.id }
  const command = { ...desktop, id: 'entry-job', source: 'control', task: '' }
  let desk = [desktop, question, entry(exhibit, 'terminal', 'approval', 'join', 3)]
  let phoneRows = hints
  let onlyApproval = false
  let lost = false
  let failWrite = false
  let revision = 1
  const sent = []
  const details = (local, project, rows) => {
    const inbox = rows.filter((r) => r.project === project)
    const approval = inbox.find((i) => i.source === 'desktop')
    const pending = inbox.find((i) => i.source !== 'desktop' && i.action !== 'join')
    const online = inbox.filter((i) => i.action === 'join' && i.source === 'terminal')
    const host = inbox.find((i) => i.action === 'join' && i.source === 'background')
    const rights = onlyApproval ? ['approve'] : ['execute', 'approve']
    return {
      ...baseline,
      local,
      project,
      rights,
      enabled: true,
      resumed: false,
      serverTime: Date.now(),
      until: now + 7200000,
      channel: 'sample',
      rev: 'inbox-' + revision,
      receipts: undefined,
      inbox,
      devices: local ? baseline.devices : [],
      device: '',
      auto: local
        ? null
        : { enabled: true, paused: false, state: 'connect', task: source.id, ticket: 'avoid-auto' },
      desktop: approval
        ? {
            state: 'ready',
            task: approval.task,
            token: 'card-' + approval.id,
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: ['approve'],
            approval: {
              id: 'card-' + approval.id,
              detail: '运行排版检查，核对手机星图中图例与星名的间距。\n\nnpm run check:layout',
            },
          }
        : host
          ? {
              state: 'blocked',
              task: host.task,
              token: 'host-card',
              mobile: true,
              selectable: true,
              supported: true,
              condition: 'locked',
              lockReady: false,
              lockAccess: false,
              background: 'available',
              capabilities: ['join'],
            }
          : null,
      jobs: pending
        ? [
            {
              id: 'job-a',
              state: 'waiting',
              mobile: false,
              title: '核对星图配色与输出',
              mode: 'new',
              task: pending.task,
              point: pending.task,
              thread: legend.thread,
              question:
                pending.kind === 'input'
                  ? {
                      id: 'question-one',
                      kind: 'input',
                      title: '确认图例配色',
                      detail: '深色模式下，星座图例希望使用哪套配色？',
                      options: ['月白与青绿', '暖金与深蓝'],
                    }
                  : {
                      id: 'question-two',
                      kind: 'file',
                      title: '更新星图配色',
                      detail: '将配色写入图例样式表。',
                      options: [],
                    },
            },
          ]
        : [],
      live: online.length
        ? {
            ...baseline.live,
            host: 'online',
            tasks: Object.fromEntries(online.map((i) => [i.task, i.kind])),
            messages: [],
          }
        : undefined,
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
      return route.fulfill({ response, json: { ...value, tasks: [...tasks.slice(1), ...value.tasks] } })
    })
    await page.route('**/api/control/**', async (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const rows = local ? desk : phoneRows
      const scope = local ? projects : [sky]
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          projects: scope.map((project) => ({
            project,
            hub: true,
            enabled: project === sky,
            waiting: 0,
            queued: 0,
            running: 1,
            canExecute: false,
            rev: String(revision),
          })),
          hub: true,
          inbox: Object.fromEntries(
            ['approve', 'answer', 'join'].map((a) => [a, rows.filter((r) => r.action === a).length]),
          ),
        })
      if (op === 'hub') {
        if (lost && !local) return route.abort()
        return send({
          local,
          inbox: rows,
          projects: scope.map((project) => ({
            project,
            mode: 'temporary',
            rights: [],
            tasks: [],
            until: now + 60000,
            reason: '',
            ticket: '',
          })),
          activeProject: sky,
          activeTask: '',
          devices: [],
          setup: '',
          free: 0,
        })
      }
      if (op === 'status') return send(details(local, fields.project, rows))
      sent.push({ op, fields })
      if (failWrite) return route.abort()
      revision++
      if (local) desk = desk.filter((r) => r.project !== fields.project)
      else phoneRows = []
      return send(details(local, fields.project, []))
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '审批与待办').click()
    await page.locator('.ib-item').first().waitFor()
  }
  await setup(pc, true)
  await setup(mobile, false)
  await check(pc, 'inboxwide210')
  await check(mobile, 'inboxphone210')
  await pc.getByLabel('筛选待办项目').selectOption(sea)
  assert.equal(await pc.locator('.ib-item').count(), 1)
  await pc.getByLabel('筛选待办项目').selectOption('')
  assert.equal(await pc.locator('.ib-item').count(), 3)
  assert.equal(sent.length, 0)
  const rows = mobile.locator('.ib-view')
  const search = mobile.getByLabel('搜索待办')
  const back = async () => {
    await button(mobile, '返回待办').click()
    await mobile.locator('.ib-page').waitFor()
  }
  const sync = async (next) => {
    phoneRows = next
    revision++
    await button(mobile, '同步待办').click()
  }
  lost = true
  await button(mobile, '同步待办').click()
  await mobile.getByText(/暂时无法同步待办/).waitFor()
  assert.ok(await rows.first().isDisabled())
  lost = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.getByText(/暂时无法同步待办/).waitFor({ state: 'detached' })
  await button(mobile, '需接入').click()
  await search.fill('手机')
  await search.press('ArrowDown')
  await mobile.keyboard.press('Enter')
  await button(mobile, '核对接入').waitFor()
  await check(mobile, 'inboxjoin210')
  await back()
  await rows.first().waitFor()
  assert.equal(await search.inputValue(), '手机')
  assert.equal(await button(mobile, '需接入').getAttribute('aria-pressed'), 'true')
  onlyApproval = true
  await rows.first().click()
  await button(mobile, '核对接入').click()
  await button(sheet(mobile, '接入当前轮次'), '确认接入').click()
  await mobile.getByText(/已提交接入请求/).waitFor()
  assert.equal(sent[0].op, 'attach')
  assert.equal(sent[0].fields.task, source.id)
  onlyApproval = false
  await back()
  await button(mobile, '全部').click()
  await search.fill('')
  await sync([replies])
  await button(mobile, '待答复').click()
  await rows.first().click()
  await button(mobile, '月白与青绿').click()
  await check(mobile, 'inboxinput210')
  await button(mobile, '预览答复').click()
  await button(mobile, '确认答复').click()
  await mobile.getByText(/答复已送达/).waitFor()
  assert.equal(sent[1].op, 'respond')
  assert.equal(sent[1].fields.answer, '月白与青绿')
  assert.equal(sent[1].fields.request, 'question-one')
  await back()
  await button(mobile, '待审批').click()
  await sync([desktop])
  await rows.first().click()
  await mobile.locator('.theme-btn').click()
  await button(mobile, '核对并批准').click()
  const dialog = sheet(mobile, '核对桌面审批')
  await dialog.waitFor()
  await check(mobile, 'inboxreview210')
  phoneRows = [{ ...desktop, id: 'replaced' }]
  revision++
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await mobile.locator('.ib-stale').waitFor()
  assert.equal(await dialog.count(), 0)
  await check(mobile, 'inboxstale210')
  assert.equal(sent.length, 2)
  await back()
  await rows.first().click()
  await button(mobile, '核对并批准').click()
  await button(dialog, '仅允许这一次').click()
  await mobile.getByText(/决定已提交/).waitFor()
  assert.equal(sent[2].op, 'desktop/decide')
  assert.equal(sent[2].fields.request, 'card-replaced')
  await back()
  await sync([command])
  await rows.first().click()
  await button(mobile, '拒绝').click()
  failWrite = true
  await button(mobile, '确认拒绝').click()
  await mobile.getByText(/未收到回执/).waitFor()
  assert.equal(sent[3].fields.request, 'question-two')
  assert.equal(sent[3].fields.decision, 'decline')
  await back()
  await button(mobile, '全部').click()
  await sync(hints)
  await rows.nth(2).waitFor()
  for (const width of [320, 360, 430, 768]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await sync([])
  await mobile.getByText('暂无待办', { exact: true }).waitFor()
  assert.equal(sent.length, 4)
  failWrite = false
  const hosted = { ...hints[0], source: 'background', id: 'host-item' }
  await sync([hosted])
  onlyApproval = true
  await rows.first().click()
  await mobile.getByText(/当前设备无法接入/).waitFor()
  assert.equal(await button(mobile, '核对接入').count(), 0)
  await back()
  onlyApproval = false
  await rows.first().click()
  await button(mobile, '核对接入').click()
  await button(sheet(mobile, '接入后台'), '确认接入本轮').click()
  await mobile.getByText(/已提交接入请求/).waitFor()
  assert.equal(sent[4].op, 'desktop/join')
  assert.equal(sent[4].fields.token, 'host-card')
  assert.equal(sent.length, 5)
  await back()
  await button(mobile, '返回控制').click()
  await button(mobile, '审批与待办').waitFor()
  for (const width of [320, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await Promise.all([mobile, pc].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ inbox approval, answer, terminal approval-only, stale review, lost delivery, keyboard, reconnect and 320–1440 px layouts',
  )
}, 'control')

// Synthetic receipts. A lost response must only cause reads, never replay.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const other = board.projects.find((p) => p.name === '潮汐观测站').id
  const task = board.tasks.find((t) => t.project === project && t.state === 'running').id
  const baseline = await call('control/status', { project })
  const now = Date.now()
  const row = (id, op, state, age = 0) => ({
    op,
    id: id.padStart(32, '0'),
    state,
    task,
    created: now - age * 60000,
    updated: now - age * 60000 + 2300,
  })
  const history = [
    row('c9124f1a', 'desktop/steer', 'confirmed', 1),
    row('6e104c25', 'desktop/decide', 'received', 3),
    row('8fe21ab0', 'desktop/locate', 'pending', 5),
    row('334916bc', 'desktop/restore', 'uncertain', 8),
    row('6a34dbe2', 'desktop/reveal', 'failed', 10),
  ]
  let channel = 'demo-session'
  let records = history
  let inbox = []
  let offline = false
  let legacy = false
  let revision = 1
  let writes = []
  let reads = 0
  function details(local, id) {
    const current = id === project
    const pending = current && inbox.length > 0
    return {
      ...baseline,
      project: id,
      local,
      enabled: true,
      resumed: false,
      devices: local ? baseline.devices : [],
      channel,
      serverTime: Date.now(),
      until: now + 7200000,
      rev: 'demo-receipts-' + revision,
      rights: ['execute', 'interrupt', 'approve'],
      inbox: current ? inbox : [],
      receipts: legacy ? undefined : current ? (local ? history : records) : [],
      jobs: pending
        ? [
            {
              id: 'job-review',
              question: {
                id: 'ask-sample',
                kind: 'input',
                title: '确认标注层级',
                detail: '优先保留哪一部分标注？',
                options: ['星座名称', '辅助线'],
              },
              mobile: true,
              title: '优化星图标注',
              state: 'waiting',
              task,
              mode: 'new',
            },
          ]
        : [],
      desktop:
        current && !pending
          ? {
              state: 'ready',
              task,
              token: 'turn-ref',
              mobile: true,
              selectable: true,
              supported: true,
              condition: 'locked',
              lockReady: true,
              lockAccess: true,
              capabilities: ['steer', 'suspend'],
            }
          : null,
    }
  }
  async function setup(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          projects: [{ project, enabled: true, waiting: 0, queued: 0, running: 1, rev: String(revision) }],
          hub: true,
          inbox: { answer: inbox.length, approve: 0, join: 0 },
        })
      if (op === 'hub')
        return send({
          local,
          inbox,
          projects: [
            { project, mode: 'temporary', rights: [], tasks: [], until: now + 60000, reason: '', ticket: '' },
          ],
          activeProject: project,
          activeTask: task,
          devices: [],
          setup: '',
          free: 0,
        })
      if (op === 'status') {
        reads++
        assert.equal(fields.track, undefined)
        if (offline && !local) return route.abort()
        return send(details(local, fields.project))
      }
      writes.push({ op, fields })
      revision++
      if (op === 'desktop/steer' && !legacy) offline = true
      if (op === 'respond') inbox = []
      return legacy ? send(details(local, fields.project)) : route.abort()
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    if (!local) await page.getByLabel('切换控制项目').selectOption(project)
    await button(page, '操作回执').click()
    await page.locator('.rc-row').first().waitFor()
  }
  await setup(pc, true)
  await setup(mobile, false)
  await check(pc, 'receiptwide220')
  await mobile.setViewportSize({ width: 390, height: 935 })
  await check(mobile, 'receiptphone220')
  const rows = mobile.locator('.rc-row')
  assert.equal(await rows.count(), 5)
  for (const name of ['未送达', '已收到', '核对中', '未核实', '已核实']) {
    await button(mobile, name).click()
    assert.equal(await rows.count(), 1)
  }
  await rows.first().locator('.rc-view').click()
  await mobile.getByText(/已核实追加指令送达/).waitFor()
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 390, height: 844 })
  await check(mobile, 'receiptconfirm220')
  await button(mobile, '全部').click()
  for (const width of [320, 360, 430, 768, 390]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(mobile, '返回').click()
  await mobile.locator('.theme-btn').click()
  assert.equal(writes.length, 0)
  const send = async () => {
    await button(mobile, '追加指令').click()
    await mobile.getByLabel('桌面指令').fill('核对星图标题间距与星座标注。')
    await button(mobile, '预览指令').click()
    await button(mobile, '确认追加').click()
  }
  await send()
  const marker = (state) => mobile.locator('.rc-recheck[data-state=' + state + ']')
  await marker('offline').waitFor()
  const track = writes[0].fields.track
  assert.match(track, /^[0-9a-f]{32}$/)
  assert.notEqual(track, writes[0].fields.nonce)
  const code = track.slice(-8).toUpperCase()
  await marker('offline')
    .getByText('#' + code)
    .waitFor()
  await check(mobile, 'receiptoffline220')
  const recheck = async () => {
    revision++
    await button(mobile, '重新核对').click()
  }
  const before = reads
  await recheck()
  await mobile.locator('.rc-recheck').waitFor()
  offline = false
  records = [
    row(track, 'desktop/locate', 'confirmed'),
    row('f'.repeat(24) + track.slice(-8), 'desktop/steer', 'confirmed'),
  ]
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await marker('unknown').waitFor()
  assert.ok(reads > before)
  assert.equal(writes.length, 1)
  await check(mobile, 'receiptunknown220')
  await mobile.getByLabel('切换控制项目').selectOption(other)
  await mobile.locator('.rc-recheck').waitFor({ state: 'detached' })
  await mobile.getByLabel('切换控制项目').selectOption(project)
  await marker('unknown').waitFor()
  records = [row(track, 'desktop/steer', 'pending')]
  await recheck()
  await marker('pending').waitFor()
  records = [row(track, 'desktop/steer', 'confirmed')]
  await recheck()
  await marker('confirmed')
    .getByText('#' + code)
    .waitFor()
  // A duplicate complete ID must not turn a lost reply into an acknowledgement.
  records.push(row(track, 'desktop/steer', 'uncertain'))
  await recheck()
  await marker('unknown').waitFor()
  assert.equal(writes.length, 1)
  records.shift()
  await recheck()
  await marker('uncertain').waitFor()
  records = [row(track, 'desktop/steer', 'confirmed')]
  await recheck()
  await marker('confirmed').waitFor()
  await check(mobile, 'receiptrecheck220')
  assert.equal(writes.length, 1)
  await button(mobile, '操作回执').click()
  await marker('confirmed').waitFor()
  channel = 'changed-session'
  await recheck()
  await mobile.getByText(/原授权已结束/).waitFor()
  assert.equal(await mobile.locator('.rc-recheck').count(), 0)
  await button(mobile, '返回').click()
  inbox = [
    { project, id: 'demo-entry', action: 'answer', kind: 'input', source: 'control', task, created: now },
  ]
  await button(mobile, '审批与待办').click()
  await mobile.locator('.ib-view').click()
  await button(mobile, '星座名称').click()
  await button(mobile, '预览答复').click()
  await button(mobile, '确认答复').click()
  await marker('unknown').waitFor()
  const answer = writes[1].fields.track
  assert.match(answer, /^[0-9a-f]{32}$/)
  assert.notEqual(answer, writes[1].fields.nonce)
  assert.notEqual(answer, track)
  assert.equal(writes[1].fields.request, 'ask-sample')
  records = [row(answer, 'respond', 'received')]
  await recheck()
  await marker('received').waitFor()
  await button(mobile, '操作回执').click()
  await mobile.locator('.rc-row[data-state=received]').waitFor()
  await button(mobile, '返回').click()
  await marker('received').waitFor()
  await button(mobile, '返回待办').click()
  await button(mobile, '返回控制').click()
  await button(mobile, '收起核对提示').click()
  legacy = true
  await button(mobile, '同步控制状态').click()
  await button(mobile, '操作回执').waitFor({ state: 'detached' })
  await send()
  await button(mobile, '追加指令').waitFor()
  assert.equal(writes[2].fields.track, undefined)
  assert.equal(writes.length, 3)
  const saved = await mobile.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const value of [track, answer, '核对星图标题间距与星座标注。']) assert.ok(!saved.includes(value))
  await Promise.all([mobile, pc].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ scoped receipts, desktop and inbox disconnect, read-only recheck, operation and channel mismatch, legacy, filters and 320–1440 px',
  )
}, 'control')

// Synthetic policies. No rule, device or task is obtained from a live profile.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const task = source.id
  const day = 86400000
  const now = Date.now()
  const phoneA = { id: '1'.repeat(24), name: '随行手机', os: 'iOS' }
  const phoneB = { id: '2'.repeat(24), name: '工作手机', os: 'Android' }
  let peers = [phoneA, phoneB]
  let serial = 1
  let failed = false
  let writes = []
  const ticket = () => serial.toString(16).padStart(32, '0')
  const make = (project, device, days, rights, active = false) => ({
    project,
    device: device.id,
    until: now + days * day,
    rights,
    active,
    temporary: false,
    canRenew: !active,
    automatic: project === sky,
    paused: false,
  })
  let rules = [
    make(sky, phoneA, 3, ['execute', 'interrupt', 'approve']),
    make(sea, phoneA, 41, ['execute', 'approve']),
    make(museum, phoneB, 21, ['execute', 'interrupt'], true),
  ]
  const visible = (local) => rules.filter((r) => local || r.device === phoneA.id)
  const hub = (local) => ({
    local,
    serverTime: now,
    inbox: [],
    setup: '',
    free: 9,
    activeProject: local ? rules.find((r) => r.active)?.project || '' : '',
    activeTask: '',
    devices: local ? peers : [],
    management: local ? { ticket: ticket(), rules } : undefined,
    projects: visible(local).map((r) => ({
      project: r.project,
      mode: r.active ? 'active' : 'trusted',
      until: r.active ? now + 3600000 : r.until,
      rights: r.rights,
      trustedUntil: r.until,
      trustedRights: r.rights,
      reason: '',
      ticket: local ? '' : 'a'.repeat(32),
      tasks:
        r.project === sky
          ? [{ task, state: 'running', approval: false, current: false, selectable: !local }]
          : [],
    })),
  })
  async function setup(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1],
        fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: 0, answer: 0, join: 0 },
          projects: visible(local).map((r) => ({
            project: r.project,
            enabled: false,
            trusted: true,
            waiting: 0,
            queued: 0,
            running: 0,
            rev: String(serial),
          })),
        })
      if (op === 'hub') return send(hub(local))
      if (op === 'status') return route.fallback()
      writes.push({ op, fields, local, ticket: ticket() })
      serial++
      if (op !== 'trust/manage' || !local || failed) return route.abort()
      rules = rules.flatMap((r) => {
        if (!fields.projects.includes(r.project)) return [r]
        if (fields.action === 'revoke') return []
        if (fields.action === 'renew') return [{ ...r, until: now + fields.days * day }]
        return [{ ...r, rights: r.rights.filter((v) => !fields.remove.includes(v)) }]
      })
      return send(hub(true))
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
      await button(page, '管理信任').click()
      await page.locator('.tm-rule').first().waitFor()
    } else {
      await page.locator('.mobile-nav .command-nav').click()
      await page.locator('.tm-warning').waitFor()
    }
  }
  await setup(pc, true)
  await setup(mobile, false)
  const rule = (name) => pc.locator('.tm-rule').filter({ hasText: name }).locator('input')
  const skyRule = rule('星图工作室'),
    seaRule = rule('潮汐观测站'),
    museumRule = rule('微型博物馆')
  const review = button(pc, '核对变更')
  assert.equal(await pc.locator('.tm-rule input:checked').count(), 0)
  assert.equal(await button(mobile, '管理信任').count(), 0)
  await mobile.setViewportSize({ width: 390, height: 806 })
  await check(mobile, 'policyphone230')
  await button(mobile, '查看信任详情').click()
  const phoneDetail = sheet(mobile, '本手机的项目信任')
  await phoneDetail.getByText('信任至', { exact: false }).first().waitFor()
  assert.equal(await phoneDetail.locator('.tm-read').count(), 2)
  for (const label of ['续期', '收窄权限', '撤销', '核对变更'])
    assert.equal(await button(mobile, label).count(), 0)
  for (const width of [320, 390, 768]) {
    await mobile.setViewportSize({ width, height: 844 })
    await check(mobile)
  }
  await button(phoneDetail, '返回').click()
  await pc.getByLabel('搜索项目信任').fill('单次审批')
  assert.equal(await pc.locator('.tm-rule').count(), 2)
  await pc.getByLabel('搜索项目信任').fill('')
  await button(pc, '即将到期').click()
  assert.equal(await pc.locator('.tm-rule').count(), 1)
  await button(pc, '全部').click()
  await pc.getByLabel('筛选信任设备').selectOption({ index: 1 })
  assert.equal(await pc.locator('.tm-rule').count(), 2)
  await button(pc, '选中同设备项目').click()
  await pc.getByLabel('筛选信任设备').selectOption('')
  assert.equal(await museumRule.isDisabled(), true)
  assert.equal(await review.isDisabled(), true)
  await button(pc, '90 天').click()
  await check(pc, 'policywide230')
  await review.click()
  const renewal = sheet(pc, '核对续期')
  await renewal.waitFor()
  await check(pc, 'policyrenew230', renewal)
  assert.equal(writes.length, 0)
  serial++
  await pc.evaluate(() => window.dispatchEvent(new Event('online')))
  await renewal.getByText(/授权状态已变化/).waitFor()
  assert.equal(await button(renewal, '确认续期').count(), 0)
  await button(renewal, '返回').click()
  await review.click()
  await button(renewal, '确认续期').click()
  await pc
    .locator('.tm-result')
    .getByText(/已续期/)
    .waitFor()
  await check(pc, 'policyresult230', pc.locator('.tm-result'))
  await button(mobile, '同步任务台').click()
  await mobile.locator('.tm-summary').waitFor()
  assert.equal(await mobile.locator('.tm-warning').count(), 0)
  assert.deepEqual(writes[0].fields, {
    ticket: writes[0].ticket,
    projects: [sky, sea],
    device: phoneA.id,
    action: 'renew',
    days: 90,
    remove: [],
    confirm: true,
  })
  await button(pc, '收起变更回执').click()
  await skyRule.check()
  await seaRule.check()
  await button(pc, '收窄权限').click()
  assert.equal(await review.isDisabled(), true)
  await pc.getByLabel('移除单次审批').check()
  await pc.locator('.theme-btn').click()
  await check(pc, 'policyreduce230')
  await review.click()
  const narrow = sheet(pc, '核对收窄权限')
  await button(narrow, '确认收窄权限').click()
  await pc
    .locator('.tm-result')
    .getByText(/已收窄权限/)
    .waitFor()
  assert.deepEqual(writes[1].fields, {
    ticket: writes[1].ticket,
    projects: [sky, sea],
    device: phoneA.id,
    action: 'restrict',
    days: 0,
    remove: ['approve'],
    confirm: true,
  })
  await pc.locator('.theme-btn').click()
  await button(pc, '收起变更回执').click()
  await museumRule.check()
  assert.equal(await review.isDisabled(), true)
  await button(pc, '撤销').click()
  await review.click()
  const revoke = sheet(pc, '核对撤销')
  await revoke.getByText(/本次接管将结束/).waitFor()
  await check(pc, 'policyrevoke230', revoke)
  await button(revoke, '确认撤销').click()
  await pc
    .locator('.tm-result')
    .getByRole('heading', { name: /已撤销/ })
    .waitFor()
  assert.deepEqual(writes[2].fields, {
    ticket: writes[2].ticket,
    projects: [museum],
    device: phoneB.id,
    action: 'revoke',
    days: 0,
    remove: [],
    confirm: true,
  })
  await button(pc, '收起变更回执').click()
  peers = [{ ...phoneA, name: '192.0.2.1' }]
  rules = rules.map((r) => ({ ...r, temporary: r.project === sea, canRenew: false, until: now + day }))
  serial++
  await button(pc, '同步项目信任').click()
  await pc.getByText(/临时控制中/).waitFor()
  assert.equal(await seaRule.isDisabled(), true)
  const rendered = await pc.locator('.tm-page').innerText()
  assert.ok(!rendered.includes(phoneA.id) && !rendered.includes('192.0.2.1'))
  await skyRule.check()
  assert.equal(await review.isDisabled(), true)
  await button(pc, '收窄权限').click()
  await pc.getByLabel('移除单次审批').check()
  assert.equal(await review.isDisabled(), true)
  await pc.getByLabel('移除暂停本轮').check()
  await review.click()
  failed = true
  await button(narrow, '确认收窄权限').click()
  await narrow.getByText(/未收到回执/).waitFor()
  await pc.evaluate(() => window.dispatchEvent(new Event('online')))
  assert.equal(await button(narrow, '确认收窄权限').count(), 0)
  await button(narrow, '返回').click()
  for (const width of [320, 390, 768, 1024, 1440]) {
    await pc.setViewportSize({ width, height: 920 })
    await check(pc)
  }
  assert.equal(writes.length, 4)
  assert.ok(writes.every((w) => w.local && w.op === 'trust/manage'))
  failed = false
  await button(pc, '清空选择').click()
  peers = []
  rules = rules.map((r) => ({ ...r, temporary: false }))
  serial++
  await button(pc, '同步项目信任').click()
  await pc
    .locator('.tm-rule')
    .getByText(/待核实设备/)
    .first()
    .waitFor()
  await skyRule.check()
  await seaRule.check()
  await button(pc, '续期').click()
  assert.equal(await review.isDisabled(), true)
  await button(pc, '收窄权限').click()
  await pc.getByLabel('移除暂停本轮').check()
  await review.click()
  await narrow.getByText(/权限无需调整/).waitFor()
  await button(narrow, '确认收窄权限').click()
  await pc
    .locator('.tm-result')
    .getByRole('heading', { name: /已收窄权限 · 1 个项目/ })
    .waitFor()
  assert.equal(writes.length, 5)
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ trust management, device isolation, exact expiry, restrict, active revoke, stale offer, lost receipt, redaction and read-only phone',
  )
}, 'control')

// Synthetic deadlines. Keep the phone's independent text-only permission separate
// from every control lease. Its clock differs from the host by two hours.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const task = board.tasks.find((t) => t.project === project && t.state === 'running').id
  let clockOffset = 0
  const host = () => Date.now() + clockOffset
  const note = (id, remaining = 52000) => ({
    id,
    project,
    task,
    created: host() - 79000,
    until: host() + remaining,
  })
  let current = note('first')
  let channel = 'text-only'
  let shown = false,
    posted = false,
    offline = false
  let granted = true
  const writes = []
  const question = {
    header: '标注层级',
    question: '手机竖屏时，优先保留哪一组星图标签？',
    options: [
      { label: '星座名称', description: '优先显示完整星座名，减少密集标记。' },
      { label: '亮星名称', description: '按亮度排序，优先显示主星。' },
    ],
  }
  const answer = '优先显示星座名，缩放后再显示亮星名称。'
  const extras = board.projects
    .filter((p) => p.id !== project && board.tasks.find((t) => t.project === p.id))
    .slice(0, 3)
    .map((p, i) => ({
      project: p.id,
      task: board.tasks.find((t) => t.project === p.id).id,
      id: 'entry-' + i,
      source: ['desktop', 'control', 'terminal'][i],
      action: ['approve', 'answer', 'join'][i],
      kind: i === 1 ? 'input' : 'approval',
      created: Date.now() - 15000 - i * 20000,
    }))
  const setup = async (page, local) => {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request(),
        op = req.url().split('/api/control/')[1]
      const send = (json) => route.fulfill({ json })
      const rows = local ? extras : []
      const dialogue =
        granted && !posted && current.until > host() ? { ...current, serverTime: host() } : null
      if (op === 'summary')
        return send({
          projects: [],
          hub: true,
          dialogue,
          inbox: Object.fromEntries(
            ['answer', 'approve', 'join'].map((a) => [a, rows.filter((r) => r.action === a).length]),
          ),
        })
      if (op === 'hub')
        return send({
          local,
          projects: [],
          dialogue,
          inbox: rows,
          activeProject: '',
          activeTask: '',
          devices: [],
          setup: '',
          free: 0,
          serverTime: host(),
        })
      if (op === 'status') return route.fallback()
      writes.push(op)
      return route.abort()
    })
    await page.route('**/api/relay/**', async (route) => {
      const req = route.request(),
        op = req.url().split('/api/relay/')[1]
      const fields = req.postDataJSON()
      if (op === 'status') {
        assert.deepEqual(fields, { project })
        if (offline) return route.abort()
        const active = {
          id: 'text-job',
          task,
          state: 'waiting',
          request: 'q-' + current.id,
          questions: [question],
          exchanges: [],
          answerUntil: current.until,
        }
        const history = posted
          ? [
              {
                ...active,
                state: 'running',
                exchanges: [{ question: question.question, answer: shown ? answer : '无关记录' }],
              },
            ]
          : []
        return route.fulfill({
          json: {
            local,
            enabled: granted,
            channel,
            serverTime: host(),
            attention: posted || !granted ? null : current,
            active: posted ? null : active,
            history,
          },
        })
      }
      writes.push({ op, fields })
      posted = true
      return route.abort()
    })
    await page.reload()
    await page.locator('.dialogue-pulse.waiting .dl-countdown[data-urgent=true]').waitFor()
    if (!local) await check(page, 'deadlinehome240')
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '审批与待办').click()
    await page.locator('.ib-item[data-source=dialogue]').waitFor()
    await check(page, local ? 'deadlinewide240' : 'deadlinephone240')
  }
  await pc.setViewportSize({ width: 1440, height: 928 })
  await mobile.setViewportSize({ width: 390, height: 882 })
  await setup(pc, true)
  await setup(mobile, false)
  await button(mobile, '待答复').click()
  await mobile.getByLabel('搜索待办').fill('文字对话')
  const view = mobile.locator('.ib-item[data-source=dialogue] .ib-view')
  const input = mobile.getByLabel('补充回复')
  const online = () => mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await view.click()
  await input.waitFor()
  assert.equal(await mobile.locator('.dl-countdown').count(), 1)
  for (const width of [320, 360, 768, 390]) {
    await mobile.setViewportSize({ width, height: 882 })
    await check(mobile)
  }
  await mobile.locator('.relay-options button').first().click()
  assert.equal(await input.inputValue(), question.options[0].label)
  await input.fill(answer)
  await input.blur()
  await check(mobile, 'deadlinequestion240')
  await button(mobile, '核对回复').click()
  const review = sheet(mobile, '核对回复')
  await review.waitFor()
  assert.deepEqual(writes, [])
  await check(mobile, 'deadlineanswer240')
  await button(review, '确认回复').click()
  await mobile.locator('.dl-status[data-state=unknown]').waitFor()
  assert.deepEqual(writes, [
    { op: 'answer', fields: { project, id: 'text-job', request: 'q-first', answer, confirm: true } },
  ])
  shown = true
  await button(mobile, '重新核对').click()
  await mobile.locator('.dl-status[data-state=received]').waitFor()
  const reopen = async () => {
    await button(mobile, '返回待办').click()
    assert.equal(await mobile.getByLabel('搜索待办').inputValue(), '文字对话')
    await view.click()
    await input.fill(answer)
    await button(mobile, '核对回复').click()
    await review.waitFor()
  }
  clockOffset = 7200000
  current = note('second', 120000)
  posted = false
  await reopen()
  await review.locator('.dl-countdown[data-urgent=false]').waitFor()
  current = note('third')
  await online()
  await mobile.locator('.dl-stale').waitFor()
  await review.waitFor({ state: 'hidden' })
  await reopen()
  offline = true
  await online()
  await mobile.locator('.dl-status[data-state=offline]').waitFor()
  offline = false
  channel = 'another-text-channel'
  await online()
  await mobile.locator('.dl-stale').waitFor()
  current = note('fourth', 3800)
  await reopen()
  await mobile.getByText('已到回复时限', { exact: true }).waitFor()
  await review.waitFor({ state: 'hidden' })
  await mobile.locator('.mobile-nav .command-nav b').waitFor({ state: 'hidden' })
  await check(mobile, 'deadlineexpired240')
  current = note('last')
  shown = false
  await reopen()
  await button(review, '确认回复').click()
  await mobile.locator('.dl-status[data-state=unknown]').waitFor()
  posted = false
  await button(mobile, '返回待办').click()
  await view.click()
  await mobile.locator('.dl-status[data-state=unknown]').waitFor()
  assert.equal(await input.count(), 0)
  granted = false
  await button(mobile, '返回待办').click()
  await button(mobile, '同步待办').click()
  assert.equal(await view.count(), 0)
  assert.equal(writes.length, 2)
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ independent dialogue permission, host countdown, exact request, missing receipt, changed question, offline, expiry, 320–1440 px layouts',
  )
}, 'control')

// Synthetic readiness. Only read the hub, including when changing the project
// and when the desktop reports that the user must intervene.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const sky = board.projects.find((p) => p.name === '星图工作室').id
  const sea = board.projects.find((p) => p.name === '潮汐观测站').id
  const stars = board.tasks.filter((t) => t.project === sky && !t.archived)
  const running = stars.find((t) => t.state === 'running').id
  const second = stars.find((t) => t.id !== running).id
  const wave = board.tasks.find((t) => t.project === sea && !t.archived).id
  const rights = ['execute', 'interrupt', 'approve']
  const secret = 'example-device-never-rendered'
  const writes = []
  let current = false,
    missing = false,
    offline = false,
    legacy = false,
    listener = true,
    lockAccess = true,
    installed = true,
    seaRevoked = false
  let temporary = false
  let desktop = null
  const until = Date.now() + 14 * 86400000
  const hub = (local) => {
    const member = (project, ids, active) => ({
      project,
      mode: active ? (temporary ? 'temporary' : 'active') : 'trusted',
      rights,
      until: active ? Date.now() + 7200000 : until,
      trustedUntil: until,
      trustedRights: rights,
      reason: '',
      ticket: local ? '' : 'fake-switch-token',
      tasks: ids.map((task, i) => ({
        task,
        state: i ? 'interrupted' : 'running',
        current: active && !i,
        approval: active && !i && desktop?.capabilities.includes('approve'),
        selectable: !local && (!active || i > 0),
      })),
    })
    return {
      local,
      serverTime: Date.now(),
      activeProject: current ? sky : '',
      activeTask: current && desktop ? running : '',
      devices: local ? [{ name: '演示手机', os: 'iOS', id: secret }] : [],
      inbox: [],
      setup: '',
      free: 9,
      management: local ? { rules: [], ticket: '' } : undefined,
      projects: missing
        ? []
        : [member(sky, [running, second], current), ...(seaRevoked ? [] : [member(sea, [wave], false)])],
      readiness: legacy
        ? undefined
        : {
            desktop,
            installed,
            listener: !local || listener,
            selectable: current,
            lockAccess: current && lockAccess,
          },
    }
  }
  async function open(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      if (op === 'summary')
        return route.fulfill({ json: { hub: true, projects: [], inbox: { approve: 0, join: 0, answer: 0 } } })
      if (op === 'status') return route.fallback()
      if (op === 'hub') {
        assert.deepEqual(req.postDataJSON(), {})
        if (!local && offline) return route.abort()
        return route.fulfill({ json: hub(local) })
      }
      writes.push(op)
      return route.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '接管检查').waitFor()
    await check(page)
    const size = page.viewportSize()
    for (const width of local ? [768, 1024] : [320, 390]) {
      await page.setViewportSize({ width, height: 828 })
      await check(page)
    }
    await page.setViewportSize(size)
    await button(page, '接管检查').click()
    await page.locator('.rd-summary[data-state=idle]').waitFor()
    await page
      .locator('.rd-window')
      .getByText(/窗口和锁屏状态均未核实/)
      .waitFor()
    assert(!(await page.locator('.rd-page').innerText()).includes(secret))
    assert(!(await page.locator('.rd-page').innerText()).includes('fake-switch-token'))
  }
  await pc.setViewportSize({ width: 1440, height: 920 })
  await mobile.setViewportSize({ width: 390, height: 1212 })
  await open(pc, true)
  await open(mobile, false)
  await check(pc, 'readywide250')
  await check(mobile, 'readyphone250')
  const reload = (page = mobile) => button(page, '重新检查').click()
  const state = (s, page = mobile) => page.locator('.rd-summary[data-state=' + s + ']').waitFor()
  const summary = mobile.locator('.rd-summary')
  const project = mobile.getByLabel('切换检查项目')
  temporary = true
  current = true
  await reload(pc)
  await pc.getByLabel('切换检查项目').selectOption(sea)
  await pc
    .locator('.rd-summary')
    .getByText(/另一项目正在使用临时控制/)
    .waitFor()
  await state('fix', pc)
  temporary = false
  await reload(pc)
  await state('idle', pc)
  await pc.getByLabel('切换检查项目').selectOption(sky)
  current = false
  listener = false
  await reload(pc)
  await state('fix', pc)
  listener = true
  installed = false
  await reload(pc)
  await pc
    .locator('.rd-summary')
    .getByText(/暂不支持桌面接管/)
    .waitFor()
  installed = true
  missing = true
  await mobile.setViewportSize({ width: 390, height: 1050 })
  await reload()
  await state('setup')
  assert.equal(await project.count(), 0)
  assert(!(await summary.innerText()).includes('批准此手机'))
  assert(!(await mobile.locator('.rd-page').innerText()).includes('星图工作室'))
  await check(mobile, 'readysetup250')
  missing = false
  current = true
  const show = async (state, condition, capabilities = [], lockReady = false) => {
    desktop = { state, condition, mobile: true, lockReady, capabilities }
    await reload()
  }
  await show('checking', '')
  await state('wait')
  await show('ready', 'locked', ['steer', 'suspend'], true)
  await state('live')
  await mobile
    .locator('.rd-window')
    .getByText(/电脑已锁定 · 原对话已核实/)
    .waitFor()
  await mobile.setViewportSize({ width: 390, height: 1248 })
  await check(mobile, 'readylock250')
  await project.selectOption(sea)
  await state('idle')
  assert(!(await mobile.locator('.rd-window').innerText()).includes('已锁定'))
  seaRevoked = true
  await reload()
  await summary.getByText(/原项目已不在当前授权范围/).waitFor()
  assert.equal(await button(mobile, '定位到任务台').isDisabled(), true)
  assert(!(await mobile.locator('.rd-page').innerText()).includes('潮汐观测站'))
  seaRevoked = false
  await reload()
  await state('idle')
  await button(mobile, '定位到任务台').click()
  assert.equal(await mobile.getByLabel('筛选任务项目').inputValue(), sea)
  await button(mobile, '接管检查').click()
  await project.selectOption(sky)
  await mobile.locator('.theme-btn').click()
  await show('blocked', 'draft')
  await summary.getByText(/不会覆盖草稿/).waitFor()
  await check(mobile, 'readyfix250')
  for (const width of [320, 360, 430, 768, 1024, 390]) {
    await mobile.setViewportSize({ width, height: 828 })
    await check(mobile)
  }
  await show('blocked', 'locked', ['reveal'])
  await summary.getByText(/唤起并核对/).waitFor()
  await show('blocked', 'locked', ['locate'])
  await summary.getByText(/确认定位/).waitFor()
  await show('blocked', 'minimized', ['restore'])
  await summary.getByText(/确认还原窗口/).waitFor()
  await show('blocked', 'approval')
  await summary.getByText(/审批卡信息不完整/).waitFor()
  lockAccess = false
  await show('blocked', 'locked')
  await summary.getByText(/未允许锁屏接管/).waitFor()
  lockAccess = true
  await show('paused', 'locked', ['recover'], true)
  await summary.getByText(/开启下一轮/).waitFor()
  await show('ready', 'ok', ['approve'])
  await summary.getByText(/审批与待办/).waitFor()
  await show('ended', 'stale')
  await summary.getByText(/最新轮次/).waitFor()
  offline = true
  await reload()
  await mobile.locator('.rd-offline').waitFor()
  assert.equal(await summary.count(), 0)
  await check(mobile, 'readyoffline250')
  offline = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await state('fix')
  await button(mobile, '返回任务台').click()
  assert.equal(await mobile.getByLabel('筛选任务项目').inputValue(), sea)
  legacy = true
  await button(mobile, '同步任务台').click()
  await button(mobile, '接管检查').waitFor({ state: 'hidden' })
  assert.deepEqual(writes, [])
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ read-only desktop checks, mobile grant scope, draft, locked, interrupted, offline, legacy, return, 320–1440 px',
  )
}, 'control')

// Synthetic pins. These identities belong to one page and one exact turn.
// Opening a shortcut must re-check the live offer, never reuse a stored ticket.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const projects = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const [sky, sea, museum] = projects
  const baseline = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const sample = (project, n, title, step, state = 'running') => ({
    ...source,
    id: 'pin-sample-' + n,
    thread: 'sample-pin-thread-' + n,
    project,
    number: n,
    title,
    step,
    state,
    updated: Date.now() - n * 10000,
    brief: { completed: 2, total: 4, focus: step, stage: '执行中' },
  })
  const tide = sample(sea, 3, '调整潮汐图夜间标尺', '标尺间距已对齐，待核对月相注释。', 'interrupted')
  const art = sample(museum, 4, '整理展厅藏品索引', '核对展签编号和缩略图顺序。')
  const palette = sample(sky, 7, '统一星座图例配色', '调整暗色图例的对比度。')
  const weekly = sample(sea, 2, '生成沿岸观测周报', '对齐潮高趋势和观测时段。')
  const picture = board.tasks.find((t) => t.cover?.snapshot)?.cover ?? board.tasks.find((t) => t.cover)?.cover
  assert(picture)
  Object.assign(tide, {
    cover: picture,
    imageCount: 2,
    files: 3,
    added: 28,
    removed: 6,
    messages: 4,
    summary: '已统一日夜刻度样式，剩余两步待继续。',
  })
  Object.assign(art, { cover: null, imageCount: 0, summary: '按展区检查重复编号，整理需要重新拍摄的展品。' })
  const list = [source, tide, art, palette, weekly]
  const rights = ['execute', 'interrupt', 'approve']
  const until = Date.now() + 30 * 86400000
  const unavailable = new Set()
  const writes = []
  let active = source,
    rev = 1,
    offline = false,
    denied = false
  const ticket = () => rev.toString(16).padStart(32, '0')
  function hub(local) {
    return {
      local,
      devices: [],
      setup: '',
      free: 0,
      serverTime: Date.now(),
      activeProject: active.project,
      activeTask: active.id,
      management: local ? { ticket: '', rules: [] } : undefined,
      inbox:
        active === source
          ? [
              {
                id: 'demo-card',
                source: 'desktop',
                task: source.id,
                project: sky,
                action: 'approve',
                kind: 'approval',
                created: Date.now(),
              },
            ]
          : [],
      readiness: { installed: true, listener: true, selectable: true, lockAccess: true, desktop: null },
      projects: projects
        .filter((p) => !denied || p !== museum)
        .map((project) => ({
          project,
          rights,
          mode: project === active.project ? 'active' : 'trusted',
          until,
          reason: '',
          ticket: local ? '' : ticket(),
          tasks: list
            .filter((t) => t.project === project && !unavailable.has(t.id))
            .map((t) => ({
              task: t.id,
              state: t.state,
              current: t === active,
              approval: t === source && t === active,
              selectable: !local && t !== active && t !== art,
            })),
        })),
    }
  }
  function status(project, local) {
    const enabled = project === active.project
    return {
      ...baseline,
      local,
      project,
      rights,
      enabled,
      resumed: enabled,
      channel: 'quick-session',
      rev: 'quick-' + rev,
      devices: [],
      device: '',
      serverTime: Date.now(),
      until,
      trust: { id: 'trusted-demo', project, rights, until, device: '' },
      auto:
        !local && project === museum
          ? { enabled: true, paused: false, state: 'resume', ticket: 'unexpected-return', task: art.id }
          : null,
      pick: enabled
        ? { phase: 'ready', target: active.id, tasks: [], ticket: '', fromProject: '', fromTask: '' }
        : null,
      desktop: enabled
        ? {
            state: active === tide ? 'paused' : 'ready',
            task: active.id,
            token: 'selection',
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: active === tide ? ['recover'] : ['steer'],
          }
        : null,
    }
  }
  async function enter(page, local) {
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.hp-pin').first().waitFor()
  }
  async function setup(page, local) {
    await page.route('**/api/board*', async (route) => {
      const headers = route.request().headers()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await route.fetch({ headers })
      if (response.status() !== 200) return route.fallback()
      const value = await response.json()
      return route.fulfill({
        response,
        json: {
          ...value,
          archive: {
            ...value.archive,
            items: [
              ...value.archive.items,
              {
                ...value.archive.items.find((p) => p.id !== picture.id && p.role !== 'input'),
                task: tide.id,
                project: tide.project,
              },
            ],
          },
          tasks: [...list.slice(1), ...value.tasks],
        },
      })
    })
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          projects: [],
          inbox: { approve: active === source ? 1 : 0, answer: 0, join: 0 },
        })
      if (op === 'hub') {
        assert.deepEqual(fields, {})
        return offline && !local ? route.abort() : send(hub(local))
      }
      if (op === 'status') return send(status(fields.project, local))
      writes.push({ op, fields })
      if (local || op !== 'trust/switch') return route.abort()
      active = list.find((t) => t.id === fields.task)
      rev++
      return send(status(fields.project, local))
    })
    await enter(page, local)
  }
  const card = (page, t) => page.locator('.hb-card').filter({ hasText: t.title })
  const pin = (page, t) => card(page, t).locator('.hp-pin')
  const open = (page, t) => page.locator('.hp-open').filter({ hasText: t.title })
  const top = async (page) => {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator('.hp-head').waitFor()
  }
  const visibility = (hidden) =>
    mobile.evaluate((hidden) => {
      if (hidden) {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      } else {
        delete document.hidden
        delete document.visibilityState
      }
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await pc.setViewportSize({ width: 1440, height: 1030 })
  await mobile.setViewportSize({ width: 390, height: 850 })
  await setup(pc, true)
  await setup(mobile, false)
  // Preview is a read-only tour. It must not submit, open a control session
  // or rewrite the list while someone else is working on a task.
  const preview = (page, item) => card(page, item).locator('.pv-trigger')
  const tour = (page) => sheet(page, '任务速览')
  // A lazy image may switch sources as the slide mounts in WebKit. Wait
  // for the selected photo, never the outgoing element or placeholder.
  const decoded = (page, previous = '') =>
    page.waitForFunction(async (previous) => {
      const img = document.querySelector('.pv-pictures .photo-img')
      if (
        !img?.complete ||
        !img.naturalWidth ||
        img.getAttribute('src') === previous ||
        img.currentSrc !== img.src
      )
        return false
      try {
        await img.decode()
        return img.isConnected && img.currentSrc === img.src
      } catch (error) {
        if (error.name !== 'EncodingError') throw error
        return false
      }
    }, previous)
  await preview(pc, source).click()
  await tour(pc).getByRole('heading', { name: source.title }).waitFor()
  await pc.keyboard.press('ArrowRight')
  await tour(pc).getByText(weekly.title, { exact: true }).waitFor()
  await pc.keyboard.press('ArrowLeft')
  await tour(pc).getByText(source.title, { exact: true }).waitFor()
  await pc.keyboard.press('Escape')
  await preview(pc, tide).click()
  await decoded(pc)
  await check(pc, 'peekwide260')
  await button(tour(pc), '定位卡片').click()
  await pc.waitForFunction(() => document.activeElement?.classList.contains('pv-trigger'))
  assert(await preview(pc, tide).evaluate((el) => el === document.activeElement))
  await pc.setViewportSize({ width: 820, height: 894 })
  await preview(pc, weekly).click()
  await check(pc)
  await pc.keyboard.press('Escape')
  await pc.setViewportSize({ width: 1440, height: 1070 })
  await mobile.setViewportSize({ width: 390, height: 844 })
  await preview(mobile, tide).click()
  const pane = tour(mobile)
  await decoded(mobile)
  await check(mobile, 'peekphone260')
  const cover = await pane.locator('.photo-img').getAttribute('src')
  await button(pane, '下一张图片').click()
  await pane.getByText('本轮预览 2 / 2').waitFor()
  await decoded(mobile, cover)
  const second = await pane.locator('.photo-img').getAttribute('src')
  assert.notEqual(second, cover)
  await button(pane, '上一张图片').click()
  await decoded(mobile, second)
  assert.equal(await pane.locator('.photo-img').getAttribute('src'), cover)
  await button(pane, '下一项任务').click()
  await pane.getByText(art.title, { exact: true }).waitFor()
  await pane.getByText('示意图').waitFor()
  await pane.getByRole('progressbar', { name: '已完成计划' }).waitFor()
  await check(mobile, 'peekstep260')
  for (const width of [430, 375, 360, 320]) {
    await mobile.setViewportSize({ width, height: 640 })
    await check(mobile)
    assert(await pane.evaluate((d) => d.getBoundingClientRect().bottom <= innerHeight + 1))
  }
  await mobile.setViewportSize({ width: 390, height: 844 })
  denied = true
  await pane.getByRole('alert').waitFor()
  assert.equal(await pane.locator('.pv-sheet,img').count(), 0)
  await check(mobile, 'peekexpired260')
  await button(pane, '返回任务台').click()
  denied = false
  await button(mobile, '同步任务台').click()
  await preview(mobile, art).waitFor()
  await mobile.locator('.theme-btn').click()
  await button(mobile, '已中断').click()
  await preview(mobile, tide).click()
  assert(await button(pane, '上一项任务').isDisabled())
  assert(await button(pane, '下一项任务').isDisabled())
  await check(mobile, 'peeknight260')
  offline = true
  await pane.getByRole('alert').waitFor()
  offline = false
  await button(pane, '返回任务台').click()
  await button(mobile, '同步任务台').click()
  await mobile.locator('.theme-btn').click()
  await button(mobile, '全部').click()
  await mobile.setViewportSize({ width: 390, height: 930 })
  await preview(mobile, art).waitFor()
  assert.deepEqual(writes, [])
  console.log(
    '✓ read-only project preview, snapshots, filtered order, keyboard, position, revocation, offline and narrow displays',
  )
  for (const t of list.slice(0, 4)) await pin(pc, t).click()
  assert(await pin(pc, weekly).isDisabled())
  await top(pc)
  await check(pc, 'pinwide260')
  assert.equal(await mobile.locator('.hp-shelf').count(), 0)
  await open(pc, palette).click()
  await button(pc, '全项目任务台').click()
  await open(pc, palette).waitFor()
  assert.equal(await pc.locator('.hp-open').count(), 4)
  await pc.locator('.hp-clear').click()
  await button(pc, '确认清空').click()
  assert.equal(await pc.locator('.hp-open').count(), 0)
  // A board poll updates the recap timestamp independently of pinning.
  // Compare every other field and catch new or removed storage entries.
  const pinRecords = () =>
    mobile.evaluate(() =>
      [localStorage, sessionStorage].map((storage) =>
        Object.entries(storage)
          .filter(([key, value]) => (key + value).includes('pin-sample-'))
          .map(([key, value]) => {
            if (storage === localStorage && key.startsWith('orbit.recap.')) {
              const recap = JSON.parse(value)
              if (Number.isSafeInteger(recap.at) && recap.at > 0 && recap.at <= Date.now())
                return [key, { ...recap, at: 0 }]
            }
            return [key, value]
          }),
      ),
    )
  const prior = await pinRecords()
  const first = pin(mobile, source)
  await first.focus()
  await mobile.keyboard.press('Enter')
  assert.equal(await first.getAttribute('aria-pressed'), 'true')
  await pin(mobile, tide).click()
  await top(mobile)
  await check(mobile, 'pinphone260')
  await mobile.setViewportSize({ width: 390, height: 950 })
  await pin(mobile, art).click()
  await pin(mobile, palette).click()
  await top(mobile)
  assert(await pin(mobile, weekly).isDisabled())
  await mobile.locator('.theme-btn').click()
  await check(mobile, 'pinlimit260')
  assert.deepEqual(await pinRecords(), prior)
  await open(mobile, source).focus()
  await mobile.keyboard.press('ArrowDown')
  assert(await open(mobile, art).evaluate((el) => el === document.activeElement))
  await mobile.keyboard.press('End')
  assert(await open(mobile, palette).evaluate((el) => el === document.activeElement))
  await mobile.keyboard.press('Home')
  await mobile.keyboard.press('ArrowRight')
  assert(await open(mobile, tide).evaluate((el) => el === document.activeElement))
  for (const width of [320, 360, 430, 768, 1024, 390]) {
    await mobile.setViewportSize({ width, height: 930 })
    await check(mobile)
  }
  await mobile.locator('.hp-toggle').click()
  assert.equal(await mobile.locator('.hp-open').count(), 0)
  await mobile.locator('.hp-toggle').click()
  await mobile.locator('.hp-clear').click()
  await button(mobile, '取消').click()
  await mobile.locator('.hp-only').click()
  assert.equal(await mobile.locator('.hb-card').count(), 4)
  await button(mobile, '已中断').click()
  assert.equal(await mobile.locator('.hb-card').count(), 1)
  await mobile.setViewportSize({ width: 390, height: 785 })
  await check(mobile, 'pinfilter260')
  await mobile.setViewportSize({ width: 390, height: 886 })
  await button(mobile, '全部').click()
  await mobile.locator('.hp-only').click()
  await mobile.locator('.theme-btn').click()
  await button(mobile, '接管检查').click()
  await button(mobile, '返回任务台').click()
  await button(mobile, '审批与待办').click()
  await button(mobile, '返回控制').click()
  await open(mobile, art).click()
  await button(mobile, '恢复桌面接管').waitFor()
  await button(mobile, '全项目任务台').click()
  await open(mobile, tide).waitFor()
  assert.equal(await mobile.locator('.hp-open').count(), 4)
  assert.deepEqual(writes, [])
  await visibility(true)
  await mobile.locator('.hp-hold').waitFor({ state: 'attached' })
  assert.equal(await mobile.locator('.hp-open').count(), 0)
  rev++
  await visibility(false)
  await open(mobile, tide).click()
  const review = sheet(mobile, '定位已中断的任务')
  await review.getByText(/不会恢复执行/).waitFor()
  await check(mobile, 'pinconfirm260')
  // Lose just the hub, while the mobile account is still authenticated.
  // A full browser disconnect would unmount all private pages.
  offline = true
  await review.getByText(/暂时无法同步任务台/).waitFor()
  await review.getByText(/原确认已失效/).waitFor()
  assert.equal(await button(review, '确认定位').count(), 0)
  await check(mobile, 'pinstale260')
  offline = false
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await open(mobile, tide).waitFor()
  assert.equal(await button(review, '确认定位').count(), 0)
  await mobile.keyboard.press('Escape')
  assert.deepEqual(writes, [])
  await open(mobile, tide).click()
  const expected = {
    op: 'trust/switch',
    fields: { project: sea, task: tide.id, ticket: ticket(), confirm: true },
  }
  await button(review, '确认定位').click()
  await button(mobile, '恢复任务').waitFor()
  await button(mobile, '全项目任务台').click()
  await open(mobile, tide).filter({ hasText: '当前' }).waitFor()
  assert.deepEqual(writes, [expected])
  await open(mobile, palette).click()
  const running = sheet(mobile, '确认接管任务')
  await running.getByText(/原任务会保持中断/).waitFor()
  await button(running, '返回').click()
  denied = true
  unavailable.add(source.id)
  rev++
  await button(mobile, '同步任务台').click()
  await open(mobile, art).waitFor({ state: 'hidden' })
  assert.equal(await open(mobile, source).count(), 0)
  assert.equal(await mobile.locator('.hp-open').count(), 2)
  denied = false
  unavailable.clear()
  await button(mobile, '同步任务台').click()
  await pin(mobile, art).waitFor()
  assert.equal(await mobile.locator('.hp-open').count(), 2)
  await mobile.locator('.hp-remove').first().click()
  assert.equal(await mobile.locator('.hp-open').count(), 1)
  await enter(mobile, false)
  assert.equal(await mobile.locator('.hp-shelf').count(), 0)
  assert.deepEqual(writes, [expected])
  await Promise.all([pc, mobile].map((page) => page.unrouteAll({ behavior: 'wait' })))
  console.log(
    '✓ quick switch, in-memory four-turn cap, both themes, keyboard, revoked and ended turns, exact confirmation, hidden and offline freshness',
  )
}, 'control')

// Synthetic retained access. Desktop focus and the temporary permission have
// separate lifetimes, even on a phone with one auto-enabled trusted project.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const baseline = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const wave = {
    ...source,
    project: sea,
    id: 'ocean-sample',
    number: 3,
    thread: 'ocean-sample',
    title: '调整潮汐图夜间标尺',
    step: '已对齐刻度间距，正在核对月相注释。',
    brief: { completed: 2, total: 4, focus: '核对月相注释', stage: '执行中' },
  }
  const rights = ['execute', 'interrupt', 'approve']
  const started = Date.now()
  const trustedUntil = started + 30 * 86400000
  let current = sky,
    desk = false,
    until = started + 2 * 3600000,
    revision = 1,
    pending = true,
    eligible = false
  const writes = []
  const ticket = () => revision.toString(16).padStart(32, '0')
  const job = {
    id: 'chart-job',
    thread: 'chart-thread',
    task: '',
    mode: 'new',
    mobile: true,
    title: '优化星图标注',
    prompt: '整理图层与导出文件',
    text: '预览已生成，等待确认后保存。',
    write: true,
    created: started - 120000,
    updated: started - 20000,
    caption: '',
    state: 'waiting',
    question: { id: 'chart-file', kind: 'file', title: '保存图例文件', detail: '更新星图预览中的星座图例。' },
  }
  const queue = {
    ...job,
    id: 'atlas-job',
    thread: '',
    title: '整理天区索引',
    prompt: '整理天区索引',
    text: '',
    state: 'queued',
    question: null,
  }
  const inbox = [
    {
      id: 'chart-item',
      source: 'control',
      task: '',
      project: sky,
      action: 'approve',
      kind: 'approval',
      created: job.updated,
    },
  ]
  function hub(local) {
    return {
      local,
      devices: [],
      setup: '',
      free: 8,
      temporaryProject: sky,
      temporaryUntil: until,
      serverTime: Date.now(),
      activeProject: current,
      activeTask: desk ? (current === sky ? source.id : wave.id) : '',
      inbox: pending ? inbox : [],
      readiness: {
        installed: true,
        listener: true,
        selectable: current !== sky || eligible,
        lockAccess: current !== sky || eligible,
        desktop: desk
          ? {
              state: 'ready',
              condition: 'locked',
              mobile: true,
              lockReady: true,
              capabilities: ['steer', 'suspend'],
            }
          : null,
      },
      projects: [source, wave].map((t) => {
        const granted = t.project !== sky || eligible
        const occupied = t.project === sky && pending
        const selectable = !local && granted && !occupied && current !== t.project
        return {
          project: t.project,
          rights,
          mode: t.project === sky ? 'temporary' : current === sea ? 'active' : 'trusted',
          until: t.project === sky ? until : current === sea ? started + 8 * 3600000 : trustedUntil,
          trustedUntil: t.project === sea ? trustedUntil : 0,
          trustedRights: t.project === sea ? rights : [],
          reason:
            !local && !granted
              ? '请在电脑开启执行、手机选任务与锁屏接管。'
              : occupied
                ? '此项目仍有控制任务或队列。'
                : '',
          tasks: [
            {
              task: t.id,
              state: 'running',
              current: desk && t.project === current,
              approval: false,
              selectable,
            },
          ],
          ticket: selectable ? ticket() : '',
        }
      }),
    }
  }
  function status(project, local) {
    const temp = project === sky,
      enabled = temp || current === sea,
      parked = temp && current !== sky
    const bound = desk && project === current
    const task = temp ? source : wave
    return {
      ...baseline,
      local,
      project,
      rights,
      enabled,
      parked,
      resumed: !temp && enabled,
      temporaryProject: sky,
      temporaryUntil: until,
      serverTime: Date.now(),
      until: temp ? until : enabled ? started + 8 * 3600000 : 0,
      channel: temp ? 'original-channel' : 'trusted-channel',
      rev: 'sample-' + revision,
      devices: [],
      device: '',
      trust: temp ? null : { project, id: 'remembered', rights, until: trustedUntil, device: '' },
      auto: temp
        ? null
        : {
            enabled: true,
            paused: false,
            state: bound ? 'ready' : 'resume',
            ticket: bound ? '' : 'unexpected',
            task: task.id,
          },
      pick: bound
        ? { phase: 'ready', target: task.id, tasks: [], ticket: '', fromProject: '', fromTask: '' }
        : null,
      jobs: temp && pending ? [job, queue] : [],
      inbox: temp && pending ? inbox : [],
      desktop: bound
        ? {
            state: 'ready',
            task: task.id,
            token: 'selection',
            mobile: true,
            selectable: true,
            supported: true,
            condition: 'locked',
            lockReady: true,
            lockAccess: true,
            capabilities: ['steer', 'suspend'],
          }
        : {
            state: 'off',
            task: '',
            token: '',
            mobile: false,
            supported: true,
            lockAccess: eligible,
            selectable: eligible,
            capabilities: [],
          },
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
      return route.fulfill({ response, json: { ...value, tasks: [wave, ...value.tasks] } })
    })
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: Number(pending), answer: 0, join: 0 },
          projects: [sky, sea].map((project) => ({
            project,
            hub: true,
            enabled: project === sky || current === sea,
            parked: project === sky && current !== sky,
            trusted: project === sea,
            automatic: project === sea,
            waiting: +(project === sky && pending),
            queued: +(project === sky && pending),
            running: +(current === project && desk),
            canExecute: project === sky,
            desktop: current === project && desk,
            paused: false,
            activeThread: '',
            rev: 'summary-' + revision,
          })),
        })
      if (op === 'hub') return send(hub(local))
      if (op === 'status') return send(status(fields.project, local))
      writes.push({ op, fields })
      if (!local && op === 'respond' && fields.project === sky && current === sea) {
        // The local jobs finish before the next refresh. There is no
        // switch offer while this project's own jobs still occupy it.
        pending = false
        revision++
        return send(status(sky, false))
      }
      if (local || op !== 'trust/switch') return route.abort()
      current = fields.project
      desk = true
      revision++
      return send(status(current, false))
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.kp-banner[data-state=current]').waitFor()
  }
  const choose = (t) => mobile.locator('.hb-card').filter({ hasText: t.title }).locator('.hb-entry')
  const review = sheet(mobile, '确认接管任务')
  const expected = (t) => ({
    op: 'trust/switch',
    fields: { project: t.project, task: t.id, ticket: ticket(), confirm: true },
  })
  const top = (page) => page.evaluate(() => window.scrollTo(0, 0))
  await pc.setViewportSize({ width: 1440, height: 960 })
  await mobile.setViewportSize({ width: 390, height: 930 })
  await setup(pc, true)
  await setup(mobile, false)
  await choose(wave).focus()
  await mobile.keyboard.press('Enter')
  await review
    .locator('.kp-note')
    .getByText(/保留原临时授权/)
    .waitFor()
  assert(!/原项目的本次手机控制将结束|切换后将结束/.test(await review.innerText()))
  // An altered original expiry must invalidate the open confirmation,
  // even when the target's short-lived ticket does not change.
  until += 60000
  await review.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(review, '确认接管').count(), 0)
  await mobile.keyboard.press('Escape')
  await choose(wave).click()
  await review.locator('.kp-note').waitFor()
  await check(mobile, 'keepconfirm270')
  assert.deepEqual(writes, [])
  const away = expected(wave)
  await button(review, '确认接管').click()
  await mobile.locator('.kp-banner[data-state=retained]').waitFor()
  await button(mobile, '追加指令').first().waitFor()
  await button(pc, '同步任务台').click()
  await pc.locator('.kp-banner[data-state=retained]').waitFor()
  await top(pc)
  await check(pc, 'keepwide270')
  await button(mobile, '全项目任务台').click()
  await choose(wave).waitFor()
  await mobile.setViewportSize({ width: 390, height: 1220 })
  await top(mobile)
  await check(mobile, 'keepmobile270')
  await button(mobile, '接管检查').click()
  await mobile.getByLabel('切换检查项目').selectOption(sky)
  await mobile.locator('.rd-access').getByText('临时授权至').waitFor()
  assert(!(await mobile.locator('.rd-window').innerText()).includes('已锁定'))
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 390, height: 1150 })
  await top(mobile)
  await check(mobile, 'keepcheck270')
  await button(mobile, '返回任务台').click()
  await button(mobile, '查看临时控制').click()
  await mobile.locator('.kp-banner[data-state=parked]').waitFor()
  await mobile.getByText(job.title, { exact: true }).first().waitFor()
  await mobile.getByText(queue.title, { exact: true }).first().waitFor()
  assert.equal(await button(mobile, '连接桌面任务').count(), 0)
  await mobile.setViewportSize({ width: 390, height: 1280 })
  await top(mobile)
  await check(mobile, 'keepcontrol270')
  for (const width of [320, 360, 430, 768]) {
    await mobile.setViewportSize({ width, height: 812 })
    await check(mobile)
  }
  await mobile.setViewportSize({ width: 390, height: 930 })
  await button(mobile, '去任务台选任务').click()
  await choose(source).waitFor()
  assert.equal(await mobile.getByLabel('筛选任务项目').inputValue(), sky)
  assert(!/接管/.test(await choose(source).innerText()))
  eligible = true
  revision++
  await button(mobile, '同步任务台').click()
  await mobile.getByText('此项目仍有控制任务或队列。', { exact: true }).first().waitFor()
  assert(!/接管/.test(await choose(source).innerText()))
  await choose(source).click()
  await mobile.locator('.kp-banner[data-state=parked]').waitFor()
  await button(mobile, '拒绝').click()
  assert.deepEqual(writes, [away])
  await button(mobile, '确认拒绝').click()
  await button(mobile, '拒绝').waitFor({ state: 'hidden' })
  const response = writes[1]
  assert.equal(response.op, 'respond')
  assert.equal(response.fields.channel, 'original-channel')
  assert.equal(response.fields.project, sky)
  assert.equal(response.fields.id, job.id)
  assert.equal(response.fields.request, job.question.id)
  assert.equal(response.fields.decision, 'decline')
  await button(mobile, '去任务台选任务').click()
  await button(mobile, '同步任务台').click()
  await choose(source).filter({ hasText: /接管/ }).press('Enter')
  await review
    .locator('.kp-note')
    .getByText(/沿用原临时授权/)
    .waitFor()
  await review.getByText(/原项目只结束本次桌面接管，长期信任保留/).waitFor()
  await check(mobile, 'keepreturn270')
  await mobile.setViewportSize({ width: 320, height: 720 })
  await check(mobile)
  assert.deepEqual(writes, [away, response])
  const back = expected(source)
  await button(review, '确认接管').click()
  await button(mobile, '追加指令').first().waitFor()
  assert.deepEqual(writes, [away, response, back])
  console.log(
    '✓ retained temporary controls, automatic boundary, expiry invalidation, queue and explicit round trip',
  )
}, 'control')

// Synthetic work groups. A retained project has a waiting job and two
// queued jobs. A different project is currently selected on the desktop.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea, hall] = ['星图工作室', '潮汐观测站', '微型博物馆'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const baseline = await call('control/status', { project: sky })
  const source = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const now = Date.now()
  const until = now + 3600000
  const rights = ['execute', 'approve', 'interrupt']
  const writes = []
  let sampledUntil = until
  let offline = false,
    revoked = false,
    legacy = false,
    empty = false,
    count = 2,
    state = 'waiting',
    pause = false
  const entry = {
    id: 'sample-work-approval',
    source: 'control',
    kind: 'approval',
    project: sky,
    task: source.id,
    action: 'approve',
    created: now - 30000,
  }
  const details = {
    id: 'original-job',
    mobile: true,
    state: 'waiting',
    mode: 'new',
    title: '确认导出预览图',
    prompt: '示例工作',
    task: source.id,
    thread: source.thread,
    write: true,
    text: '已完成预览，等待确认。',
    created: now - 100000,
    updated: entry.created,
    question: { id: 'review-chart', kind: 'file', title: '保存预览图', detail: '保存本轮星图标注。' },
  }
  function packet(local) {
    const projects = [sky, sea, ...(local ? [hall] : [])].filter((id) => !revoked || id !== sky)
    const activity = {
      mode: 'new',
      origin: 'control',
      state,
      mobile: true,
      task: source.id,
      created: details.created,
      updated: entry.created,
    }
    const rows = Array.from({ length: count }, (_, i) => ({
      mode: ['fork', 'resume', 'new'][i % 3],
      created: i === 3 ? 0 : now - 1000 * (20 - i),
      mobile: i % 2 === 0,
      // Unknown extra fields from another server version must not be rendered.
      title: 'private-title-sample',
      prompt: 'private-instruction-sample',
      directory: 'private-path-sample',
    }))
    return {
      local,
      devices: [],
      setup: '',
      free: 10,
      serverTime: Date.now(),
      temporaryProject: revoked ? '' : sky,
      temporaryUntil: revoked ? 0 : until,
      activeProject: sea,
      activeTask: '',
      inbox: !revoked && state === 'waiting' ? [entry] : [],
      readiness: { installed: true, listener: true, selectable: true, lockAccess: true, desktop: null },
      projects: projects.map((project) => ({
        project,
        rights,
        mode: project === sky ? 'temporary' : project === sea ? 'active' : 'available',
        until: project === sky ? until : project === sea ? until + 4 * 3600000 : 0,
        reason: project === sea ? '' : '此项目仍有控制任务或队列。',
        tasks:
          project === sky
            ? [{ task: source.id, state: 'running', current: false, approval: false, selectable: false }]
            : [],
        ticket: '',
      })),
      work: legacy
        ? undefined
        : empty
          ? []
          : [
              { project: sky, active: state ? activity : null, paused: pause, queue: rows },
              ...(local
                ? [
                    {
                      project: hall,
                      active: {
                        ...activity,
                        task: '',
                        state: 'running',
                        origin: 'background',
                        mode: 'attach',
                        mobile: false,
                      },
                      paused: true,
                      queue: [
                        { mode: 'new', mobile: false, created: now - 330000 },
                        { mode: 'resume', mobile: false, created: now - 80000 },
                      ],
                    },
                  ]
                : // Simulate a mismatched trusted desktop row to verify client-side scoping.
                  [
                    {
                      project: sea,
                      active: { ...activity, origin: 'terminal', mode: 'attach', mobile: false },
                      paused: true,
                      queue: [],
                    },
                  ]),
            ],
    }
  }
  async function start(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const fields = req.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: +(!revoked && state === 'waiting'), answer: 0, join: 0 },
          projects: revoked
            ? []
            : [
                {
                  project: sky,
                  enabled: true,
                  parked: true,
                  temporaryUntil: sampledUntil,
                  waiting: Number(state === 'waiting'),
                  running: Number(state === 'running'),
                  paused: pause,
                  queued: count,
                  canExecute: true,
                  activeThread: source.thread,
                },
              ],
        })
      if (op === 'hub') {
        assert.deepEqual(fields, {})
        return !local && offline ? route.abort() : send(packet(local))
      }
      if (op === 'status')
        return send({
          ...baseline,
          local,
          project: fields.project,
          serverTime: Date.now(),
          until,
          rights,
          parked: fields.project === sky,
          temporaryProject: sky,
          temporaryUntil: until,
          enabled: true,
          resumed: fields.project === sea,
          channel: 'retained-channel',
          devices: [],
          device: '',
          jobs: fields.project === sky ? [details] : [],
          inbox: fields.project === sky ? [entry] : [],
          trust:
            fields.project === sky ? null : { id: 'remembered', project: sea, rights, until, device: '' },
          desktop: null,
        })
      writes.push(op)
      return route.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await button(page, '执行与队列').waitFor()
  }
  const open = (page) => button(page, '执行与队列')
  const pane = (page) => page.locator('.wq-page')
  const change = () => button(mobile, '刷新执行与队列').click()
  const back = (page) => button(page, '返回任务台').click()
  const top = (page) => page.evaluate(() => window.scrollTo(0, 0))
  await pc.setViewportSize({ width: 1440, height: 940 })
  await mobile.setViewportSize({ width: 390, height: 988 })
  await start(pc, true)
  await start(mobile, false)
  await mobile
    .locator('.wq-summary')
    .filter({ hasText: /等待确认 · 排队 2/ })
    .waitFor()
  await check(mobile, 'workentry280')
  await pc.getByLabel('筛选任务项目').selectOption(sky)
  await open(pc).press('Enter')
  await pc.locator('.wq-project[data-state=running]').waitFor()
  assert.equal(await pc.locator('.wq-project').count(), 2)
  await pc.locator('.wq-page .ct-hero .ct-note').click()
  await check(pc, 'workwide280')
  const figures = () => pc.locator('.wq-metrics b').allTextContents()
  assert.deepEqual(await figures(), ['1', '1', '4', '1'])
  await pc.getByLabel('筛选执行项目').selectOption(hall)
  assert.equal(await pc.locator('.wq-project').count(), 1)
  await pc.locator('.wq-project[data-paused=true]').waitFor()
  await pc.getByText('仅统计所选项目 · 微型博物馆').waitFor()
  assert.deepEqual(await figures(), ['1', '0', '2', '1'])
  await pc.getByLabel('筛选执行项目').selectOption(sky)
  await pc.getByText('仅统计所选项目 · 星图工作室').waitFor()
  assert.deepEqual(await figures(), ['0', '1', '2', '0'])
  await pc.getByLabel('筛选执行项目').selectOption('')
  await pc.getByText('共 2 个项目 · 按项目内顺序排队').waitFor()
  assert.deepEqual(await figures(), ['1', '1', '4', '1'])
  await back(pc)
  assert.equal(await pc.getByLabel('筛选任务项目').inputValue(), sky)
  await mobile.locator('.wq-summary').click()
  await mobile.locator('.wq-project[data-state=waiting]').waitFor()
  assert.equal(await mobile.locator('.wq-project').count(), 1)
  assert.equal(await mobile.locator('.wq-row').count(), 2)
  assert(!/private-.+?-sample|潮汐观测站|微型博物馆/.test(await pane(mobile).innerText()))
  await top(mobile)
  await check(mobile, 'workphone280')
  await button(mobile, '查看待办').click()
  await mobile.locator('.ib-item').first().waitFor()
  assert.equal(await mobile.getByLabel('筛选待办项目').inputValue(), sky)
  await check(mobile, 'workinbox280')
  await button(mobile, '返回控制').click()
  await button(pane(mobile), '查看控制').click()
  await mobile.locator('.kp-banner[data-state=parked]').waitFor()
  await button(mobile, '核对并批准').waitFor()
  assert.deepEqual(writes, [])
  await button(mobile, '全项目任务台').click()
  await mobile.locator('.hb-member').filter({ hasText: '潮汐观测站' }).click()
  const summary = mobile.locator('.kp-status')
  await summary.filter({ hasText: /待确认 1 · 排队 2/ }).waitFor()
  sampledUntil++
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await summary.waitFor({ state: 'hidden' })
  sampledUntil = until
  await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  await summary.waitFor()
  await button(mobile, '全项目任务台').click()
  await open(mobile).click()
  state = 'running'
  pause = true
  count = 5
  await change()
  await mobile.locator('.wq-project[data-state=running][data-paused=true]').waitFor()
  assert.equal(await button(mobile, '查看待办').count(), 0)
  await mobile.locator('.wq-row').getByText('时间未知').waitFor()
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 390, height: 1120 })
  await top(mobile)
  await check(mobile, 'workqueue280')
  for (const width of [320, 360, 430, 768, 980]) {
    await mobile.setViewportSize({ width, height: 815 })
    await check(mobile)
  }
  await mobile.setViewportSize({ width: 390, height: 844 })
  await back(mobile)
  await mobile
    .locator('.wq-summary')
    .filter({ hasText: /执行中 · 排队 5 · 队列已暂停/ })
    .waitFor()
  await open(mobile).click()
  state = ''
  count = 0
  await change()
  await mobile.locator('.wq-project[data-state=idle][data-paused=true]').waitFor()
  assert.equal(await mobile.locator('.wq-row').count(), 0)
  offline = true
  await change()
  await mobile.getByText('暂时无法同步执行与队列').waitFor()
  assert.equal(await mobile.locator('.wq-project').count(), 0)
  await check(mobile, 'workoffline280')
  offline = false
  revoked = true
  await change()
  await mobile.getByText('当前没有可见的执行与队列').waitFor()
  assert(!(await pane(mobile).innerText()).includes('星图工作室'))
  await back(mobile)
  assert.equal(await open(mobile).count(), 0)
  revoked = false
  state = 'starting'
  await button(mobile, '同步任务台').click()
  await open(mobile).click()
  await mobile.locator('.wq-project[data-state=starting]').waitFor()
  state = 'stopping'
  await change()
  await mobile.locator('.wq-project[data-state=stopping]').waitFor()
  empty = true
  await change()
  await mobile.getByText('当前没有可见的执行与队列').waitFor()
  await back(mobile)
  assert.equal(await open(mobile).count(), 0)
  legacy = true
  await button(pc, '同步任务台').click()
  await open(pc).waitFor({ state: 'hidden' })
  assert.deepEqual(writes, [])
  console.log(
    '✓ work overview, temporary-only scope, ordered queue, inbox and manual controls, refresh, offline and expiry',
  )
}, 'control')

// Synthetic current task. No real desktop or window service is accessed.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map(
    (name) => board.projects.find((p) => p.name === name).id,
  )
  const baseline = await call('control/status', { project: sky })
  const task = board.tasks.find((t) => t.project === sky && t.state === 'running')
  const hours = 3600000
  const now = Date.now()
  const until = now + hours * 8
  const temporaryUntil = now + hours * 2
  const rights = ['execute', 'interrupt', 'approve']
  const standby = {
    ...task,
    id: 'sample-standby',
    number: 4,
    thread: 'sample-standby',
    title: '统一星图图例与天区标注',
  }
  const writes = []
  let state = 'ready',
    phase = 'ready',
    condition = 'locked',
    note = '',
    capabilities = ['steer', 'suspend'],
    revision = 1,
    approval,
    receipt
  const clock = () => ({ temporaryProject: sea, temporaryUntil, serverTime: Date.now() })
  function status(local) {
    return {
      ...baseline,
      ...clock(),
      local,
      rights,
      enabled: true,
      resumed: true,
      parked: false,
      until,
      project: sky,
      channel: 'sample-focus',
      rev: 'focus-' + revision,
      devices: [],
      device: '',
      jobs: [],
      log: [],
      trust: { project: sky, id: 'sample-durable', device: '', rights, until: now + hours * 24 * 30 },
      auto: null,
      pick: {
        phase,
        target: task.id,
        fromTask: task.id,
        fromProject: sky,
        ticket: local ? '' : 'same-project',
        tasks: local ? [] : [standby.id],
      },
      desktop: {
        state,
        condition,
        task: task.id,
        token: 'sample-window',
        mobile: true,
        supported: true,
        selectable: true,
        lockAccess: true,
        lockReady: state === 'ready' || state === 'paused',
        capabilities,
        note,
        approval,
        receipt,
      },
    }
  }
  async function start(page, local) {
    await page.route('**/api/board*', (route) =>
      route.fulfill({ json: { ...board, tasks: [standby, ...board.tasks] } }),
    )
    await page.route('**/api/control/**', (route) => {
      const req = route.request()
      const op = req.url().split('/api/control/')[1]
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: Number(!!approval), answer: 0, join: 0 },
          projects: [sky, sea].map((project) => ({
            project,
            hub: true,
            enabled: true,
            parked: project === sea,
            temporaryUntil: project === sea ? temporaryUntil : 0,
            trusted: project === sky,
            desktop: project === sky,
            waiting: 0,
            running: 1,
            queued: project === sea ? 2 : 0,
            activeThread: project === sky ? task.thread : '',
            canExecute: project === sea,
            rev: 'work-' + revision,
          })),
        })
      if (op === 'hub')
        return send({
          ...clock(),
          local,
          activeProject: sky,
          activeTask: task.id,
          inbox: [],
          devices: [],
          free: 10,
          setup: '',
          projects: [
            {
              project: sky,
              rights,
              mode: 'active',
              until,
              reason: '',
              tasks: [{ task: task.id, current: true, state: 'running', approval: false, selectable: false }],
              ticket: '',
            },
            {
              project: sea,
              rights,
              mode: 'temporary',
              until: temporaryUntil,
              reason: '此项目仍有控制任务或队列。',
              tasks: [],
              ticket: '',
            },
          ],
        })
      if (op === 'status') return send(status(local))
      writes.push(op)
      return route.abort()
    })
    await page.reload()
    if (local) await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
    else {
      await page.locator('.mobile-nav .command-nav').click()
      await page.locator('.hb-current').click()
    }
    await page.locator('.fc-grid .dt-card').waitFor()
    await page
      .locator('.kp-status')
      .filter({ hasText: /执行中 1 · 排队 2/ })
      .waitFor()
  }
  const top = (page) => page.evaluate(() => window.scrollTo(0, 0))
  const action = async (page, name) => {
    const target = button(page.locator('.dt-card'), name)
    await target.waitFor()
    await top(page)
    await page.evaluate(() => document.fonts.ready)
    assert(
      await target.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const bottom = document.querySelector('.mobile-nav')?.getBoundingClientRect().top || innerHeight
        return rect.height >= 40 && rect.top > 0 && rect.bottom <= Math.min(bottom, innerHeight)
      }),
      name + ' should be fully visible above navigation at ' + page.viewportSize().width,
    )
  }
  const refresh = async (next, ops, step = 'ready', why = '') => {
    state = next
    capabilities = ops
    phase = step
    note = why
    revision++
    await mobile.evaluate(() => window.dispatchEvent(new Event('online')))
  }
  await pc.setViewportSize({ width: 1440, height: 992 })
  await mobile.setViewportSize({ width: 390, height: 978 })
  await start(pc, true)
  await start(mobile, false)
  await action(pc, '追加指令')
  await check(pc, 'focuswide300')
  const card = mobile.locator('.dt-card')
  await card.locator('.fc-identity').getByText('星图工作室').waitFor()
  await card.getByText(task.title, { exact: true }).waitFor()
  await card.getByText('第 ' + task.number + ' 轮', { exact: true }).waitFor()
  await mobile.locator('.pk-switch').getByText('接管就绪').waitFor()
  assert.equal(await mobile.locator('.pk-steps').count(), 0)
  await button(mobile, '跨项目切换').waitFor()
  await button(mobile, '切换本项目任务').waitFor()
  await action(mobile, '追加指令')
  await check(mobile, 'focusphone300')
  for (const [width, height] of [
    [320, 680],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 990],
    [1024, 840],
  ]) {
    await mobile.setViewportSize({ width, height })
    await action(mobile, '追加指令')
    await action(mobile, '暂停任务')
    await check(mobile)
  }
  await mobile.setViewportSize({ width: 320, height: 680 })
  await button(card, '追加指令').press('Enter')
  await sheet(mobile, '追加指令').waitFor()
  await mobile.keyboard.press('Escape')
  await mobile.locator('.theme-btn').click()
  approval = { id: 'review-preview', detail: '保存星图预览和图例说明' }
  await refresh('ready', ['approve'])
  await card.getByText('等待审批').waitFor()
  await action(mobile, '核对并批准')
  await action(mobile, '拒绝本次')
  await check(mobile)
  await mobile.setViewportSize({ width: 390, height: 920 })
  await mobile.mouse.move(1, 1)
  await top(mobile)
  await check(mobile, 'focusapprove300')
  await button(card, '核对并批准').click()
  await mobile.getByRole('dialog').getByText(approval.detail).waitFor()
  assert.deepEqual(writes, [])
  await mobile.keyboard.press('Escape')
  approval = undefined
  await refresh('paused', ['recover'])
  await action(mobile, '恢复任务')
  await card.getByText(/同一对话开启下一轮/).waitFor()
  await check(mobile, 'focuspaused300')
  await mobile.locator('.theme-btn').click()
  await refresh('checking', [], 'locate')
  await mobile.getByText('正在定位原对话').waitFor()
  assert.equal(await card.count(), 0)
  await mobile.mouse.move(1, 1)
  await top(mobile)
  await check(mobile, 'focuscheck300')
  await refresh('blocked', [], 'manual', '电脑窗口仍有未发送的草稿。请在电脑保存草稿后再试。')
  await card.getByText(/未发送的草稿/).waitFor()
  await mobile.getByText('需要手动核对').waitFor()
  await top(mobile)
  await check(mobile, 'focusblocked300')
  assert.equal(await button(mobile, '追加指令').count(), 0)
  receipt = { state: 'pending', text: '正在核对送达状态，请勿重复提交。', created: Date.now() }
  await refresh('sending', [])
  await card.getByText('正在提交').waitFor()
  await card.getByText(/请勿重复提交/).waitFor()
  assert.equal(await mobile.getByText('接管就绪').count(), 0)
  assert.deepEqual(writes, [])
  console.log(
    '✓ current project, visible first-screen controls at 320 px, approval, paused, blocked, pending and manual switching',
  )
}, 'control')
