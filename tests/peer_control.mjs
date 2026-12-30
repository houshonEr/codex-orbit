// Two approved phones share a name and OS. The computer numbered a third,
// unapproved peer between them before producing this synthetic PC inventory.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc: page, call }) => {
  const { projects } = await call('board')
  const host = projects.find((p) => p.name === '星图工作室')
  const [museum, sea] = ['微型博物馆', '潮汐观测站'].map((name) => projects.find((p) => p.name === name))
  const base = await call('control/status', { project: host.id })
  const a = { id: 'a'.repeat(24), name: '星图手机', label: '星图手机 · 同名 1', os: 'iOS' }
  const b = { ...a, id: 'b'.repeat(24), label: '星图手机 · 同名 3' }
  const changed = { ...b, label: '星图手机 · 同名 2' }
  const renamed = { id: b.id, name: b.label, os: b.os } // Same caption, different raw name.
  const writes = []
  const until = Date.now() + 3600000
  let devices = [a, b],
    enabled = false,
    allowed = false,
    offer = null,
    revision = 0
  const status = (project) => ({
    ...base,
    local: true,
    project,
    devices,
    serverTime: Date.now(),
    rev: String(revision),
    channel: 'demo',
    other: offer?.project ?? '',
    alongside: offer,
    enabled,
    rights: enabled ? ['execute'] : [],
    device: enabled ? b.id : '',
    until: enabled ? until : 0,
    desktop: {
      ...base.desktop,
      supported: true,
      state: 'off',
      capabilities: [],
      task: '',
      selectable: allowed,
      lockAccess: allowed,
    },
    live: { ...base.live, nativeAllowed: false },
  })
  const rules = [museum, sea].map(({ id }, i) => ({
    project: id,
    device: i ? a.id : b.id,
    rights: ['execute', 'interrupt'],
    until: until + 86400000,
    temporary: false,
    active: false,
    automatic: false,
    paused: false,
    canRenew: true,
  }))
  const hub = () => ({
    local: true,
    serverTime: Date.now(),
    activeProject: '',
    activeTask: '',
    devices,
    setup: 's'.repeat(32),
    free: 8,
    management: { ticket: 'm'.repeat(32), rules },
    projects: projects.map(({ id: project }) => {
      const r = rules.find((r) => r.project === project)
      return {
        project,
        mode: r ? 'trusted' : 'available',
        rights: r?.rights ?? [],
        until: r?.until ?? 0,
        reason: '',
        tasks: [],
        ticket: '',
      }
    }),
  })
  await page.route('**/api/control/**', (r) => {
    const op = r.request().url().split('/api/control/')[1]
    const fields = r.request().postDataJSON()
    const reply = (json) => r.fulfill({ json, headers: { 'x-fixture-rev': String(revision) } })
    if (op === 'summary')
      return reply({
        hub: true,
        projects: [{ project: host.id, enabled, waiting: 0, queued: 0, running: 0, rev: String(revision) }],
      })
    if (op === 'status') return reply(status(fields.project))
    if (op === 'hub') return reply(hub())
    writes.push({ op, fields })
    if (op !== 'enable') return r.abort()
    enabled = true
    return reply(status(fields.project))
  })
  await page.clock.install()
  const poll = async (phones, op = 'status') => {
    devices = phones
    revision++
    const done = page.waitForResponse(
      (r) => r.url().endsWith('/api/control/' + op) && r.headers()['x-fixture-rev'] === String(revision),
    )
    await page.clock.fastForward(5100)
    await done
    await page.waitForTimeout(140)
  }
  const sheet = page.getByRole('dialog')
  const shot = async (name, element = sheet) => {
    await inspect(page)
    const rendered = await element.innerText()
    assert.ok(rendered.includes(b.label))
    assert.doesNotMatch(rendered, /[a-f0-9]{24}|同名 2/u)
    if (name && process.env.ORBIT_PEER_SHOTS)
      await sharp(await element.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_PEER_SHOTS + '/' + name + '951.webp')
  }
  await page.reload()
  await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
  const picker = page.getByLabel('切换控制项目')
  if ((await picker.inputValue()) !== host.id) await picker.selectOption(host.id)
  const choose = sheet.getByLabel('控制设备')
  const verify = button(sheet, '核对权限'),
    confirm = button(sheet, '确认授权')
  const select = async () => {
    await button(page, '手机授权').click()
    assert.equal(await choose.inputValue(), '')
    assert.equal(await verify.isDisabled(), true)
    assert.deepEqual(
      (await choose.locator('option').allTextContents()).slice(1).sort(),
      [a, b].map((d) => d.label + ' · ' + d.os),
    )
    await choose.selectOption({ label: b.label + ' · iOS' })
    assert.equal(await choose.inputValue(), b.id)
  }
  await select()
  await poll([b, a])
  assert.equal(await choose.inputValue(), b.id)
  await verify.press('Enter')
  await confirm.waitFor()
  await shot('controlpeer')
  await poll([a, b])
  assert.equal(await confirm.isEnabled(), true)
  await poll([a, changed])
  await sheet.getByText(/原确认已失效/).waitFor()
  await poll([a, b])
  assert.equal(await confirm.count(), 0)
  await button(sheet, '返回控制').click()
  await select()
  await poll([a])
  await sheet.getByText(/原确认已失效/).waitFor()
  assert.equal(await verify.count(), 0)
  await button(sheet, '返回控制').click()
  await poll([a, b])
  await select()
  await verify.click()
  await page.setViewportSize({ width: 320, height: 760 })
  await shot()
  assert.deepEqual(writes, [])
  await confirm.click()
  await sheet.waitFor({ state: 'detached' })
  const accepted = [
    {
      op: 'enable',
      fields: { project: host.id, device: b.id, minutes: 30, rights: ['execute'], confirm: true },
    },
  ]
  assert.deepEqual(writes, accepted)
  await page.setViewportSize({ width: 1320, height: 980 })
  await page.locator('.ct-pass').getByText(b.label, { exact: true }).waitFor()
  async function expire(title, submit, phones, image) {
    await button(page, title).click()
    const action = button(sheet, submit)
    await action.waitFor()
    await shot(image)
    await poll([b, a])
    assert.equal(await action.isEnabled(), true)
    await poll(phones)
    await sheet.getByRole('alert').filter({ hasText: /变化/ }).waitFor()
    await poll([a, b])
    assert.equal(await action.count(), 0)
    await button(sheet, title === '管理授权' ? '返回控制' : '返回').click()
    assert.deepEqual(writes, accepted)
  }
  await expire('管理授权', '关闭手机控制', [a, renamed])
  await expire('允许锁屏接管', '确认允许锁屏接管', [a, changed], 'lockpeer')
  await expire('允许手机选任务', '确认允许选任务', [a])
  await expire('允许手机留言', '确认允许留言', [a, renamed])
  await expire('连接桌面任务', '确认连接', [a, { ...b, os: 'Android' }])
  allowed = true
  await poll([a, b])
  await expire('信任此手机', '确认信任', [a, changed])
  await expire('信任此手机', '确认信任', [a])

  // An additional temporary grant has a fixed device. Keep the offer
  // unchanged to prove a label change alone invalidates the PC review.
  enabled = false
  allowed = false
  offer = { project: museum.id, device: b.id, until, ticket: 'd'.repeat(32), expires: Date.now() + 120000 }
  await poll([a, b])
  await button(page, '另开临时控制').click()
  assert.equal(await choose.isDisabled(), true)
  assert.equal(await choose.inputValue(), b.id)
  assert.deepEqual((await choose.locator('option').allTextContents()).slice(1), [b.label + ' · iOS'])
  await sheet.getByLabel('操作审批').check()
  await verify.click()
  const alongside = button(sheet, '确认另开临时控制')
  await alongside.waitFor()
  await poll([b, a])
  assert.equal(await alongside.isEnabled(), true)
  await poll([a, changed])
  await sheet.getByText(/原确认已失效/).waitFor()
  await poll([a, b])
  assert.equal(await alongside.count(), 0)
  await button(sheet, '返回控制').click()
  offer = null
  await poll([a, b])
  // Hub reviews must use the same sparse numbers. Reordering is harmless.
  await button(page, '全项目任务台').click()
  await button(page, '批量信任项目').click()
  const phone = sheet.getByLabel('选择已批准的手机')
  await phone.selectOption({ label: b.label + ' · iOS' })
  await sheet.locator('.bp-list input').first().check()
  await sheet.getByLabel(/执行 · 必选/).check()
  await button(sheet, '核对设置').click()
  const batch = button(sheet, '确认批量信任')
  await batch.waitFor()
  await shot()
  await poll([b, a], 'hub')
  assert.equal(await batch.isEnabled(), true)
  await poll([a, changed], 'hub')
  await sheet.getByRole('alert').waitFor()
  await poll([a, b], 'hub')
  assert.equal(await batch.isDisabled(), true)
  await button(sheet, '返回修改').click()
  assert.equal(await phone.inputValue(), '')
  await button(sheet, '取消').click()
  await button(page, '管理信任').click()
  const list = page.locator('.tm-page')
  await list.getByLabel('选择 ' + museum.name).check()
  await shot('trustpeer', list)
  await button(list, '核对变更').click()
  const renew = button(sheet, '确认续期')
  await renew.waitFor()
  await shot()
  await poll([b, a], 'hub')
  assert.equal(await renew.isEnabled(), true)
  await poll([a, renamed], 'hub')
  await sheet.getByRole('alert').waitFor()
  await poll([a, b], 'hub')
  assert.equal(await renew.count(), 0)
  await button(sheet, '返回').click()
  await poll([a, { ...b, label: '192.0.2.1' }], 'hub')
  assert.doesNotMatch(await list.innerText(), /192\.0\.2\.1|[a-f0-9]{24}/u)
  assert.deepEqual(writes, accepted)
  console.log(
    '✓ stable device ordinals across access, desktop, message, trust and batch reviews; one explicit simulated grant',
  )
}, 'control')
