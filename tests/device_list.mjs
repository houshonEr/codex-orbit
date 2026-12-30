// Synthetic loopback fixture. Never approve, revoke or look up a real peer.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture } from './studio110.mjs'

await fixture(async ({ pc: p }) => {
  const peer = (n, name, os, approved, online, other = {}) => ({
    id: String(n).padStart(24, '0'),
    name,
    os,
    approved,
    online,
    phone: ['iOS', 'Android', 'iPadOS'].includes(os),
    sessions: 0,
    ...(approved ? { mode: 'device' } : {}),
    ...other,
  })
  const a = peer(1, '采集手机', 'iOS', true, false, { lastUsed: Date.now() - 960000 })
  const b = peer(2, '采集手机', 'Android', false, true)
  const c = peer(3, '潮汐平板', 'iPadOS', true, true, {
    mode: 'chatgpt',
    lastUsed: Date.now() - 245000,
    sessions: 1,
  })
  const d = peer(4, 'Atlas-Book', 'Windows', false, true)
  const old = peer(5, '此前授权的设备', '暂时不可用', true, false, { unavailable: true })
  let devices = [a, b],
    account = 'synthetic-account'
  const writes = []
  let reads = 0
  const data = () => ({
    devices,
    account,
    state: 'ready',
    enabled: devices.some((x) => x.approved),
    approved: devices.filter((x) => x.approved).length,
  })
  await p.route('**/api/remote/**', (r) => {
    const request = r.request()
    const op = request.url().split('/api/remote/').at(-1)
    if (op === 'info' && request.method() === 'GET') reads++
    else {
      const fields = request.postDataJSON()
      writes.push({ op, fields })
      const item = devices.find((t) => t.id === fields.device)
      if (op === 'approve' && item) Object.assign(item, { approved: true, mode: fields.mode })
      else if (op === 'revoke' && item) devices = devices.filter((t) => t !== item)
      else return r.abort()
    }
    return r.fulfill({ json: data() })
  })
  const dialog = p.getByRole('dialog', { name: '手机访问' })
  const list = dialog.getByRole('region', { name: '我的设备' })
  const query = list.getByRole('textbox', { name: '搜索设备名称' })
  const state = list.getByRole('combobox', { name: '筛选设备状态' })
  const row = (name) => list.getByRole('group', { name, exact: true })
  const first = row('采集手机 · 同名 1'),
    second = row('采集手机 · 同名 2')
  const confirm = button(dialog, '确认撤销')
  const focused = async (el) => assert.ok(await el.evaluate((e) => e === document.activeElement), String(el))
  async function open() {
    await button(p, '手机访问').click()
    await list.waitFor()
  }
  async function poll() {
    const received = p.waitForResponse('**/api/remote/info')
    await p.clock.fastForward(6400)
    await (await received).finished()
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  async function inspect(label) {
    await p.evaluate(() => document.fonts.ready)
    const over = await dialog.evaluate((el) =>
      [document.documentElement, el, ...el.querySelectorAll('*')]
        .filter((n) => !(n instanceof HTMLInputElement) && n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
    assert.deepEqual(over, [], JSON.stringify(over))
    if (label && process.env.ORBIT_DEVICE_SHOTS) {
      await sharp(await dialog.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_DEVICE_SHOTS + '/device' + label + '730.webp')
    }
  }
  await p.clock.install()
  await p.setViewportSize({ width: 1400, height: 1180 })
  await open()
  await first.waitFor()
  assert.equal(await query.count(), 0)
  assert.match(await first.innerText(), /已授权[\s\S]*离线/)
  assert.match(await second.innerText(), /未授权[\s\S]*在线/)
  devices = []
  await poll()
  await list.getByText(/私网后会自动出现/).waitFor()
  devices = [c, b, a, d, old]
  await poll()
  await query.waitFor()
  await inspect('list')
  assert.deepEqual(await state.locator('option').allTextContents(), [
    '全部设备 · 5',
    '已授权 · 3',
    '未授权 · 2',
    '暂不可用 · 1',
  ])
  const before = reads
  await state.selectOption('approved')
  assert.equal(await list.locator('.device-item').count(), 3)
  await state.selectOption('pending')
  assert.equal(await list.locator('.device-item').count(), 2)
  await query.fill('ＡＴＬＡＳ')
  assert.equal(await list.locator('.device-item').count(), 1)
  await row(d.name).waitFor()
  await query.press('Escape')
  await focused(query)
  assert.equal(await query.inputValue(), '')
  await query.fill('Only-In-RAM')
  await list.getByText('没有符合条件的设备').waitFor()
  assert.equal(
    await p.evaluate(() =>
      [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
        .join(' ')
        .includes('Only-In-RAM'),
    ),
    false,
  )
  await button(list, '清除筛选').press('Enter')
  await focused(query)
  assert.equal(await state.inputValue(), 'all')
  assert.equal(reads, before)
  assert.deepEqual(writes, [])
  console.log(
    '✓ small list and empty states, approved vs online, name search, filter counts, no extra read or storage',
  )

  await query.fill('采集')
  await button(second, '授权').press('Enter')
  const back = button(dialog, '返回设备列表')
  await focused(back)
  await dialog.getByRole('heading', { name: '采集手机 · 同名 2' }).waitFor()
  await inspect('review')
  devices = [a, d, b, c, old]
  b.online = false
  await poll()
  await dialog
    .locator('.dv-change')
    .filter({ hasText: /Android · 离线/ })
    .waitFor()
  await back.press('Enter')
  await focused(button(second, '授权'))
  assert.equal(await query.inputValue(), '采集')
  await first.getByRole('button', { name: /修改/ }).press('Enter')
  a.mode = 'chatgpt'
  await poll()
  await list.getByText(/设备或授权已变化/).waitFor()
  assert.equal(await button(dialog, '保存验证方式').count(), 0)
  await button(second, '授权').press('Enter')
  devices = devices.filter((item) => item !== b)
  await poll()
  await list.waitFor()
  devices.unshift(b)
  await poll()
  assert.equal(await button(dialog, '确认授权').count(), 0)
  assert.deepEqual(writes, [])
  await button(second, '授权').press('Enter')
  await dialog.getByRole('button', { name: /同时验证 ChatGPT/ }).press('Enter')
  await button(dialog, '确认授权').press('Enter')
  await list.waitFor()
  await second.getByText('已授权', { exact: true }).waitFor()
  assert.deepEqual(writes.splice(0), [{ op: 'approve', fields: { device: b.id, account, mode: 'chatgpt' } }])
  console.log(
    '✓ duplicate names survive reorder, reachability only updates status, changed identity cancels review, exactly one approval',
  )

  await button(dialog, '关闭').click()
  await p.locator('.theme-btn').click()
  await open()
  assert.equal(await query.inputValue(), '')
  await p.setViewportSize({ width: 390, height: 910 })
  await state.selectOption('approved')
  await query.fill('采集')
  await inspect('night')
  await button(first, '撤销').press('Enter')
  await focused(button(dialog, '取消'))
  await dialog
    .locator('.dv-confirm')
    .filter({ hasText: /同名 1/ })
    .waitFor()
  await button(dialog, '取消').press('Enter')
  await focused(button(first, '撤销'))
  await button(second, '撤销').click()
  await query.fill('Atlas')
  await focused(query)
  assert.equal(await confirm.count(), 0)
  await button(list, '清除筛选').click()
  await state.selectOption('unavailable')
  await p.setViewportSize({ width: 320, height: 780 })
  await inspect('missing')
  const missing = row(old.name)
  assert.equal(await missing.getByRole('button').count(), 1)
  assert.doesNotMatch(await missing.innerText(), /在线|离线/)
  await button(missing, '撤销').press('Enter')
  await inspect()
  old.unavailable = false
  old.name = '已重新连接的平板'
  await poll()
  await list.getByText(/设备或授权已变化/).waitFor()
  assert.equal(await confirm.count(), 0)
  old.unavailable = true
  old.name = '此前授权的设备'
  await poll()
  await button(row(old.name), '撤销').click()
  await confirm.click()
  await list.getByText('没有符合条件的设备').waitFor()
  assert.deepEqual(writes.splice(0), [{ op: 'revoke', fields: { device: old.id, account } }])
  await button(list, '清除筛选').click()
  await button(dialog, '关闭全部外出访问').click()
  await confirm.waitFor()
  c.approved = false
  await poll()
  assert.equal(await confirm.count(), 0)
  await query.fill('采集')
  await button(first, '撤销').click()
  account = 'changed'
  await poll()
  assert.equal(await confirm.count(), 0)
  assert.equal(await query.inputValue(), '')
  d.name = 'Atlas-Notebook-With-A-Very-Long-Host-Name-123456789'
  devices.push(peer(6, '暂未接入', '未知', false, false, { unavailable: true }))
  await poll()
  await inspect()
  assert.equal(await row('暂未接入').getByRole('button').count(), 0)
  await button(row(d.name), '授权').click()
  await inspect()
  await back.click()
  assert.deepEqual(writes, [])
  console.log(
    '✓ stale and global revocation, filtered actions, changed account, unavailable rows, narrow keyboard layout and night mode',
  )
})
