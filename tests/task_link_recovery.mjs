// Only the disposable loopback fixture. The mobile page starts signed out
// with the same fragment that an authorized phone would receive from a QR.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, call }) => {
  const board = await call('board')
  const task = board.tasks.find((t) => t.state === 'running')
  const normal = '#task=' + task.id
  const unknown = '#task=' + 'f'.repeat(24)
  const invalid = '#task=not-a-link%3Fprivate'
  const remote = await call('remote/info')
  const grant = await call('remote/approve', {
    device: remote.devices[0].id,
    account: remote.account,
    mode: 'device',
  })
  assert.match(grant.url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.ok(!grant.url.includes(':43127'))
  const mobile = await pc
    .context()
    .browser()
    .newPage({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
  const errors = [],
    writes = []
  mobile.on('pageerror', (error) => errors.push(error.message))
  mobile.setDefaultTimeout(12000)
  await mobile.route('**/*', (r) => (r.request().url().startsWith(grant.url) ? r.continue() : r.abort()))
  const hash = (page) => new URL(page.url()).hash
  async function check(page, width, height, name = '') {
    await page.setViewportSize({ width, height })
    await inspect(page)
    const metrics = await page.locator('.task-recovery').evaluate((el) => ({
      over: el.scrollWidth - el.clientWidth,
      out: el.getBoundingClientRect().bottom - innerHeight,
    }))
    assert.ok(metrics.over <= 2 && metrics.out <= 2, JSON.stringify(metrics))
    if (name && process.env.ORBIT_RECOVERY_SHOTS) {
      await page.mouse.move(0, 0)
      await page.evaluate(() => document.activeElement?.blur())
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_RECOVERY_SHOTS + '/' + name + '972.webp')
    }
  }
  for (const page of [mobile, pc]) {
    const phone = page === mobile
    const detail = page.getByRole('dialog', { name: '任务详情' })
    const dialog = page.locator('.task-recovery')
    const close = button(dialog, '返回看板')
    const retry = button(dialog, '重新同步')
    const attempts = []
    const rechecked = []
    const details = []
    let mode = 'real',
      hold
    const absent = {
      ...board,
      // A visual near-match is never a valid destination.
      tasks: board.tasks
        .filter((t) => t !== task)
        .map((t, i) => (i ? t : { ...t, title: task.title, number: task.number })),
    }
    await page.route('**/api/control/**', (r) => {
      if (r.request().url().endsWith('/summary')) return r.fallback()
      writes.push('control')
      return r.abort()
    })
    await page.route('**/api/task/*', (r) => {
      details.push(new URL(r.request().url()).pathname.split('/').pop())
      return r.fallback()
    })
    await page.route('**/api/board*', async (r) => {
      const req = r.request()
      assert.equal(req.method(), 'GET')
      assert.equal(req.headers()['x-orbit-view'], board.view)
      if (mode === 'real') {
        if (req.url().includes('?refresh=1')) rechecked.push(req.headers()['if-none-match'])
        return r.fallback()
      }
      if (req.url().includes('?refresh=1')) attempts.push(mode)
      if (mode === 'offline') return r.abort()
      if (mode === 'forbidden') return r.fulfill({ status: 403, json: { error: 'private' } })
      const data =
        mode === 'ready'
          ? board
          : mode === 'warning'
            ? { ...absent, warning: 'private' }
            : mode === 'empty'
              ? { ...absent, mode: 'missing', tasks: [] }
              : mode === 'changed'
                ? { ...board, view: 'new-view' }
                : absent
      if (hold) await hold
      return r.fulfill({ headers: { ETag: '"fixture-' + mode + '"' }, json: data })
    })
    const open = async (fragment, state = null) => {
      await page.evaluate(
        ([fragment, state]) => history.replaceState(state, '', location.pathname + fragment),
        [fragment, state],
      )
      await page.reload()
    }
    const expectRecovery = async (title) => {
      await dialog.getByText(title, { exact: true }).waitFor()
      assert.equal(await detail.count(), 0)
      const visible = await dialog.innerText()
      for (const value of [
        task.id,
        task.title,
        task.summary,
        normal,
        unknown,
        'private',
        '#task=',
        'http://',
        '不在本机',
      ]) {
        if (value) assert.ok(!visible.includes(value))
      }
      assert.doesNotMatch(await page.title(), /undefined|#task=|private/)
      assert.equal(await dialog.locator('a,img').count(), 0)
    }
    const expectDetail = async () => {
      await detail.locator('.detail-lead h2').getByText(task.title, { exact: true }).waitFor()
      await detail.locator('.live-update').waitFor()
      assert.equal(await dialog.count(), 0)
      assert.equal(hash(page), normal)
    }
    const expectClosed = async () => {
      await dialog.waitFor({ state: 'detached' })
      await detail.waitFor({ state: 'detached' })
      await page.waitForURL((url) => !url.hash)
    }
    if (phone) {
      await page.goto(grant.url + normal)
      await button(page, '进入任务看板').waitFor()
      assert.equal(await dialog.count(), 0)
      assert.equal(details.length, 0)
      await button(page, '进入任务看板').click()
      await expectDetail()
      await button(detail, '关闭任务详情').click()
      await expectClosed()
    }
    mode = 'absent'
    await open(normal)
    await expectRecovery('暂未找到这轮任务')
    mode = 'ready'
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expectDetail()
    await button(detail, '关闭任务详情').click()
    await expectClosed()
    await page.evaluate(() => localStorage.setItem('orbit.auto', 'false'))
    const before = details.length
    mode = 'absent'
    await open(normal)
    await expectRecovery('暂未找到这轮任务')
    await dialog.getByText('自动同步已暂停').waitFor()
    assert.equal(hash(page), normal)
    await check(page, phone ? 390 : 1440, phone ? 844 : 920, phone ? 'linkphone' : '')
    if (phone) {
      await check(page, 320, 585)
      await check(page, 706, 320)
      await check(page, 390, 844)
    }
    mode = 'warning'
    await retry.click()
    await expectRecovery('暂时无法读取任务记录')
    mode = 'empty'
    await retry.click()
    await expectRecovery('暂未找到 Codex 数据')
    mode = 'offline'
    await retry.click()
    await expectRecovery('暂时无法同步看板')
    mode = 'absent'
    await retry.click()
    await expectRecovery('暂未找到这轮任务')
    assert.equal(details.length, before)
    mode = 'ready'
    await retry.click()
    await expectDetail()
    assert.deepEqual(attempts, ['warning', 'empty', 'offline', 'absent', 'ready'])
    await button(detail, '关闭任务详情').click()
    await expectClosed()

    // On initial failure the phone has no cached board to fall back on.
    await button(page, '切换到夜间模式').click()
    mode = 'offline'
    await open(normal)
    await expectRecovery('暂时无法同步看板')
    if (!phone) await check(page, 1260, 800, 'linkoffline')
    mode = 'ready'
    await retry.click()
    await expectDetail()
    await button(detail, '关闭任务详情').click()
    await expectClosed()
    await open(invalid)
    await expectRecovery('任务链接格式有误')
    assert.equal(hash(page), '')
    assert.equal(await retry.count(), 0)
    if (phone) await check(page, 390, 844, 'linkinvalid')
    await close.click()
    await expectClosed()
    for (const fragment of ['#task=', normal + '-extra', '#task=' + 'A'.repeat(24)]) {
      await page.evaluate((v) => {
        location.hash = v
      }, fragment)
      await expectRecovery('任务链接格式有误')
      await page.keyboard.press('Escape')
      await expectClosed()
    }
    await page.evaluate((v) => {
      location.hash = v
    }, invalid)
    await expectRecovery('任务链接格式有误')
    await page.evaluate((v) => {
      location.hash = v
    }, invalid + 'again')
    await page.waitForURL((url) => !url.hash)
    await expectRecovery('任务链接格式有误')
    await page.goBack()
    await expectClosed()

    // Unknown links are dismissed in place even with stale history flags.
    mode = 'real'
    await open(unknown, { orbit: true })
    await expectRecovery('暂未找到这轮任务')
    await retry.click()
    await retry.waitFor()
    await expectRecovery('暂未找到这轮任务')
    assert.equal(rechecked.length, 1)
    assert.ok(rechecked[0])
    const length = await page.evaluate(() => history.length)
    await close.click()
    await expectClosed()
    assert.equal(await page.evaluate(() => history.length), length)
    assert.equal(await page.evaluate(() => history.state), null)
    assert.ok(!(await page.evaluate((id) => JSON.stringify(localStorage).includes(id), unknown.slice(6))))
    mode = 'absent'
    await open(normal)
    await expectRecovery('暂未找到这轮任务')
    let release
    mode = 'ready'
    hold = new Promise((resolve) => {
      release = resolve
    })
    const result = page.waitForResponse('**/api/board?refresh=1')
    await retry.click()
    assert.ok(await button(dialog, '正在同步').isDisabled())
    await close.click()
    await expectClosed()
    release()
    await result
    hold = undefined
    await inspect(page)
    await expectClosed()

    if (phone) {
      await page.evaluate((v) => {
        location.hash = v
      }, unknown)
      await expectRecovery('暂未找到这轮任务')
      await page.context().setOffline(true)
      await page.getByText('暂时连不上电脑', { exact: true }).waitFor()
      await expectClosed()
      await page.context().setOffline(false)
      await page.locator('.orbit-hero').waitFor()
      await expectClosed()
    }
    for (const failure of ['changed', 'forbidden']) {
      mode = 'absent'
      await open(normal)
      await expectRecovery('暂未找到这轮任务')
      mode = failure
      await retry.click()
      await expectClosed()
      mode = 'ready'
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.locator('.orbit-hero').waitFor()
      await expectClosed()
    }
    // Ordinary navigation still uses Back for in-app detail entries.
    await page.locator('.live-section').getByText(task.title, { exact: true }).first().click()
    await expectDetail()
    await page.goBack()
    await expectClosed()
    assert.ok(details.length > before)
    assert.ok(details.every((id) => id === task.id))
    await page.unrouteAll({ behavior: 'wait' })
  }
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
})
console.log('Task link recovery, exact routing, sign-in, retry, history and access changes passed.')
