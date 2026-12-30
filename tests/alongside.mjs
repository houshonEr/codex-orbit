// Local status snapshots for two independent grants. All actions stay in this fixture.
import assert from 'node:assert/strict'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc: page, call }) => {
  const board = await call('board')
  const target = board.projects.find((p) => p.name === '微型博物馆')
  const source = board.projects.find((p) => p.name === '星图工作室')
  const base = await call('control/status', { project: target.id })
  const phones = [
    { id: 'approved-phone', name: '随行手机', os: 'iOS' },
    { id: 'different-phone', name: '另一台设备', os: 'Android' },
  ]
  const until = Date.now() + 3600000
  let expires = Date.now() + 120000
  let ticket = 'a'.repeat(32)
  let active
  let missing = false
  let now = Date.now()
  const writes = []
  const status = (project) => {
    const focus = project === source.id
    const added = project === target.id && !!active
    const enabled = focus || added
    now = Date.now()
    return {
      ...base,
      local: true,
      project,
      serverTime: now,
      channel: focus ? 'primary' : 'ordinary',
      devices: phones,
      enabled,
      device: enabled ? phones[0].id : '',
      rights: enabled ? (added ? active.rights : ['execute']) : [],
      resumed: focus,
      parked: added,
      trust: focus ? { id: 'trust', project, until, rights: ['execute'], device: phones[0].id } : null,
      until: added ? active.until : focus ? until : 0,
      other: !enabled ? source.id : '',
      temporaryProject: active ? target.id : '',
      temporaryUntil: active ? active.until : 0,
      alongside:
        !active && !missing && project === target.id
          ? { project: source.id, device: phones[0].id, ticket, expires, until }
          : null,
    }
  }
  await page.route('**/api/control/**', (r) => {
    const request = r.request(),
      op = request.url().split('/api/control/')[1],
      input = request.postDataJSON()
    const reply = (json) => r.fulfill({ json })
    if (op === 'summary')
      return reply({
        hub: true,
        projects: [source, target].map((p) => ({
          project: p.id,
          enabled: p === source || !!active,
          trusted: p === source,
          parked: p === target && !!active,
          desktop: p === source,
          waiting: 0,
          queued: 0,
          running: 0,
          rev: active ? 'added' : 'one',
        })),
      })
    if (op === 'status') return reply(status(input.project))
    writes.push({ op, input })
    if (op !== 'enable/alongside') return r.abort()
    active = input
    return reply(status(target.id))
  })
  await page.reload()
  await page.locator('.main-nav').getByText('远程控制', { exact: true }).click()
  const picker = page.locator('.ct-toolbar select').first()
  await picker.selectOption(target.id)
  const card = page.locator('.ct-pass .ag-panel')
  const start = button(page, '另开临时控制')
  const sheet = page.getByRole('dialog', { name: '手机控制授权' })
  const next = button(sheet, '核对权限')
  const confirm = button(sheet, '确认另开临时控制')
  const shot = async (name, node = page) => {
    await inspect(page)
    const overflow = await page
      .locator('.ag-panel,.ag-origin,.ag-deadline,.ag-until,.ct-sheet .popup-body')
      .evaluateAll((nodes) => nodes.some((e) => e.scrollWidth > e.clientWidth + 2))
    assert.equal(overflow, false)
    if (process.env.ORBIT_ALONGSIDE_SHOTS) {
      if (node === sheet) await sheet.locator('.popup-body').evaluate((e) => (e.scrollTop = 0))
      await node.screenshot({
        animations: 'disabled',
        path: process.env.ORBIT_ALONGSIDE_SHOTS + '/' + name + '.png',
      })
    }
  }
  const configure = async () => {
    await start.click()
    const phone = sheet.getByLabel('控制设备')
    assert.equal(await phone.isDisabled(), true)
    assert.equal(await phone.inputValue(), phones[0].id)
    assert.equal(await phone.locator('option').filter({ hasText: '另一台设备' }).count(), 0)
    assert.equal(await next.isDisabled(), true)
    await sheet.getByLabel('控制时长').selectOption('120')
    await sheet.getByLabel('操作审批').check()
    await next.click()
    await confirm.waitFor()
    assert.match(await sheet.innerText(), /微型博物馆 · 临时授权至/)
    assert.match(await sheet.innerText(), /原授权至/)
    assert.equal(await sheet.innerText().then((s) => s.includes(ticket)), false)
  }
  await start.waitFor()
  assert.match(await card.innerText(), /星图工作室/)
  await page.setViewportSize({ width: 1440, height: 1040 })
  await start.scrollIntoViewIfNeeded()
  await shot('wide')
  await configure()
  await shot('review', sheet)
  await button(sheet, '返回修改').click()
  await shot('choose', sheet)
  await next.click()
  ticket = 'b'.repeat(32)
  await sheet.getByText(/原确认已失效/).waitFor()
  assert.equal(await confirm.count(), 0)
  await shot('stale', sheet)
  await button(sheet, '返回控制').click()
  await page.setViewportSize({ width: 320, height: 750 })
  await configure()
  await shot('narrow', sheet)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await sheet.getByText(/原确认已失效/).waitFor()
  assert.equal(await confirm.count(), 0)
  await button(sheet, '返回控制').click()
  await page.setViewportSize({ width: 390, height: 944 })
  await configure()
  missing = true
  await sheet.getByText(/原确认已失效/).waitFor()
  await button(sheet, '返回控制').click()
  await button(page, '前往已授权项目').waitFor()
  await page.setViewportSize({ width: 1280, height: 960 })
  await button(page, '手机授权').click()
  await button(sheet, '前往已授权项目').waitFor()
  assert.equal(await next.count(), 0)
  await button(sheet, '取消').click()
  await page.setViewportSize({ width: 390, height: 944 })
  await page.locator('.theme-btn').click()
  missing = false
  expires = Date.now() + 120000
  await configure()
  await shot('night', sheet)
  assert.deepEqual(writes, [])
  const before = now
  await confirm.click()
  await sheet.waitFor({ state: 'detached' })
  await page.locator('.ct-pass .ct-state').getByText('临时控制已保留').waitFor()
  assert.equal(writes.length, 1)
  const stamped = writes[0].input.until
  assert.ok(stamped > before + 119 * 60000 && stamped <= Date.now() + 120 * 60000)
  assert.deepEqual(writes, [
    {
      op: 'enable/alongside',
      input: {
        project: target.id,
        device: phones[0].id,
        focus: source.id,
        focusUntil: until,
        ticket,
        minutes: 120,
        rights: ['approve'],
        until: stamped,
        confirm: true,
      },
    },
  ])
  await picker.selectOption(source.id)
  await page.locator('.ct-pass .ct-state').getByText('仅桌面接管').waitFor()
  assert.equal(writes.length, 1)
  console.log(
    '✓ desktop keeps the original grant, one explicit request for the same phone, hidden, stale and missing offer, 320–1440 px',
  )
}, 'control')
