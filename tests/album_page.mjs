// Local illustrations only. Offline output must not depend on a running Orbit.
import assert from 'node:assert/strict'
import { mkdir, writeFile, unlink, rmdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'
import { albumFile, maxPages, maxPngBytes } from '../web/src/albumPage.ts'

const pages = await Promise.all(
  ['draft', 'research', 'network', 'report'].map(async (name, i) => {
    const { data, info } = await sharp('web/public/' + name + '.webp')
      .png()
      .toBuffer({ resolveWithObject: true })
    return {
      data: 'data:image/png;base64,' + data.toString('base64'),
      width: info.width,
      height: info.height,
      version: i + 1,
      turn: i + 3,
      name: 'private-name',
      task: 'private-title',
    }
  }),
)
assert.throws(() => albumFile([], false))
assert.throws(() => albumFile(Array(maxPages + 1).fill(pages[0]), true))
for (const patch of [
  { turn: '3' },
  { data: 'file:///unavailable' },
  { width: 0 },
  { data: 'data:image/png;base64,iVBORw0KGgoAA==' },
  { version: -1 },
]) {
  assert.throws(() => albumFile([{ ...pages[0], ...patch }], true))
}
const large = {
  ...pages[0],
  data: 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(Math.ceil(maxPngBytes / 3) * 4 - 7),
}
assert.throws(() => albumFile([large], false), /减少/)
const plain = await albumFile(pages, false).text()
assert.doesNotMatch(plain, /private-|<script|https?:|file:|第 3 轮|V1 /i)
const labeled = await albumFile(pages, true).text()
assert.match(labeled, /V1 · 第 3 轮/)
assert.doesNotMatch(labeled, /private-|<script|https?:|file:/i)
const work = await mkdtemp(join(tmpdir(), 'orbit-album-'))
const file = join(work, 'album.html')
const browser = await launchBrowser()
try {
  await writeFile(file, labeled)
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 945 }, offline: true })
  const errors = []
  p.on('request', (r) => {
    if (!r.url().startsWith('data:') && !r.url().startsWith('file:')) errors.push('external request')
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 120))
  })
  await p.goto(pathToFileURL(file).href)
  assert.equal(await p.locator('img').count(), pages.length)
  for (const [i, im] of (await p.locator('img').all()).entries()) {
    await im.scrollIntoViewIfNeeded()
    await im.evaluate((el) => el.decode())
    assert.equal(await im.getAttribute('src'), pages[i].data)
  }
  const compact = p.getByRole('checkbox', { name: '双列' })
  const shot = async (name) => {
    if (!process.env.ORBIT_ALBUM_SHOTS) return
    await mkdir(process.env.ORBIT_ALBUM_SHOTS, { recursive: true })
    await sharp(await p.screenshot())
      .webp({ quality: 92 })
      .toFile(join(process.env.ORBIT_ALBUM_SHOTS, 'book' + name + '630.webp'))
  }
  await p.locator('footer a').click()
  await compact.focus()
  await compact.press('Space')
  assert.ok(await compact.isChecked())
  await shot('grid')
  for (const [width, height] of [
    [1366, 945],
    [820, 960],
    [844, 390],
    [390, 880],
    [320, 625],
  ]) {
    await p.setViewportSize({ width, height })
    for (const grid of [true, false]) {
      await compact.setChecked(grid)
      const layout = await p.evaluate(() => {
        const main = document.querySelector('main')
        return {
          cols: getComputedStyle(main).gridTemplateColumns.split(' ').length,
          over: [
            document.documentElement,
            ...document.querySelectorAll('header,figure,figcaption,.frame,nav,main'),
          ].some((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2),
        }
      })
      assert.deepEqual(layout, { cols: grid ? 2 : 1, over: false }, String(width))
    }
  }
  await p.getByRole('link', { name: '末张' }).click()
  assert.equal(await p.evaluate(() => location.hash), '#p4')
  await p.locator('#p4 a').click()
  assert.equal(await p.evaluate(() => location.hash), '#p3')
  await p.locator('#p3 a').last().click()
  assert.equal(await p.evaluate(() => location.hash), '#p4')
  await p.getByRole('link', { name: '首张' }).click()
  await p.setViewportSize({ width: 390, height: 850 })
  await shot('phone')
  await p.emulateMedia({ colorScheme: 'dark' })
  await compact.check()
  await shot('night')
  await p.emulateMedia({ media: 'print' })
  assert.equal(await p.locator('header').isVisible(), false)
  assert.equal(await p.locator('figure:visible').count(), pages.length)
  assert.deepEqual(errors, [])
  console.log(
    '✓ local album, original bytes, anonymous labels, bounds, keyboard, navigation, 320px, night and print, no network',
  )
} finally {
  await browser.close()
  await unlink(file)
  await rmdir(work)
}
