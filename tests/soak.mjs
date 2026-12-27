// A real browser, synthetic sessions and an isolated loopback server. Never touch a real account.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'
import { setTimeout as wait } from 'node:timers/promises'

const minutes = Number(process.argv[2] || '2')
const period = Number(process.argv[3] || '30')
const history = Number(process.argv[4] || '0')
assert.ok(Number.isFinite(minutes) && minutes > 0 && minutes <= 360, 'Pass 0–360 minutes')
assert.ok(Number.isFinite(period) && period >= 8 && period <= 120, 'Pass a period of 8–120 seconds')
assert.ok(Number.isInteger(history) && history >= 0 && history <= 10000, 'Pass 0–10000 previous turns')
const win = process.platform === 'win32'
const venv = win ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python')
const app = spawn(python, ['-u', '-m', 'tests.linked_fixture', String(history)], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const origin = (await lines.next()).value
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+\/$/)
const change = async (input) => {
  app.stdin.write(input + '\n')
  assert.equal((await lines.next()).value, 'ok')
}
const browser = await chromium.launch({
  channel: process.env.ORBIT_BROWSER || (win ? 'msedge' : 'chrome'),
  headless: true,
  args: ['--no-proxy-server'],
})
const errors = []
const readings = []
const counts = { syncs: 0, losses: 0, denials: 0, renewals: 0, restores: 0, partial: 0, full: 0 }
const summary = async (page, session, done) => {
  const mem = await session.send('Runtime.getHeapUsage')
  const sorted = [...readings].sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      done,
      history,
      ...counts,
      p95: sorted[Math.floor(sorted.length * 0.95)],
      max: sorted.at(-1),
      heapMiB: Math.round(mem.usedSize / 1048576),
      elements: await page.locator('*').count(),
      errors: errors.length,
    }),
  )
}
const enter = async (phone) => {
  await phone.getByRole('button', { name: '进入任务看板', exact: true }).click()
  await phone.locator('.live-section .task').waitFor()
  assert.equal(await phone.locator('.account-btn').count(), 0)
}
const boot = async (url, mobile) => {
  const p = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 880 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => errors.push(e.name))
  p.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('data:')) errors.push('non-loopback URL')
  })
  await p.goto(url)
  return p
}
try {
  const pc = await boot(origin, false)
  await pc.locator('.live-section .task').waitFor()
  const info = await (await pc.request.get(origin + 'api/remote/info')).json()
  const response = await pc.request.post(origin + 'api/remote/approve', {
    headers: { 'X-Orbit': '1' },
    data: { device: info.devices[0].id, account: info.account, mode: 'device' },
  })
  const remote = (await response.json()).url
  assert.match(remote, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.notEqual(origin, remote)
  const phone = await boot(remote, true)
  phone.on('response', (response) => {
    if (response.url() !== remote + 'api/board' || response.status() !== 200) return
    if (response.headers()['x-orbit-delta'] === '1') counts.partial++
    else counts.full++
  })
  const session = await phone.context().newCDPSession(phone)
  await session.send('Network.enable')
  const setOffline = (offline) =>
    session.send('Network.emulateNetworkConditions', {
      offline,
      latency: 150,
      downloadThroughput: 360000,
      uploadThroughput: 180000,
      connectionType: 'cellular4g',
    })
  await setOffline(false)
  await enter(phone)
  const stop = Date.now() + minutes * 60000
  let i = 0
  while (Date.now() < stop) {
    const start = Date.now()
    const seq = String(++i).padStart(5, '0')
    await change('pulse-' + seq)
    await Promise.all(
      [pc, phone].map((p) => p.locator('.live-section .excerpt').filter({ hasText: seq }).waitFor()),
    )
    readings.push(Date.now() - start)
    counts.syncs++
    await phone.locator('.news-btn b').waitFor()
    await phone.locator('.news-btn').click()
    await phone.locator('.update-item.unread').first().click()
    await phone.locator('.live-update').filter({ hasText: seq }).waitFor()
    await phone.locator('.panel-bar .close').click()
    await phone.locator('dialog').waitFor({ state: 'detached' })
    await phone.locator('.news-btn b').waitFor({ state: 'detached' })
    if (i % 5 === 2) {
      await setOffline(true)
      assert.equal(
        await phone.evaluate(() =>
          fetch('/api/info', { cache: 'no-store' }).then(
            () => true,
            () => false,
          ),
        ),
        false,
        'Network failure was not simulated',
      )
      await phone.locator('.task').first().waitFor({ state: 'detached' })
      await setOffline(false)
      await phone.locator('.live-section .task').waitFor()
      counts.losses++
    } else if (i % 7 === 3) {
      await change('untrusted')
      await phone.getByText('此设备的访问权限已失效').waitFor()
      assert.equal(await phone.locator('.task').count(), 0)
      await change('trusted')
      await phone.getByRole('button', { name: '重新连接' }).click()
      await phone.locator('.live-section .task').waitFor()
      counts.denials++
    } else if (i % 9 === 4) {
      await change('expire')
      await enter(phone)
      counts.renewals++
    } else if (i % 4 === 1) {
      await phone.reload()
      await phone.locator('.live-section .task').waitFor()
      counts.restores++
    }
    for (const page of [phone, pc]) {
      assert.equal(await page.locator('.task').count(), 1 + Math.min(6, history + 1))
      assert.equal(Number(await page.locator('.counters button:nth-child(2) b').innerText()), history + 1)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    assert.ok(!/移动端进度样本|example\.test/.test(await phone.evaluate(() => JSON.stringify(localStorage))))
    assert.deepEqual(errors, [])
    await summary(phone, session, false)
    const pause = Math.min(stop - Date.now(), period * 1000 + start - Date.now())
    if (pause > 0) await wait(pause)
  }
  await change('finish')
  await phone.locator('.live-section .task').waitFor({ state: 'detached' })
  await phone.locator('.news-btn b').waitFor()
  await phone.locator('.news-btn').click()
  await phone.locator('.update-item.unread .news-kind.done').waitFor()
  await phone.locator('.update-item.unread').first().click()
  await phone.locator('.reply').filter({ hasText: '验证完成' }).waitFor()
  assert.ok(counts.partial > 0, 'Expected at least one real delta received by the phone')
  await change('bob')
  await phone.locator('dialog').waitFor({ state: 'detached' })
  await phone.locator('.task').first().waitFor({ state: 'detached' })
  await pc.getByText('图像实验室', { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  await summary(phone, session, true)
} finally {
  app.stdin.end('stop\n')
  await browser.close()
  if (app.exitCode === null) await new Promise((done) => app.once('exit', done))
}
