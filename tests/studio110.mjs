// Synthetic, process-local Orbit instance. No collector points at the real Codex data directory.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'

export const button = (scope, name) => scope.getByRole('button', { name, exact: true })
export async function fixture(run, scenario = 'archive') {
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
  const name = ['control', 'journey'].includes(scenario) ? scenario : 'archive'
  const app = spawn(
    process.env.PYTHON || (existsSync(python) ? python : 'python'),
    ['-u', '-m', 'tests.' + name + '_fixture'],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
  const errors = []
  let browser
  try {
    const url = (await lines.next()).value
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
    assert.ok(!url.includes(':43127'))
    browser = await launchBrowser()
    async function open(base = url) {
      const mobile = base !== url
      assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/)
      assert.ok(!base.includes(':43127'))
      const p = await browser.newPage({
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        reducedMotion: 'reduce',
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 992 },
        hasTouch: mobile,
        isMobile: mobile,
      })
      p.on('pageerror', (err) => errors.push(err.message))
      p.setDefaultTimeout(15000)
      await p.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
      await p.goto(base)
      if (mobile) await button(p, '进入任务看板').click()
      await p.locator('.orbit-hero').waitFor()
      return p
    }
    const pc = await open()
    const info = await pc.request.get(url + 'api/info').then((r) => r.json())
    const headers = { 'X-Orbit': '1', 'X-Orbit-View': info.account.stamp }
    const call = async (name, data) => {
      const result = await pc.request.fetch(url + 'api/' + name, {
        headers,
        data,
        method: data ? 'POST' : 'GET',
      })
      assert.equal(result.status(), 200, name)
      return result.json()
    }
    const phone = async () => {
      const remote = await call('remote/info')
      const grant = await call('remote/approve', {
        device: remote.devices[0].id,
        account: remote.account,
        mode: 'device',
      })
      return open(grant.url)
    }
    const advance = async (cmd) => {
      app.stdin.write(cmd + '\n')
      assert.equal((await lines.next()).value, 'ok')
    }
    await run({ pc, phone, call, advance })
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    app.stdin.end('stop\n')
  }
}
export async function inspect(p, label = '', node = null) {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(180)
  const over = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.command-strip,.command-state,.dash-block,.home-content,.attention,.orbit-hero,.co-main,.co-workspace,.co-note,.co-access,.co-line,.co-buttons,.co-dialog,.co-body,.signal-options,.dash-option,.popup-body',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(over, [], label + ' ' + JSON.stringify(over))
  if (label && process.env.ORBIT_PROJECT_SHOTS === '1') {
    const directory = label.endsWith('130')
      ? '.local/v130'
      : label.endsWith('120')
        ? '.local/v120'
        : '.local/v110'
    await mkdir(directory, { recursive: true })
    const image = await (node || p).screenshot({ animations: 'disabled' })
    await sharp(image)
      .flatten({ background: '#f5f1e6' })
      .webp({ quality: 93 })
      .toFile(directory + '/' + label + '.webp')
  }
}
