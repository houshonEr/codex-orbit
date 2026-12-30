import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

// The guide illustrates a scan target, not a working code. Neither the private
// loopback address nor a real QR ever appears in the screenshots.
async function illustration(seed = 0) {
  let marks = ''
  for (let x = 0; x < 23; x++)
    for (let y = 0; y < 23; y++) {
      if ((x < 8 && y < 8) || (x > 14 && y < 8) || (x < 8 && y > 14)) continue
      if ((x * 11 + y * 7 + x * y * 13 + seed) % 19 < 9)
        marks += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>'
    }
  for (const at of ['0 0', '0 16', '16 0'])
    marks +=
      '<g transform="translate(' +
      at +
      ')"><rect width="7" height="7"/><rect x="1" y="1" width="5" height="5" fill="white"/><rect x="2" y="2" width="3" height="3"/></g>'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="270" height="270" viewBox="-2 -2 27 27"><rect x="-2" y="-2" width="27" height="27" fill="white"/><g fill="#174740">' +
    marks +
    '</g><rect x="4" y="9" width="15" height="5" rx="1" fill="white"/><text fill="#b8552d" font-family="sans-serif" font-size="3.5" font-weight="bold" x="11.5" y="12.8" text-anchor="middle">DEMO</text></svg>'
  return 'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')
}

await fixture(async ({ pc: p, call }) => {
  const initial = (await call('info')).account.stamp
  const data = {
    account: initial,
    state: 'ready',
    enabled: true,
    approved: 1,
    devices: [
      {
        id: 'a'.repeat(24),
        name: '演示手机',
        os: 'iOS',
        phone: true,
        mode: 'device',
        online: true,
        approved: true,
        sessions: 0,
      },
      {
        id: 'b'.repeat(24),
        name: '演示平板',
        os: 'iPadOS',
        phone: true,
        online: false,
        approved: false,
        sessions: 0,
      },
    ],
    url: 'http://orbit.example.invalid/',
    qr: await illustration(),
  }
  const first = structuredClone(data)
  const writes = []
  let fail = false
  let pending
  await p.route('**/api/remote/**', async (r) => {
    if (!r.request().url().endsWith('/api/remote/info') || r.request().method() !== 'GET') {
      writes.push(r.request().method())
      return r.abort()
    }
    if (fail) return r.fulfill({ status: 503, json: { error: 'offline' } })
    if (pending) await pending.promise
    return r.fulfill({ json: data })
  })
  await p.clock.install({ time: Date.now() })
  await p.addInitScript(() => {
    window.copies = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(text) {
          if (window.denyCopy) throw new Error('denied')
          if (window.holdCopy)
            await new Promise((done) => {
              window.finishCopy = done
            })
          window.copies.push(text)
        },
      },
    })
  })
  await p.reload()
  const modal = p.locator('.phone-popup')
  const open = () => button(p, '手机访问').click()
  const show = button(modal, '显示地址和二维码')
  const hide = button(modal, '隐藏地址和二维码')
  const copy = button(modal, '复制外出地址')
  const qr = modal.getByRole('img', { name: '外出访问二维码' })
  const entry = p.locator('.outside-entry')
  const hidden = async () => {
    await show.waitFor()
    assert.equal(await show.getAttribute('aria-expanded'), 'false')
    assert.equal(await entry.locator('img,code,.copy-url').count(), 0)
    assert(
      await p.evaluate(
        (samples) => {
          const dom = document.documentElement.outerHTML
          return samples.every(
            (s) =>
              !dom.includes(s) &&
              !location.href.includes(s) &&
              ![localStorage, sessionStorage].some((store) => JSON.stringify(store).includes(s)),
          )
        },
        [first.url, data.url, first.qr, data.qr],
      ),
    )
  }
  const visible = async () => {
    await hide.waitFor()
    assert.equal(await hide.getAttribute('aria-expanded'), 'true')
    assert.equal(await entry.locator('code').textContent(), data.url)
    assert.equal(await qr.getAttribute('src'), data.qr)
    await qr.evaluate((img) => img.decode())
  }
  const reveal = async () => {
    await show.click()
    await visible()
  }
  const snapshot = async (name) => {
    await inspect(p)
    assert.deepEqual(
      await modal.evaluate((d) =>
        Array.from(
          d.querySelectorAll(
            '.outside,.ep-entry,.ep-heading,.ep-actions,.ep-panel,.ep-address,.ep-address code,.copy-url,.ep-toggle',
          ),
        )
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
    const dir = process.env.ORBIT_740_SHOTS
    if (!dir || !name) return
    await mkdir(dir, { recursive: true })
    await sharp(await modal.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(dir + '/' + name + '740.webp')
  }
  const poll = async () => {
    const next = p.waitForResponse((r) => r.url().endsWith('/api/remote/info'))
    await p.clock.fastForward(6200)
    await (await next).finished()
  }
  await open()
  await hidden()
  await entry.getByText('外出访问已开启').waitFor()
  await snapshot('entryhide')
  await show.press('Enter')
  await visible()
  assert.deepEqual(await p.evaluate(() => window.copies), [])
  await hide.press('Tab')
  assert(await copy.evaluate((el) => document.activeElement === el))
  await copy.press('Space')
  await entry.getByText('已复制网址').waitFor()
  assert.deepEqual(await p.evaluate(() => window.copies), [first.url])
  await entry.locator('strong').click()
  await snapshot('entryshow')
  await copy.press('Escape')
  await hidden()
  assert(await show.evaluate((el) => document.activeElement === el))
  await reveal()
  await hide.click()
  await hidden()
  await reveal()
  await p.clock.fastForward(54000)
  await visible()
  await copy.focus()
  await p.clock.fastForward(6300)
  await hidden()
  assert(await show.evaluate((el) => document.activeElement === el))
  for (const kind of ['blur', 'pagehide', 'offline', 'visibilitychange']) {
    await reveal()
    await p.evaluate((k) => {
      if (k === 'visibilitychange') {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event(k))
        delete document.hidden
        document.dispatchEvent(new Event(k))
      } else window.dispatchEvent(new Event(k))
    }, kind)
    await hidden()
  }
  console.log('✓ no hidden address, keyboard reveal / copy / Escape, 60-second timeout and foreground loss')
  await reveal()
  data.devices[0].sessions++
  data.devices.reverse()
  await poll()
  await visible()
  data.devices[1].mode = 'chatgpt'
  await poll()
  await hidden()
  await reveal()
  data.url = 'http://temporary.orbit.example.invalid/'
  await poll()
  await hidden()
  await reveal()
  data.qr = await illustration(1)
  await poll()
  await hidden()
  await reveal()
  data.account = 'c'.repeat(24)
  await poll()
  await hidden()
  assert(await show.isDisabled())
  data.account = initial
  await poll()
  await reveal()
  data.devices[1].unavailable = true
  await poll()
  await hidden()
  assert(await show.isDisabled())
  Object.assign(data, structuredClone(first))
  await poll()
  await reveal()
  fail = true
  await poll()
  await hidden()
  assert(await show.isDisabled())
  fail = false
  pending = Promise.withResolvers()
  try {
    const request = p.waitForRequest((r) => r.url().endsWith('/api/remote/info'))
    await button(modal, '重试').click()
    await request
    await hidden()
    assert(await show.isDisabled(), 'must not reveal previous address while retrying')
  } finally {
    pending.resolve()
    pending = undefined
  }
  await hidden()
  await reveal()
  await button(modal, '关闭全部外出访问').click()
  await hidden()
  assert(await show.isDisabled())
  await button(modal, '取消').click()
  await hidden()
  await reveal()
  await button(modal, '同一局域网').click()
  await entry.waitFor({ state: 'detached' })
  await button(modal, '外出访问').click()
  await hidden()
  await reveal()
  await p.locator('.phone-popup .close').click()
  await open()
  await hidden()
  console.log(
    '✓ stable through polling, closes for account, policy, address, QR, loss of verification, tab and dialog changes',
  )
  await p.evaluate(() => {
    window.holdCopy = true
  })
  await reveal()
  await copy.click()
  await p.waitForFunction(() => !!window.finishCopy)
  await hide.click()
  await reveal()
  await p.evaluate(() => {
    window.finishCopy()
    window.holdCopy = false
    window.denyCopy = true
  })
  await copy.click()
  await entry.getByText(/复制失败/).waitFor()
  await hide.click()
  await p.evaluate(() => {
    window.denyCopy = false
  })
  await p.setViewportSize({ width: 320, height: 1060 })
  await snapshot('entrycompact')
  await reveal()
  await snapshot()
  await p.locator('.phone-popup .close').click()
  await p.locator('.theme-btn').click()
  await p.setViewportSize({ width: 390, height: 1080 })
  await open()
  await hidden()
  await reveal()
  await snapshot('entrydark')
  await p.setViewportSize({ width: 695, height: 320 })
  await snapshot()
  await p.setViewportSize({ width: 320, height: 690 })
  await snapshot()
  await hide.click()
  await hidden()
  assert.deepEqual(writes, [])
  assert.deepEqual(await p.evaluate(() => window.copies), [first.url, first.url])
  console.log('✓ late clipboard completion, denied copy, night and narrow layouts, no remote writes')
})
