// Isolated Node checks. Read the actual frontend modules with TypeScript
// stripping and resolve only the bundler's extensionless albumPage import.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === './albumPage' && context.parentURL?.endsWith('/albumBuild.ts')
        ? specifier + '.ts'
        : specifier,
      context,
    )
  },
})
const { buildAlbum, albumItems, albumStamp, isAlbumChanged } = await import('../web/src/albumBuild.ts')
const { maxPages, maxPngBytes } = await import('../web/src/albumPage.ts')
hooks.deregister()

const privateText = 'DO-NOT-EXPORT'
function chunk(name, body = Buffer.alloc(0)) {
  const block = Buffer.alloc(body.length + 12)
  block.writeUInt32BE(body.length)
  block.write(name, 4)
  body.copy(block, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
  return block
}
function png(width = 3, height = 2, color = 0, target = 0, bad = false) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const pixels = Buffer.alloc((width * 4 + 1) * height)
  pixels[1] = color
  const data = bad ? Buffer.from('not compressed') : deflateSync(pixels, { level: 0 })
  // Splitting the same valid deflate stream into IDAT chunks reaches an
  // exact size without adding metadata, padding or junk after the image.
  const parts = target ? (target - data.length - 57) / 12 + 1 : 1
  assert.ok(Number.isSafeInteger(parts) && parts >= 1)
  const bytes = [Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)]
  for (let i = 0; i < parts; i++)
    bytes.push(
      chunk(
        'IDAT',
        data.subarray(Math.floor((i * data.length) / parts), Math.floor(((i + 1) * data.length) / parts)),
      ),
    )
  return Buffer.concat([...bytes, chunk('IEND')])
}
const red = png(3, 2, 200),
  blue = png()
const id = (n) => n.toString(16).padStart(24, '0')
const view = 'f'.repeat(24)
const path = (p) => '/api/' + p
const reply = (body = red, headers = {}, status = 200) =>
  new Response(body, { headers: { 'Content-Type': 'image/png', ...headers }, status })
function setup(n = 2) {
  const projects = [
    { id: id(1), name: privateText },
    { id: id(2), name: privateText },
  ]
  const tasks = Array.from({ length: n }, (_, i) => ({
    id: id(i + 20),
    project: projects[i % 2].id,
    thread: id(100 + i),
    number: 8 + i,
    title: privateText,
  }))
  const items = tasks.map((t, i) => ({
    id: id(200 + i),
    name: privateText + '.png',
    source: privateText,
    role: 'result',
    project: t.project,
    task: t.id,
    snapshot: {
      series: id(300 + i),
      digest: id(400 + i),
      width: 3,
      height: 2,
      origin: 'manual',
      version: i + 1,
      captured: 1000 + i,
    },
  }))
  const board = { projects, tasks, view, archive: { items } }
  return {
    images: structuredClone(items),
    board,
    view,
    labels: true,
    controller: new AbortController(),
    done: [],
    calls: [],
    respond: (_, index) => reply(index % 2 ? blue : red),
  }
}
let decoder
globalThis.FileReader = class {
  async readAsDataURL(blob) {
    const bytes = await blob.arrayBuffer()
    if (this.aborted) return
    this.result = 'data:' + blob.type + ';base64,' + Buffer.from(bytes).toString('base64')
    this.onloadend()
  }
  abort() {
    this.aborted = true
    this.onloadend()
  }
}
globalThis.Image = class {
  async decode() {
    if (decoder) return decoder(this)
    const bytes = Buffer.from(this.src.split(',')[1], 'base64')
    const { info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
    this.naturalWidth = info.width
    this.naturalHeight = info.height
  }
  removeAttribute() {
    this.src = ''
  }
}
const run = (s) => {
  globalThis.fetch = async (url, options) => {
    s.calls.push({ url, options, before: s.done.length })
    return s.respond(options, s.calls.length - 1)
  }
  return buildAlbum(s.images, s.board, s.view, path, s.labels, s.controller.signal, (n) => {
    s.done.push(n)
    s.progress?.(n)
  })
}
const rejected = (p, re = /[\u4e00-\u9fff]/) =>
  assert.rejects(p, (error) => {
    assert.match(error.message, re)
    assert.doesNotMatch(error.message, /DO-NOT-EXPORT|https?:|\/api\//)
    return true
  })

// The only inputs to the HTML writer are bytes and labels for the selected
// snapshots. Repeated content in distinct archived versions remains valid.
let s = setup(3)
s.images = [s.images[2], s.images[0]]
const html = await (await run(s)).text()
assert.deepEqual(s.done, [1, 2])
assert.deepEqual(
  s.calls.map((c) => c.before),
  [0, 1],
)
assert.deepEqual(
  s.calls.map((c) => c.url),
  s.images.map((p) => path('archive/file/' + p.id)),
)
for (const { options } of s.calls) {
  assert.equal(options.headers['X-Orbit-View'], view)
  assert.equal(options.cache, 'no-store')
  assert.equal(options.mode, 'same-origin')
  assert.equal(options.redirect, 'error')
  assert.equal(options.method ?? 'GET', 'GET')
}
assert.ok(html.includes('V3 · 第 10 轮') && html.indexOf('V3 · 第 10 轮') < html.indexOf('V1 · 第 8 轮'))
assert.deepEqual(
  [...html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map((m) => m[1]),
  [red, blue].map((b) => b.toString('base64')),
)
for (const secret of [
  view,
  privateText,
  '/api/',
  ...s.images.flatMap((p) => [p.project, p.id, p.task, p.snapshot.digest, p.snapshot.series]),
])
  assert(!html.includes(secret))
s = setup(maxPages)
s.labels = false
const plain = await (await run(s)).text()
assert.equal(plain.split('<figure ').length - 1, 12)
assert(!plain.includes('第 8 轮'))
assert.deepEqual(
  s.done,
  Array.from({ length: 12 }, (_, i) => i + 1),
)
assert.equal(albumItems(s.board, s.view).length, maxPages)
assert.equal(albumStamp(s.images[0]), albumStamp({ ...s.images[0], name: 'renamed' }))

// A single ambiguous or obsolete record prevents even the first network call.
for (const alter of [
  (s) => (s.images = []),
  (s) => s.images.push(s.images[0]),
  (s) => (s.images[1] = { ...s.images[1], task: s.images[0].task }),
  (s) => (s.images[1].snapshot.digest = id(888)),
  (s) => s.images[1].snapshot.version++,
  (s) => s.images[1].snapshot.captured++,
  (s) => (s.images[1].snapshot.series = id(888)),
  (s) => (s.images[1].role = 'review'),
  (s) => (s.board.view = id(300)),
  (s) => (s.board.warning = privateText),
  (s) => (s.board.archive.warning = privateText),
  (s) => s.board.projects.pop(),
  (s) => s.board.tasks.pop(),
  (s) => (s.board.tasks[1].number = 0),
  (s) => (s.board.tasks[1].project = s.board.projects[0].id),
  (s) => s.board.projects.push(s.board.projects[1]),
  (s) => s.board.tasks.push(s.board.tasks[1]),
  (s) => s.board.archive.items.push(s.board.archive.items[1]),
  (s) => (s.board.archive.items[1].role = 'input'),
  (s) => (s.board.archive.items[1].snapshot.width = 0),
  (s) => (s.images[1].snapshot.width = s.board.archive.items[1].snapshot.width = 28_000_001),
  (s) => (s.images[1].id = s.board.archive.items[1].id = '../' + privateText),
  (s) => s.controller.abort(),
]) {
  s = setup()
  alter(s)
  await rejected(run(s))
  assert.equal(s.calls.length, 0)
}
s = setup(13)
await rejected(run(s))
assert.equal(s.calls.length, 0)

s = setup(3)
s.respond = (_, index) => (index ? reply(null, {}, 403) : reply())
await assert.rejects(run(s), isAlbumChanged)
assert.equal(s.calls.length, 2)
assert.equal(isAlbumChanged(new Error('所选快照或访问权限已变化，请重新核对。')), false)

for (const respond of [
  () => reply(red, {}, 206),
  () => reply(red, { 'Content-Type': 'image/jpeg' }),
  () => reply(red, { 'Content-Length': red.length - 1 }),
  () => reply(red, { 'Content-Length': red.length + 2 }),
  () => reply(png(4, 2)),
  () => reply(red.subarray(0, -1)),
  () => reply(Buffer.concat([red, Buffer.from(privateText)])),
  () =>
    reply(Buffer.concat([red.subarray(0, 33), chunk('tEXt', Buffer.from(privateText)), red.subarray(33)])),
  () => reply(png(3, 2, 0, 0, true)),
  () => {
    throw Error('https://example.invalid/' + privateText)
  },
]) {
  s = setup(3)
  s.respond = (_, index) => (index ? respond() : reply())
  await rejected(run(s))
  assert.equal(s.calls.length, 2)
  assert.deepEqual(s.done, [1])
}
s = setup()
decoder = async (im) => {
  im.naturalWidth = 3
  im.naturalHeight = 5
}
await rejected(run(s), /图片/)
decoder = undefined
for (const change of [
  (s) => s.controller.abort(),
  (s) => s.images.reverse(),
  (s) => s.board.tasks[1].number++,
  (s) => s.board.archive.items.pop(),
]) {
  s = setup()
  s.progress = () => change(s)
  await rejected(run(s))
  assert.equal(s.calls.length, 1)
  assert.deepEqual(s.done, [1])
}

// Cancellation during connection, response streaming, or decoding must not
// start the next fetch or wait for a stalled producer to return.
s = setup()
let late
s.respond = () =>
  new Promise((resolve) => {
    late = resolve
  })
const held = run(s)
s.controller.abort()
await rejected(held, /取消/)
late(reply())
assert(s.calls[0].options.signal.aborted)
assert.deepEqual(s.done, [])
let canceled = false
s = setup()
s.respond = () =>
  reply(
    new ReadableStream({
      pull() {
        s.controller.abort()
      },
      cancel() {
        canceled = true
      },
    }),
  )
await rejected(run(s), /取消/)
assert(canceled)
s = setup()
decoder = async () => {
  s.controller.abort()
  await new Promise(() => {})
}
await rejected(run(s), /取消/)
assert.equal(s.calls.length, 1)
decoder = undefined
const timer = globalThis.setTimeout
try {
  globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 30000 ? 5 : ms, ...args)
  s = setup()
  s.respond = () => new Promise(() => {})
  await rejected(run(s), /超时/)
  assert(s.calls[0].options.signal.aborted)
} finally {
  globalThis.setTimeout = timer
}

s = setup()
s.respond = () => reply(null, { 'Content-Length': maxPngBytes + 1 })
await rejected(run(s))
s = setup()
s.respond = () =>
  reply(
    new ReadableStream({
      start(c) {
        c.enqueue(red)
        c.close()
      },
    }),
    { 'Content-Length': maxPngBytes + 1 },
  )
await rejected(run(s), /24 MiB/)
let cut = false
s = setup(3)
s.respond = (_, i) =>
  i
    ? reply(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(maxPngBytes - red.length))
            c.enqueue(new Uint8Array(1))
          },
          cancel() {
            cut = true
          },
        }),
      )
    : reply()
await rejected(run(s), /24 MiB/)
assert(cut)
assert.equal(s.calls.length, 2)
assert.deepEqual(s.done, [1])

const half = png(1024, 3070, 0, maxPngBytes / 2)
assert.equal(half.length, maxPngBytes / 2)
s = setup()
for (const item of [...s.images, ...s.board.archive.items])
  Object.assign(item.snapshot, { width: 1024, height: 3070 })
s.respond = () => reply(half, { 'Content-Length': half.length })
assert((await run(s)).size > maxPngBytes)
assert.deepEqual(s.done, [1, 2])
console.log(
  '✓ ordered scoped PNGs, metadata exclusion, decodable dimensions, cancellation, response bounds, exact 24 MiB and no partial export',
)
