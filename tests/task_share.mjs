import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

// An illustration made of dots, with no real QR payload, address or account.
async function demo(seed) {
  let dots = ''
  for (let x = 0; x < 21; x++)
    for (let y = 0; y < 21; y++) {
      if ((x * 13 + y * 11 + x * y + seed) % 17 > 7) continue
      dots += '<rect width=".85" height=".85" rx=".2" x="' + x + '" y="' + y + '"/>'
    }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="-2 -2 25 25"><rect x="-2" y="-2" width="25" height="25" fill="white"/><g fill="#174740">' +
    dots +
    '</g><rect x="2" y="7" width="17" height="7" rx="1" fill="white"/><text x="10.5" y="12" fill="#ad4c22" font-size="4" font-family="sans-serif" font-weight="bold" text-anchor="middle">DEMO</text></svg>'
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer()
  const raw = await sharp(bytes).ensureAlpha().raw().toBuffer()
  assert.equal(jsQR(new Uint8ClampedArray(raw), 300, 300), null)
  return 'data:image/png;base64,' + bytes.toString('base64')
}

await fixture(async ({ pc: p, call }) => {
  const info = await call('info')
  const board = await call('board')
  const task = board.tasks.find((t) => t.title.includes('青绿色夜景'))
  const ids = [task.project, board.projects.find((project) => project.id !== task.project).id].sort()
  const name = '星海研究站'
  const title = '同名 ' + (ids.indexOf(task.project) + 1) + ' · ' + name
  const projects = board.projects.map((project) =>
    ids.includes(project.id) ? { ...project, name } : project,
  )
  let data = { ...board, projects }
  const sample = { url: 'http://orbit.example.invalid/#task=' + task.id, qr: await demo(0) }
  let response = sample
  const replacement = { url: 'http://next.example.invalid/#task=' + task.id, qr: await demo(3) }
  let enabled = true
  const requests = []
  await p.route('**/api/info', (r) => r.fulfill({ json: { ...info, remoteEnabled: enabled } }))
  await p.route('**/api/board*', (r) => r.fulfill({ json: data }))
  await p.route('**/api/mobile-link/*', (r) => {
    const req = r.request()
    requests.push([req.method(), new URL(req.url()).pathname, req.headers()['x-orbit-view']])
    return response ? r.fulfill({ json: response }) : r.fulfill({ status: 409, json: { error: sample.url } })
  })
  await p.clock.install()
  await p.addInitScript(() => {
    const original = window.fetch
    window.fetch = async (input, options) => {
      const result = await original(input, options)
      if (!window.holdLink || !String(input).includes('/mobile-link/')) return result
      // Deliver the decoded body even if the request was subsequently aborted.
      const json = await result.json()
      return new Promise((done) => {
        window.finishLink = () => done(Response.json(json))
      })
    }
    window.copies = []
    window.fallbacks = 0
    document.execCommand = () => {
      window.fallbacks++
      return false
    }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value) {
          if (window.holdCopy)
            await new Promise((done, fail) => {
              window.finishCopy = (ok) => (ok ? done() : fail(Error()))
            })
          window.copies.push(value)
        },
      },
    })
  })
  await p.reload()
  await p.locator('.orbit-hero').waitFor()
  await p.goto(p.url() + '#task=' + task.id)
  const open = button(p, '在手机上查看这轮任务')
  const modal = p.getByRole('dialog', { name: '在手机上查看', exact: true })
  const show = button(modal, '显示任务二维码')
  const hide = button(modal, '隐藏任务二维码')
  const qr = modal.getByRole('img', { name: '当前任务的外出访问二维码' })
  const copy = button(modal, '复制任务链接')
  const snapshot = async (width, height, name = '') => {
    await p.setViewportSize({ width, height })
    await inspect(p)
    const overflow = await modal.evaluate((el) =>
      [el, ...el.querySelectorAll('.tl-sheet,.tl-body,.tl-subject,.tl-state,.tl-panel,.tl-note')]
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1)
        .map((n) => n.className),
    )
    assert.deepEqual(overflow, [])
    const folder = process.env.ORBIT_TASK_SHARE_SHOTS
    if (!name || !folder) return
    await mkdir(folder, { recursive: true })
    await p.mouse.move(0, 0)
    await modal.getByRole('heading', { name: '在手机上查看' }).click()
    await sharp(await modal.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(folder + '/' + name + '962.webp')
  }
  const visible = async () => {
    await qr.waitFor()
    await qr.evaluate((el) => el.decode())
    assert.equal(await qr.getAttribute('src'), response.qr)
    assert.equal(await hide.getAttribute('aria-expanded'), 'true')
    const text = await modal.innerText()
    assert.ok(text.includes(task.title) && text.includes('第 ' + task.number + ' 轮'))
    assert.match(text, /隐藏不会撤销链接.*不会清空剪贴板/)
    assert.doesNotMatch(text, /https?:|#task=|[0-9a-f]{24}/)
  }
  const hidden = async () => {
    await show.waitFor()
    assert.equal(await show.getAttribute('aria-expanded'), 'false')
    assert.equal(await modal.locator('img,.primary').count(), 0)
    assert.ok(
      await p.evaluate(
        (values) =>
          values.every(
            (s) =>
              ![
                document.documentElement.outerHTML,
                JSON.stringify(localStorage),
                JSON.stringify(sessionStorage),
              ].some((v) => v.includes(s)),
          ),
        [sample.url, replacement.url, sample.qr, replacement.qr],
      ),
    )
  }
  const reveal = async () => {
    const count = requests.length
    await show.click()
    await visible()
    assert.equal(requests.length, count + 1)
  }
  const advance = async (ms = 4300) => {
    const next = p.waitForResponse('**/api/board*')
    await p.clock.fastForward(ms)
    await (await next).finished()
    await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  const fire = (kind) =>
    p.evaluate((k) => {
      if (k === 'visibilitychange') {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event(k))
        delete document.hidden
        document.dispatchEvent(new Event(k))
      } else window.dispatchEvent(new Event(k))
    }, kind)
  await open.click()
  await visible()
  assert.equal(requests.length, 1)
  assert.equal(await modal.locator('.project-label').textContent(), title)
  await snapshot(1360, 920, 'taskshow')
  await snapshot(680, 340)
  await snapshot(320, 568)
  await snapshot(320, 638, 'taskcompact')
  await copy.press('Enter')
  await button(modal, '已复制链接').waitFor()
  assert.deepEqual(await p.evaluate(() => window.copies), [sample.url])
  await p.keyboard.press('Escape')
  await hidden()
  assert.ok(await show.evaluate((el) => el === document.activeElement))
  await p.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await snapshot(390, 780, 'taskhidden')
  await reveal()
  await hide.click()
  await hidden()
  for (const kind of ['blur', 'visibilitychange', 'pagehide', 'offline']) {
    await reveal()
    await fire(kind)
    await hidden()
    await fire('focus')
    await hidden()
  }
  await reveal()
  const before = requests.length
  data = { ...data, projects: [...projects].reverse() }
  await advance(54000)
  await visible()
  await copy.focus()
  await advance(6200)
  await hidden()
  assert.equal(requests.length, before)
  assert.ok(await show.evaluate((el) => el === document.activeElement))

  await p.evaluate(() => {
    window.holdLink = true
  })
  await show.click()
  await p.waitForFunction(() => window.finishLink)
  await fire('blur')
  await hidden()
  await p.evaluate(() => {
    window.holdLink = false
  })
  response = replacement
  await reveal()
  await p.evaluate(() => window.finishLink())
  await visible()
  // The deadline starts with the click. A slow response does not buy
  // another minute of visibility.
  await hide.click()
  await p.evaluate(() => {
    window.holdLink = true
    window.finishLink = undefined
  })
  await show.click()
  await p.waitForFunction(() => window.finishLink)
  await advance(54000)
  await p.evaluate(() => {
    window.holdLink = false
    window.finishLink()
  })
  await visible()
  await advance(6200)
  await hidden()
  await reveal()
  for (const ok of [false, true]) {
    await p.evaluate(() => {
      window.holdCopy = true
      window.finishCopy = undefined
    })
    await copy.click()
    await p.waitForFunction(() => window.finishCopy)
    await hide.click()
    await hidden()
    await reveal()
    await p.evaluate((v) => window.finishCopy(v), ok)
    await copy.waitFor()
    assert.equal(await p.evaluate(() => window.fallbacks), 0)
  }
  data = {
    ...data,
    projects: projects.map((project) =>
      project.id === task.project ? project : { ...project, name: '另一个项目' },
    ),
  }
  await advance()
  await hidden()
  assert.equal(await modal.locator('.project-label').textContent(), name)
  await reveal()
  data = { ...data, tasks: board.tasks.map((t) => (t === task ? { ...t, number: t.number + 1 } : t)) }
  await advance()
  await hidden()
  data = { ...board, projects, warning: 'unavailable' }
  await advance()
  await hidden()
  assert.ok(await show.isDisabled())
  data = { ...board, projects }
  await advance()
  for (const invalid of [
    null,
    { ...sample, url: sample.url + 'a' },
    { ...sample, qr: 'https://example.invalid/image.png' },
  ]) {
    response = invalid
    const received = p.waitForResponse('**/api/mobile-link/*')
    await show.click()
    await (await received).finished()
    await modal.getByRole('alert').waitFor()
    await hidden()
  }
  response = sample
  await reveal()
  enabled = false
  await p.clock.fastForward(8200)
  await modal.waitFor({ state: 'detached' })
  assert.equal(await open.count(), 0)
  for (const request of requests)
    assert.deepEqual(request, ['GET', '/api/mobile-link/' + task.id, board.view])
  console.log('✓ 任务二维码首开、同名与轮次、重新核对、前后台及 60 秒收起、延迟请求与复制隔离、访问关闭')
})
