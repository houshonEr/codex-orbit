// Disposable offline documents and deterministic illustrations only.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { launchBrowser } from './engine.mjs'
import { maxPngBytes } from '../web/src/albumPage.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === './albumPage' && context.parentURL?.endsWith('/pairPage.ts')
        ? specifier + '.ts'
        : specifier,
      context,
    )
  },
})
const { pairFile } = await import('../web/src/pairPage.ts')
hooks.deregister()

// The same fictional landscape in two palettes. No archive or server required.
async function sample(second, portrait = false) {
  const [w, h] = portrait ? [960, 1200] : [1440, 900]
  const cx = portrait ? 467 : 891
  const cy = portrait ? 490 : 335
  const colors = second
    ? ['#102732', '#3e9194', '#f6cd91', '#34727b', '#1f525d', '#0f3742', '#062332']
    : ['#332b4c', '#ed8a63', '#ffdd96', '#b25a5c', '#793657', '#432449', '#1e1933']
  const terrain = colors
    .slice(3)
    .map((c, i) => {
      let d = 'M0 ' + h
      for (let x = 0; x <= w; x += 3) {
        const y =
          h * (0.62 + i * 0.096) +
          70 * Math.sin(x / 196 + 2 * i) +
          29 * Math.cos(x / 51 + 4 * i) +
          8 * Math.sin(x / 11) +
          4 * Math.cos(x * 0.7)
        d += ' L' + x + ' ' + Math.round(y)
      }
      return '<path fill="' + c + '" d="' + d + ' L' + w + ' ' + h + 'Z"/>'
    })
    .join('')
  const stars = Array.from(
    { length: 380 },
    (_, i) =>
      '<circle cx="' +
      ((i * i * 7907 + 47 * i) % w) +
      '" cy="' +
      ((i * 2713 + i * i * 41) % h) +
      '" r="' +
      (i % 17 ? 1.3 : 2.2) +
      '"/>',
  ).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${colors[0]}"/><stop offset=".78" stop-color="${colors[1]}"/></linearGradient>
    <linearGradient id="moon" x2=".45" y2="1"><stop stop-color="#fff5c8"/><stop offset=".72" stop-color="${colors[2]}"/><stop offset="1" stop-color="${colors[1]}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#sky)"/><g fill="#fffadc" opacity=".68">${stars}</g>
    <g transform="translate(${cx} ${cy})"><g fill="none" stroke="#fef3d8" opacity=".65"><circle r="251"/><circle r="267"/></g>
    <circle r="224" fill="url(#moon)"/><g transform="rotate(-23)"><path d="M-221 -94 A440 97 0 1 0 221 -94" stroke="#f7e4b8" stroke-width="2" fill="none"/><path d="M-221 82 Q0 116 221 82" stroke="${colors[4]}" stroke-width="3" fill="none"/><circle cx="${second ? 365 : 319}" cy="${second ? 57 : 70}" r="12" fill="#fef3d8"/></g></g>
    ${terrain}<g fill="#fff3d9"><text x="70" y="85" font-family="monospace" font-size="19" letter-spacing="5">ORBIT / FIELD NOTES</text>
    <text x="63" y="229" font-family="Georgia,serif" font-size="120">Aster</text>
    <text x="70" y="${h - 65}" font-family="monospace" font-size="22" letter-spacing="5">PLATE / 0${second ? '4' : '3'}</text></g></svg>`
  let image = sharp(Buffer.from(svg))
  if (second) image = image.resize(w / 2, h / 2)
  const { data, info } = await image.ensureAlpha().png().toBuffer({ resolveWithObject: true })
  return {
    data: 'data:image/png;base64,' + data.toString('base64'),
    width: info.width,
    height: info.height,
    version: second ? 4 : 3,
    turn: second ? 12 : 8,
    name: 'private-file.png',
    title: 'private-title',
    time: 1888888888888,
    project: 'private-project',
    account: 'private-account',
    path: 'private-location',
  }
}
const [a, b, c, d] = await Promise.all([sample(false), sample(true), sample(false, true), sample(true, true)])
const plain = await pairFile([a, b], false).text()
const labeled = await pairFile([a, b], true).text()
const mismatch = await pairFile([b, c], true).text()
assert.equal(pairFile([a, b], false).type, 'text/html;charset=utf-8')
assert.match(plain, /^<!doctype html>/i)
assert.match(
  plain,
  /default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'/,
)
for (const doc of [plain, labeled, mismatch]) {
  assert.equal(doc.match(/data:image\/png;base64,/g)?.length, 2)
  assert.doesNotMatch(
    doc,
    /private-|1888888888888|<script|<iframe|<link|<form|<a\s|https?:|file:|:has\(|@import|url\(|localStorage|sessionStorage/i,
  )
  assert.doesNotMatch(doc, /\son\w+=/i)
}
assert.doesNotMatch(plain, /第 \d+ 轮|V[34] ·/)
assert.match(labeled, /V3 · 第 8 轮/)
assert.match(labeled, /V4 · 第 12 轮/)
assert(labeled.indexOf(a.data) < labeled.indexOf(b.data))
assert(!mismatch.includes('split-'))
assert(!mismatch.includes('clip-path'))
assert.match(mismatch, /宽高比不同/)
for (const list of [[], [a], [a, b, c], [a, null], new Array(2), null])
  assert.throws(() => pairFile(list, false))
assert.throws(() => pairFile([a, b], 'false'))
for (const patch of [
  { width: 0 },
  { height: b.height + 1 },
  { version: NaN },
  { turn: '12' },
  { turn: 0 },
  { version: Infinity },
  { data: 'file:///private-file' },
  { data: 'data:image/svg+xml;base64,AA==' },
  { data: b.data.slice(0, -1) },
  { data: b.data.slice(0, -4) + '<x/>' },
  { data: b.data.replace('iVBORw0KGgo', 'iVBORw0KGg?') },
  { data: { toString: () => b.data } },
])
  assert.throws(() => pairFile([a, { ...b, ...patch }], true))
const over = b.data.slice(0, 54) + 'A'.repeat((maxPngBytes / 3) * 4 - 32)
assert.throws(() => pairFile([a, { ...b, data: over }], false), /24 MiB/)
console.log('✓ two ordered PNGs, strict dimensions and numeric labels, 24 MiB cap, private fields excluded')

const tmp = await mkdtemp(join(tmpdir(), 'orbit-pair-'))
const files = []
const browser = await launchBrowser()
try {
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1366, height: 752 },
    hasTouch: true,
    offline: true,
    javaScriptEnabled: false,
  })
  const errors = []
  p.on('request', (r) => {
    if (!r.url().startsWith('data:') && !files.map((f) => pathToFileURL(f).href).includes(r.url()))
      errors.push('unexpected request')
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 128))
  })
  async function read(html, pages) {
    const path = join(tmp, 'pair-' + files.length + '.html')
    files.push(path)
    await writeFile(path, html)
    await p.goto(pathToFileURL(path).href)
    assert.equal(await p.title(), '星轨 · 离线对比')
    assert.equal(await p.locator('img').count(), 2)
    for (const [i, im] of (await p.locator('img').all()).entries()) {
      assert.equal(await im.getAttribute('src'), pages[i].data)
      assert.deepEqual(
        await im.evaluate(async (img) => {
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        }),
        [pages[i].width, pages[i].height],
      )
    }
    assert(await p.locator('#side').isChecked())
  }
  const select = async (id) => {
    await p.locator('label[for="' + id + '"]').tap()
    assert(await p.locator('#' + id).isChecked(), id)
  }
  const noOverflow = async () => {
    const over = await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'header,main,fieldset,.tools,.group,figcaption,.frame,.stage,label,footer',
        ),
      ]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.tagName, e.className]),
    )
    assert.deepEqual(over, [])
    for (const rect of await p
      .locator('label')
      .evaluateAll((list) => list.map((el) => el.getBoundingClientRect().height)))
      assert(rect >= 44)
  }
  async function shot(name) {
    const dir = process.env.ORBIT_780_SHOTS
    if (!dir) return
    await mkdir(dir, { recursive: true })
    await p.locator('h1').click()
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(join(dir, 'pair' + name + '780.webp'))
  }
  const boxes = () =>
    p.locator('.frame img').evaluateAll((els) =>
      els.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return { x, y, width, height }
      }),
    )
  const side = async () => {
    const [x, y] = await boxes()
    assert(x.width > 10 && y.width > 10 && x.x + x.width < y.x)
    await noOverflow()
  }
  const aligned = async (n, ratio) => {
    await select('split-' + n)
    const [x, y] = await boxes()
    for (const key of ['x', 'y', 'width', 'height']) assert(Math.abs(x[key] - y[key]) < 1, 'aligned ' + key)
    assert(Math.abs(x.width / x.height - ratio) < 0.005)
    // Hit-testing both sides near the divider catches swapped or un-clipped layers.
    const halves = await p.evaluate(
      ({ x, y, width, height, percent }) =>
        [-0.03, 0.03].map(
          (delta) =>
            document.elementFromPoint(x + width * (percent / 100 + delta), y + height / 2)?.closest('figure')
              ?.className,
        ),
      { ...x, percent: n },
    )
    assert.deepEqual(halves, ['a', 'b'])
    await noOverflow()
  }
  const bothPrinted = async () => {
    await p.emulateMedia({ media: 'print' })
    assert.equal(await p.locator('.tools').isVisible(), false)
    assert.equal(await p.locator('figure:visible img').count(), 2)
    const [x, y] = await boxes()
    assert(y.y >= x.y + x.height - 1)
    assert(
      await p
        .locator('.frame')
        .evaluateAll((nodes) => nodes.every((el) => getComputedStyle(el).clipPath === 'none')),
    )
    if (browser.browserType().name() === 'chromium') {
      const pdf = await p.pdf({ format: 'A4' })
      assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 2)
    }
    await p.emulateMedia({ media: 'screen' })
  }
  await read(plain, [a, b])
  await side()
  await shot('wide')
  await read(labeled, [a, b])
  const first = p.getByRole('radio', { name: '并排' })
  await first.focus()
  await p.keyboard.press('ArrowRight')
  assert(await p.locator('#only-a').isChecked())
  assert.equal(await p.locator('img:visible').count(), 1)
  assert(await p.locator('.a img').isVisible())
  assert(
    await p.locator('label[for="only-a"]').evaluate((el) => getComputedStyle(el).outlineStyle !== 'none'),
  )
  await p.keyboard.press('ArrowRight')
  assert(await p.locator('#only-b').isChecked())
  assert.equal(await p.locator('img:visible').count(), 1)
  assert(await p.locator('.b img').isVisible())
  await bothPrinted()
  await p.setViewportSize({ width: 1320, height: 940 })
  await aligned(50, 1.6)
  await shot('cut')
  await bothPrinted()
  for (const [width, height] of [
    [820, 980],
    [720, 985],
    [690, 320],
    [390, 844],
    [320, 658],
  ]) {
    await p.setViewportSize({ width, height })
    await select('side')
    await side()
    for (const percent of [25, 50, 75]) await aligned(percent, 1.6)
    for (const id of ['only-a', 'only-b']) {
      await select(id)
      assert.equal(await p.locator('img:visible').count(), 1)
      await noOverflow()
    }
  }
  await p.emulateMedia({ colorScheme: 'dark' })
  await read(await pairFile([c, d], true).text(), [c, d])
  await p.setViewportSize({ width: 390, height: 806 })
  await aligned(50, 0.8)
  await shot('night')
  await p.emulateMedia({ colorScheme: 'light' })
  await read(mismatch, [b, c])
  assert.equal(await p.getByRole('radio').count(), 3)
  await p.setViewportSize({ width: 1130, height: 883 })
  await side()
  assert(
    await p
      .locator('img')
      .evaluateAll((images) => images.every((img) => getComputedStyle(img).objectFit === 'contain')),
  )
  await shot('ratio')
  for (const width of [320, 420, 760]) {
    await p.setViewportSize({ width, height: 750 })
    await noOverflow()
    await select('only-a')
    await select('only-b')
    await select('side')
  }
  await read(plain, [a, b])
  assert.equal(await p.locator('figcaption b').count(), 0)
  await read(await pairFile([a, a], false).text(), [a, a])
  await aligned(75, 1.6)
  assert.deepEqual(errors, [])
  console.log(
    '✓ no script or network, local file, arrows, touch, split masks, 320px, night, ratio mismatch, print',
  )
} finally {
  await browser.close()
  for (const file of files) await unlink(file)
  await rmdir(tmp)
}
