// No real device or grant. Supply local status with same-name phones and
// intercept every enable / disable to verify only the intended IDs are sent.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const sky = board.projects.find((p) => p.name === '星图工作室')
  const twin = { id: 'example-project', name: sky.name }
  const title = '同名 ' + (sky.id < twin.id ? 1 : 2) + ' · ' + sky.name
  const a = { id: 'sample-a', name: '星图手机', os: 'iOS', label: '星图手机 · 同名 1' }
  const b = { ...a, id: 'sample-b', label: '星图手机 · 同名 2' }
  const c = { id: 'sample-c', name: '画室平板', os: 'Android' }
  const name = b.label + ' · ' + b.os
  const devices = [a, b, c]
  const all = [sky, twin, ...board.projects.filter((p) => p !== sky)]
  let projects = all
  const mobile = await phone()
  await pc.route('**/api/board*', (route) => route.fulfill({ json: { ...board, projects } }))
  await pc.clock.install()
  await pc.reload()
  await pc.locator('.folders').getByTitle(title).click()
  await mobile.locator('.mobile-nav').getByText('项目', { exact: true }).click()
  await button(mobile, sky.name).click()

  async function check(width, shot = '') {
    await pc.setViewportSize({ width, height: width < 700 ? 844 : 992 })
    await inspect(pc)
    const over = await pc.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '.co-verify,.co-peer,.relay-rail,.relay-access,.relay-choice,.relay-review,.relay-dialog',
        ),
      )
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
        .map((e) => e.className),
    )
    assert.deepEqual(over, [])
    if (shot && process.env.ORBIT_PEER_SHOTS) {
      await pc.mouse.move(0, 0)
      await pc.evaluate(() => {
        document.activeElement?.blur()
        window.scrollTo(0, 0)
      })
      await sharp(await pc.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_PEER_SHOTS + '/' + shot + '941.webp')
    }
  }

  for (const kind of ['collab', 'relay']) {
    const relay = kind === 'relay'
    const type = relay ? '对话' : '协作'
    const path = '**/api/' + kind + '/'
    const writes = []
    const base = await call(kind + '/status', { project: sky.id })
    let data = { ...base, devices }
    const until = Date.now() + 120 * 60000
    let rev = 0
    await pc.route(path + '*', (route) => {
      const op = route.request().url().split('/').pop()
      if (op === 'summary') return route.fallback()
      if (op !== 'status') {
        const fields = route.request().postDataJSON()
        writes.push([op, fields])
        if (op === 'enable')
          data = { ...data, enabled: true, device: fields.device, until, remaining: relay ? 10 : 30 }
        else if (op === 'disable') data = { ...data, enabled: false, device: '', until: 0, remaining: 0 }
        else return route.abort()
      }
      return route.fulfill({ json: { ...data, rev: String(++rev), serverTime: Date.now() } })
    })
    // Changing the fixture's response and waiting for the real polling loop
    // tests a refresh while the review stays open, without clicking any tab.
    const sync = async (fields, next = all) => {
      projects = next
      data = { ...data, ...fields }
      const responses = Promise.all([
        pc.waitForResponse(path + 'status'),
        pc.waitForResponse('**/api/board*'),
      ])
      await pc.clock.fastForward(6300)
      await Promise.all((await responses).map((response) => response.finished()))
      await pc.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
    const tab = '[data-tab=' + kind + ']'
    await pc.locator(tab).click()
    await mobile.locator(tab).click()
    await mobile
      .locator(relay ? '.relay-closed' : '.co-access')
      .first()
      .waitFor()
    assert.equal(await mobile.getByLabel(type + '设备').count(), 0)
    const access = pc.locator(relay ? '.relay-access' : '.co-access').first()
    const picker = pc.getByLabel(type + '设备', { exact: true })
    const open = button(access, '开启手机' + type)
    const close = button(access, '关闭手机' + type)
    const confirm = button(pc, relay ? '确认开启' : '确认授权协作')
    const review = pc.locator(relay ? '.relay-review' : '.co-verify')
    const stale = access.getByRole('status').filter({ hasText: '重新选择' })
    const empty = async () => {
      assert.equal(await picker.inputValue(), '')
      assert.ok(await open.isDisabled())
      assert.equal(await review.count(), 0)
    }
    await picker.waitFor()
    await empty()
    assert.deepEqual((await picker.locator('option').allTextContents()).slice(1), [
      a.label + ' · iOS',
      name,
      '画室平板 · Android',
    ])
    if (!relay) {
      await sync({ devices: [b] })
      assert.equal(await picker.inputValue(), b.id)
      await open.click()
      await confirm.waitFor()
      await sync({ devices })
      await stale.waitFor()
      await empty()
      await pc.getByLabel('协作时长').selectOption('120')
    } else {
      await button(pc, '切换到夜间模式').click()
      await button(pc, '2 小时').click()
    }
    const long = { ...b, label: '观测中心星图远程预览平板'.repeat(3) + ' · 同名 2' }
    await sync({ devices: [a, long] })
    await picker.selectOption(b.id)
    const label = access.locator(relay ? '.relay-choice > span' : '.co-peer > span')
    await check(320)
    assert.equal(await label.textContent(), long.label + ' · iOS')
    assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
    await check(1440)
    await sync({ devices })
    await stale.waitFor()
    await empty()
    if (relay) await check(1440, 'relaypeer')
    const start = async () => {
      await picker.selectOption(b.id)
      await open.press('Enter')
      await confirm.waitFor()
      assert.ok((await review.innerText()).includes(title))
      assert.ok((await review.innerText()).includes(name))
    }
    for (const next of [
      [a, { ...b, name: '新名字' }],
      [a, { ...b, os: 'Android' }],
      [a, { ...b, label: '星图手机 · 同名 3' }],
      [a],
    ]) {
      await start()
      await sync({ devices: next })
      await stale.waitFor()
      await empty()
      await sync({ devices })
      await empty()
    }
    for (const next of [board.projects, [{ ...sky, name: '工作室新名' }, twin]]) {
      await start()
      await sync({}, next)
      await stale.waitFor()
      await sync({})
      await empty()
    }
    // The desk hides these tabs completely if its project disappears.
    await start()
    projects = all.filter((p) => p !== sky)
    await pc.clock.fastForward(4300)
    await pc.locator(tab).waitFor({ state: 'detached' })
    assert.equal(await review.count(), 0)
    projects = all
    await pc.clock.fastForward(4300)
    await picker.waitFor()
    await empty()
    if (relay) await button(pc, '2 小时').click()
    else await pc.getByLabel('协作时长').selectOption('120')
    await start()
    await sync({ devices: [c, b, a] }, [...all].reverse())
    assert.ok((await review.innerText()).includes(name))
    await check(1440, relay ? '' : 'collabpeer')
    await check(320)
    if (relay) await check(390, 'reviewnarrow')
    await check(1440)
    assert.deepEqual(writes, [])
    await confirm.click()
    await close.waitFor()
    assert.ok((await access.innerText()).includes(name))
    assert.equal(await stale.count(), 0)
    const fields = { project: sky.id, ...(relay && { page: 0 }) }
    assert.deepEqual(writes, [['enable', { ...fields, device: b.id, minutes: 120, confirm: true }]])

    if (relay) {
      const revoke = button(pc, '确认关闭')
      for (const change of [
        { until: until + 1 },
        { device: a.id },
        { channel: 'new-channel' },
        { devices: [a, c] },
        { devices: [a, { ...b, label: '星图手机 · 同名 3' }] },
      ]) {
        const before = data
        await close.click()
        await revoke.waitFor()
        await sync(change)
        await stale.waitFor()
        assert.equal(await revoke.count(), 0)
        await sync(before)
        assert.equal(await revoke.count(), 0)
      }
      await close.click()
      await sync({}, board.projects)
      await stale.waitFor()
      await sync({})
      assert.equal(await revoke.count(), 0)
      await close.click()
      await sync({ devices })
      assert.ok((await review.innerText()).includes(name))
      await revoke.click()
    } else await close.click()
    await open.waitFor()
    assert.deepEqual(writes.slice(1), [
      ['disable', { ...fields, expectedDevice: b.id, expectedUntil: until }],
    ])
    await empty()
  }
})
console.log('Peer labels, review expiry, active grant checks and mobile read-only views passed.')
