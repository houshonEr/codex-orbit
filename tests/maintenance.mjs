// Run only against a disposable, synthetic account. Keep update checks off the network.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'

const venv = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const app = spawn(
  process.env.PYTHON || (existsSync(venv) ? venv : 'python'),
  ['-u', '-m', 'tests.archive_fixture'],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
)
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const errors = []
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (p) => p.getByRole('dialog', { name: '维护中心' })
const release = 'https://github.com/houshonEr/codex-orbit/releases'
let browser
let updates = 0
let restores = 0

async function inspect(p, label = '') {
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(120)
  const overflow = await p.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('.maintenance-popup,.maintenance-popup *')]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.tagName, el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(overflow, [], label + ' overflow ' + JSON.stringify(overflow))
  if (label && process.env.ORBIT_PROJECT_SHOTS === '1') {
    await mkdir('.local/v100', { recursive: true })
    const crop = await dialog(p).screenshot({ animations: 'disabled' })
    await sharp(crop)
      .webp({ quality: 94 })
      .toFile('.local/v100/' + label + '.webp')
  }
}

async function open(url, phone = false) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.ok(!url.includes(':43127'))
  const p = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 990 },
    hasTouch: phone,
    isMobile: phone,
  })
  p.setDefaultTimeout(14000)
  p.on('pageerror', (err) => errors.push(err.message))
  await p.route('**/*', async (route) => {
    const href = route.request().url()
    if (!href.startsWith(url)) {
      errors.push('unexpected external request')
      return route.abort()
    }
    if (href === url + 'api/maintenance/update') {
      updates++
      return updates === 1
        ? route.fulfill({ status: 503, json: { error: '模拟网络中断' } })
        : route.fulfill({ json: { version: updates === 2 ? '1.2.3' : '1.0.0', newer: updates === 2 } })
    }
    if (href === url + 'api/maintenance/restore') restores++
    if (href === url + 'api/maintenance/info') {
      const response = await route.fetch()
      const json = await response.json()
      return route.fulfill({ response, json: { ...json, free: 120 * 1024 ** 3 } })
    }
    return route.continue()
  })
  await p.goto(url + '#maintenance')
  if (phone) await button(p, '进入任务看板').click()
  await p.locator('.activity-panel').waitFor()
  return p
}

async function center(p) {
  await button(p, '同步设置').click()
  await p.getByRole('button', { name: /维护中心/ }).click()
  await button(dialog(p), '开始自检').waitFor()
}

async function status(p) {
  const d = dialog(p)
  await button(d, '开始自检').click()
  await d.getByText(/自检通过/).waitFor()
  assert.equal(updates, 0)
  await inspect(p, 'maintenance')
  await button(d, '检查更新').click()
  await d.getByText('模拟网络中断').waitFor()
  assert.equal(await d.getByRole('link', { name: 'GitHub 发布页' }).getAttribute('href'), release + '/latest')
  await button(d, '检查更新').click()
  const latest = d.getByRole('link', { name: /下载 Windows/ })
  assert.equal(
    await latest.getAttribute('href'),
    release + '/download/v1.2.3/Codex-Orbit-1.2.3-windows-x64.zip',
  )
  assert.equal(updates, 2)
  await button(d, '检查更新').click()
  await d.getByText(/无需更新/).waitFor()
  assert.equal(await latest.count(), 0)
  await d.getByText('如何安装更新').click()
  await d.getByText(/OrbitSetup\.exe/).waitFor()
  await inspect(p)
}

async function backup(p) {
  const d = dialog(p)
  await button(d, '私有备份').click()
  await d.getByText(/ZIP 未加密/).waitFor()
  await button(d, '创建私有备份').click()
  const link = d.getByRole('link', { name: '下载私有备份' })
  await link.waitFor()
  await inspect(p, 'backup')
  const [download] = await Promise.all([p.waitForEvent('download'), link.click()])
  assert.equal(await download.failure(), null)
  assert.match(download.suggestedFilename(), /\.zip$/)
  const bytes = await readFile(await download.path())
  assert.equal(bytes.subarray(0, 2).toString(), 'PK')
  await button(d, '清除临时文件').click()
  await button(d, '创建私有备份').waitFor()
  return { name: 'orbit.zip', mimeType: 'application/zip', buffer: bytes }
}

async function restore(p, zip) {
  const d = dialog(p)
  await button(d, '合并恢复').click()
  const picker = d.getByLabel('选择私有备份')
  await picker.setInputFiles({ ...zip, buffer: Buffer.from('invalid archive') })
  await d.getByRole('alert').waitFor()
  await picker.setInputFiles(zip)
  const plan = d.getByRole('table', { name: '合并计划' })
  await plan.waitFor()
  assert.match(await plan.getByRole('row', { name: /里程碑/ }).innerText(), /\+1/)
  assert.match(await plan.getByRole('row', { name: /快照版本/ }).innerText(), /\+1/)
  await inspect(p, 'restore')
  const apply = button(d, '确认恢复')
  assert.ok(await apply.isDisabled())
  await d.getByRole('checkbox').check()
  await button(d, '取消预检').click()
  await picker.setInputFiles(zip)
  await plan.waitFor()
  assert.equal(restores, 0)
  assert.ok(await apply.isDisabled())
  await d.getByRole('checkbox').check()
  await apply.click()
  await d.getByRole('table', { name: '恢复结果' }).waitFor()
  assert.equal(restores, 1)
  await inspect(p)
  await button(d, '返回看板').click()
}

async function narrow(p, zip, post) {
  await p.locator('.theme-btn').click()
  await center(p)
  const d = dialog(p)
  await p.setViewportSize({ width: 390, height: 844 })
  await button(d, '开始自检').click()
  await d.getByText(/自检通过/).waitFor()
  await inspect(p, 'mobile-maintenance')
  await p.setViewportSize({ width: 320, height: 680 })
  await d.getByText('如何安装更新').click()
  await inspect(p)
  await button(d, '私有备份').click()
  await inspect(p)
  await button(d, '合并恢复').click()
  const upload = d.getByLabel('选择私有备份')
  const [preview] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/maintenance/preview')),
    upload.setInputFiles(zip),
  ])
  await d.getByText(/无需合并/).waitFor()
  assert.equal(await button(d, '确认恢复').count(), 0)
  await inspect(p)
  // A second local tab has already discarded this temporary file.
  await post('maintenance/discard', { ticket: (await preview.json()).ticket })
  await button(d, '返回').click()
  await d.getByRole('alert').waitFor()
  await upload.setInputFiles(zip)
  await d.getByText(/无需合并/).waitFor()
  await button(d, '返回').click()
  await d.getByRole('button', { name: /选择备份并预检/ }).waitFor()
  await button(d, '关闭').click()
}

try {
  const base = (await lines.next()).value
  browser = await launchBrowser()
  const p = await open(base)
  const info = await p.request.get(base + 'api/info').then((r) => r.json())
  const headers = { 'X-Orbit': '1', 'X-Orbit-View': info.account.stamp }
  const board = () => p.request.get(base + 'api/board', { headers }).then((r) => r.json())
  async function post(resource, data) {
    const response = await p.request.post(base + 'api/' + resource, { headers, data })
    assert.equal(response.status(), 200)
    return response.json()
  }
  await button(dialog(p), '开始自检').waitFor()
  assert.equal(new URL(p.url()).hash, '')
  await button(dialog(p), '关闭').click()
  // Remove only simulated records, after creating and downloading their backup.
  const initial = await board()
  const image = initial.archive.items.find((i) => i.name === '环月海报.png' && i.snapshot.version === 1)
  const project = image.project
  const note = '保留第一版的环月构图'
  const milestone = (note) =>
    post('project/edit', { project, patch: { milestone: { task: image.task, note } } })
  const profile = async () => (await board()).projects.find((row) => row.id === project).profile
  await post('project/edit', { project, patch: { description: '初版项目资料' } })
  await milestone(note)
  await center(p)
  await status(p)
  console.log('✓ local integrity, explicit release check, retry and installation guide')
  const zip = await backup(p)
  await post('project/edit', { project, patch: { description: '更新后的项目资料' } })
  await milestone(null)
  await post('archive/remove', { image: image.id })
  assert.equal((await profile()).milestones.length, 0)
  await restore(p, zip)
  const restored = await profile()
  assert.equal(restored.description, '更新后的项目资料')
  assert.equal(restored.milestones[0].note, note)
  assert.equal((await board()).archive.items.length, initial.archive.items.length)
  console.log('✓ private backup, upload, preview, cancellation and confirmed merge preserve local edits')
  await narrow(p, zip, post)
  const remote = await p.request.get(base + 'api/remote/info').then((r) => r.json())
  const grant = await post('remote/approve', {
    device: remote.devices[0].id,
    mode: 'device',
    account: remote.account,
  })
  const phone = await open(grant.url, true)
  assert.equal(await dialog(phone).count(), 0)
  await button(phone, '打开侧栏').click()
  await phone.locator('.sync-state:visible').click()
  await phone.getByRole('dialog', { name: '同步设置' }).waitFor()
  assert.equal(await phone.getByRole('button', { name: /维护中心/ }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('✓ duplicate import, 320 px night layout, local-only maintenance hidden on paired phone')
} finally {
  await browser?.close()
  app.stdin.end('stop\n')
}
