// Exercise the real TypeScript reader with in-memory responses, then use the
// signed-in phone provided by the disposable, loopback-only test server.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fixture } from './studio110.mjs'

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(
      name === './model' && context.parentURL?.endsWith('/boardSync.ts') ? './model.ts' : name,
      context,
    )
  },
})
const { readBoard } = await import('../web/src/boardSync.ts')
hooks.deregister()

const token = (n) => n.toString(16).padStart(24, '0')
const view = token(999)
const project = token(1)
const task = { id: token(2), project, rev: '1' }
const photo = (i) => ({
  id: token(100 + i),
  name: '同名.png',
  role: 'result',
  project,
  task: task.id,
  time: 100 + i,
  snapshot: {
    series: token(3),
    digest: token(200 + i),
    version: i,
    width: 300,
    height: 200,
    captured: 300 + i,
    origin: 'auto',
  },
})
const fields = { view, mode: 'sqlite', projects: [{ id: project }], threads: 1 }
const meta = { enabled: true, review: false, files: 3, bytes: 987 }
const before = {
  tag: '"first"',
  data: { ...fields, tasks: [task], archive: { ...meta, items: [1, 2, 3].map(photo) } },
}
const after = { ...fields, tasks: [task], archive: { ...meta, items: [photo(4), photo(3), photo(1)] } }
const patch = {
  base: before.tag,
  size: 1,
  pieces: [[0, 1]],
  fields,
  archiveDelta: { fields: meta, size: 3, pieces: [photo(4), [2, 1], [0, 1]] },
}
const feature = 'X-Orbit-Archive-Delta'
const headers = { ETag: '"next"', 'X-Orbit-Delta': '1', [feature]: '1' }
const signal = new AbortController().signal
const reply = (data, h = headers) => new Response(JSON.stringify(data), { headers: h })
const requests = []
const pulses = []
const load = async (responses, base = before, account = view, stop = signal) => {
  const original = globalThis.fetch
  requests.length = 0
  pulses.length = 0
  globalThis.fetch = async (_, options) => {
    requests.push(options.headers)
    assert.equal(options.cache, 'no-store')
    assert.ok(responses.length)
    return responses.shift()
  }
  try {
    return await readBoard('board', account, base, stop, (r) => pulses.push(r))
  } finally {
    globalThis.fetch = original
  }
}
const first = await load([reply(patch)])
assert.deepEqual(first.data, after)
assert.equal(first.data.archive.items[1], before.data.archive.items[2])
assert.equal(first.data.tasks[0], task)
assert.equal(requests[0][feature], '1')
assert.equal(first.tag, headers.ETag)
const old = { ETag: '"old"', 'X-Orbit-Delta': '1' }
const { archiveDelta, ...plain } = patch
const retained = await load([reply({ ...plain, keepArchive: true }, old)])
assert.equal(retained.data.archive, before.data.archive)
assert.deepEqual(
  (await load([reply({ ...plain, fields: { ...fields, archive: after.archive } }, old)])).data,
  after,
)
assert.equal(await load([new Response(null, { status: 304 })]), null)
for (const base of [
  null,
  { ...before, data: fields },
  { ...before, data: { ...before.data, profileWarning: true } },
  { ...before, data: { ...before.data, warning: 'busy' } },
  { ...before, data: { ...before.data, archive: { ...before.data.archive, warning: 'busy' } } },
]) {
  await load([reply(after, {})], base)
  assert.equal(requests[0][feature], undefined)
}
await assert.rejects(load([reply(after, {})], before, token(123)), { status: 409 })
assert.deepEqual(requests[0], { 'X-Orbit-View': token(123) })
const damaged = [
  [{ ...patch, base: 'outdated' }],
  [{ ...patch, fields: { ...fields, profileWarning: true } }],
  [{ ...patch, keepArchive: true }],
  [{ ...patch, fields: { ...fields, archive: after.archive } }],
  [{ ...patch, fields: { ...fields, view: token(77) } }],
  [{ ...patch, fields: { ...fields, projects: [] } }],
  [{ ...patch, pieces: [], size: 0 }],
  [{ ...patch, pieces: [{ ...task, project: token(19) }] }],
  [patch, old],
  [patch, { [feature]: '1' }],
  [plain, headers],
  ...[
    null,
    { ...archiveDelta, size: 1 },
    { ...archiveDelta, fields: { ...meta, files: -1 } },
    { ...archiveDelta, fields: { ...meta, warning: 'busy' } },
    ...[
      [
        [0, 2],
        [1, 1],
      ],
      [[0, 4]],
      [[0, -1]],
      [[0.3, 3]],
      [[9999, 3]],
      [photo(3), [1, 2]],
      [null, [0, 2]],
      [{ ...photo(6), snapshot: {} }, [0, 2]],
    ].map((pieces) => ({ ...archiveDelta, pieces })),
  ].map((archiveDelta) => [{ ...patch, archiveDelta }]),
]
for (const [bad, h = headers] of damaged) {
  const fresh = await load([
    reply(bad, { ...h, 'X-Orbit-Dialogue': 'stale' }),
    reply(after, { 'X-Orbit-Dialogue': 'fresh' }),
  ])
  assert.deepEqual(fresh.data, after)
  assert.deepEqual(requests.slice(1), [{ 'X-Orbit-View': view }])
  assert.deepEqual(pulses, ['fresh'])
}
await assert.rejects(load([reply(plain), reply(plain)]))
assert.equal(requests.length, 2)
const stopped = new AbortController()
stopped.abort()
await assert.rejects(load([reply(plain)], before, view, stopped.signal), { name: 'AbortError' })
assert.equal(requests.length, 1)
assert.deepEqual(before.data.archive.items, [1, 2, 3].map(photo))

await fixture(async ({ phone, advance, call }) => {
  const p = await phone()
  const before = await call('board')
  await p.locator('.mobile-nav').getByText('画廊', { exact: true }).click()
  await p.locator('.archive-card').first().waitFor()
  await p.getByLabel('搜索归档图片').fill('暖色校样')
  const path = (r) => new URL(r.url()).pathname === '/api/board'
  const next = p.waitForResponse((r) => path(r) && r.headers()['x-orbit-archive-delta'] === '1')
  const extra = []
  p.on('request', (r) => {
    if (path(r) && !r.headers()['if-none-match']) extra.push('full')
  })
  await advance('extra')
  const incoming = await next
  const body = await incoming.json()
  assert.equal(body.archiveDelta.size, before.archive.items.length + 1)
  assert.equal(body.archiveDelta.pieces.filter((row) => !Array.isArray(row)).length, 1)
  assert(!body.fields.archive)
  const newPhoto = body.archiveDelta.pieces.find((row) => !Array.isArray(row))
  await p.getByLabel('搜索归档图片').fill('试排暖色版')
  await p
    .locator('.archive-card img[src*="' + newPhoto.id + '"]')
    .first()
    .waitFor({ state: 'attached' })
  assert.deepEqual(extra, [])
  const current = await call('board')
  const baseline = { data: before, tag: incoming.request().headers()['if-none-match'] }
  assert.deepEqual((await load([reply(body, incoming.headers())], baseline, before.view)).data, current)
  console.log(
    '✓ phone photo manifest delta, full reconstruction, removed rows, old versions, malformed data and bounded retries',
  )
})
