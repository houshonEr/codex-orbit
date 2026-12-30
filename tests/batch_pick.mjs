// Exercise the real batch sheet against a loopback-only, changing inventory.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc: p, call }) => {
  const board = await call('board')
  const host = board.projects.find((v) => v.name === '星图工作室')
  const baseline = await call('control/status', { project: host.id })
  const id = (i) => i.toString(16).padStart(24, '0')
  const names = [
    '极地气候观测站',
    '星图图鉴 · 视觉',
    '星图图鉴 · 版式',
    '潮汐实验室',
    '潮汐实验室',
    '日晷校时工具',
    '群星编目',
    '古航线复原',
    '夜间观测报告 · ' + 'WideTitle'.repeat(16),
    'D:\\private-name\\hidden-demo',
    id(421),
  ]
  const extra = names.map((name, i) => ({ ...host, id: id(10 + i), name }))
  const devices = [
    { id: id(101), name: '演示手机', os: 'iOS' },
    { id: id(102), name: '演示手机', os: 'iOS' },
    { id: id(103), name: '192.0.2.15', os: 'iOS' },
    { id: id(104), name: 'LongDevice'.repeat(15), os: 'iOS' },
  ]
  const enrolled = new Set([host.id])
  const writes = []
  let free = 5,
    setup = 'e'.repeat(32),
    reverse = false,
    drop = false
  const hub = () => ({
    local: true,
    serverTime: Date.now(),
    activeProject: '',
    activeTask: '',
    devices,
    setup,
    free,
    projects: [host, ...(reverse ? [...extra].reverse() : extra)].map(({ id: project }) => ({
      project,
      mode: enrolled.has(project) ? 'trusted' : 'available',
      rights: enrolled.has(project) ? ['execute'] : [],
      until: enrolled.has(project) ? Date.now() + 86400000 : 0,
      reason: '',
      tasks: [],
      ticket: '',
    })),
  })
  await p.route('**/api/board*', async (route) => {
    const headers = route.request().headers()
    delete headers['if-none-match']
    delete headers['x-orbit-delta']
    const response = await route.fetch({ headers })
    if (response.status() !== 200) return route.fallback()
    const value = await response.json()
    return route.fulfill({ response, json: { ...value, projects: [...value.projects, ...extra] } })
  })
  await p.route('**/api/control/**', async (route) => {
    const op = route.request().url().split('/api/control/')[1]
    const fields = route.request().postDataJSON()
    if (op === 'summary')
      return route.fulfill({
        json: {
          hub: true,
          projects: [
            {
              project: host.id,
              hub: false,
              enabled: false,
              trusted: true,
              waiting: 0,
              queued: 0,
              running: 0,
              canExecute: false,
              rev: 'fixture',
            },
          ],
        },
      })
    if (op === 'status') return route.fulfill({ json: { ...baseline, project: fields.project } })
    if (op === 'hub') return route.fulfill({ json: hub() })
    writes.push({ op, fields })
    if (op !== 'trust/batch' || drop) return route.abort()
    fields.projects.forEach((id) => enrolled.add(id))
    free -= fields.projects.length
    setup = 'a'.repeat(32)
    return route.fulfill({ json: hub() })
  })
  await p.clock.install()
  await p.reload()
  await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
  await button(p, '全项目任务台').click()
  const modal = p.getByRole('dialog')
  const open = () => button(p, '批量信任项目').click()
  const search = modal.getByLabel('搜索可添加项目')
  const pick = modal.getByLabel('选择已批准的手机')
  const checked = modal.locator('.bp-list input:checked')
  const review = button(modal, '核对设置')
  const confirm = button(modal, '确认批量信任')
  const back = button(modal, '返回修改')
  const count = async (n) => assert.equal(await modal.locator('.bp-heading strong').textContent(), String(n))
  const layout = async (name) => {
    await inspect(p)
    const over = await modal
      .locator('.bp-pick,.bp-search,.bp-list,.bp-review,.ct-check,.ct-line,.ct-route')
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
      )
    assert.deepEqual(over, [])
    const out = process.env.ORBIT_850_SHOTS
    if (!name || !out) return
    await mkdir(out, { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 93 })
      .toFile(out + '/' + name + '850.webp')
  }
  const poll = async () => {
    const done = Promise.all([p.waitForResponse('**/api/board*'), p.waitForResponse('**/api/control/hub')])
    await p.clock.fastForward(5100)
    await done
    await p.waitForTimeout(130)
  }
  await p.setViewportSize({ width: 1260, height: 960 })
  await open()
  await search.waitFor()
  assert.equal(await modal.locator('input:checked').count(), 0)
  assert.equal(await pick.inputValue(), '')
  assert.equal(await modal.locator('.bp-list label').count(), extra.length)
  assert.doesNotMatch(await modal.innerHTML(), /private-name|192\.0\.2\.15|[a-f\d]{24}|星图工作室/)
  assert.equal(await modal.getByText(/同名 . · 潮汐实验室/).count(), 2)
  assert.equal(new Set(await pick.locator('option').allTextContents()).size, 5)
  await button(modal, '选择前 5 个未选项').click()
  await count(5)
  assert.equal(await modal.locator('.bp-list input:disabled').count(), extra.length - 5)
  await search.fill('潮汐')
  await button(modal, '取消当前选择').click()
  await count(3)
  await button(modal, '另有 3 项已选 · 查看全部已选').click()
  assert.equal(await checked.count(), 3)
  await button(modal, '取消当前选择').click()
  await modal.getByText('尚未选择项目').waitFor()
  await button(modal, '清除筛选').click()
  await pick.selectOption({ index: 1 })
  await search.fill('没有这条记录')
  await modal.getByText('没有匹配的项目').waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await search.fill('极地')
  await search.press('ArrowDown')
  await p.keyboard.press('Space')
  await count(1)
  await search.fill('星 图')
  await button(modal, '全选筛选结果').click()
  await count(3)
  assert.equal(await checked.count(), 2)
  assert.equal(await review.isDisabled(), true)
  await search.fill('星图')
  await modal.getByLabel(/执行 · 必选/).check()
  await modal.getByLabel(/仅处理单次请求/).check()
  await button(modal, '90 天').click()
  await layout('batchwide')
  await review.click()
  await modal.getByText('含筛选时未显示的 1 项').waitFor()
  await modal.locator('.ct-route').filter({ hasText: names[0] }).getByText('筛选外').waitFor()
  assert.deepEqual(await modal.locator('.bp-review strong').allTextContents(), names.slice(0, 3))
  await layout('batchreview')
  await back.click()
  assert.equal(await search.inputValue(), '星图')
  await button(modal, '只看已选').click()
  assert.equal(await checked.count(), 2)
  await button(modal, '另有 1 项已选 · 查看全部已选').click()
  assert.equal(await checked.count(), 3)
  await review.click()
  reverse = true
  await poll()
  assert.equal(await confirm.isEnabled(), true)
  assert.deepEqual(await modal.locator('.bp-review strong').allTextContents(), names.slice(0, 3))
  reverse = false
  // Observe ordinary polls, not a reconnect. Restoring the previous snapshot
  // must never re-enable a confirmation that was once invalidated.
  async function expire(change, restore) {
    await confirm.waitFor()
    assert.equal(await confirm.isEnabled(), true)
    change()
    await poll()
    await modal.getByText(/请返回重新核对/).waitFor()
    assert.equal(await confirm.isDisabled(), true)
    assert.equal(await modal.locator('.bp-review').count(), 0)
    restore()
    await poll()
    assert.equal(await confirm.isDisabled(), true)
    await back.click()
    assert.equal(writes.length, 0)
  }
  await expire(
    () => free++,
    () => free--,
  )
  await review.click()
  await expire(
    () => (setup = 'f'.repeat(32)),
    () => (setup = 'e'.repeat(32)),
  )
  await review.click()
  await expire(
    () => (devices[0].name = '替代设备'),
    () => (devices[0].name = '演示手机'),
  )
  assert.equal(await pick.inputValue(), '')
  await pick.selectOption({ index: 1 })
  await review.click()
  await expire(
    () => (devices[0].id = id(111)),
    () => (devices[0].id = id(101)),
  )
  assert.equal(await pick.inputValue(), '')
  await pick.selectOption({ index: 1 })
  await review.click()
  await expire(
    () => (extra[2].name = '改名项目'),
    () => (extra[2].name = names[2]),
  )
  await count(2)
  await review.click()
  await expire(
    () => (extra[1].id = id(54)),
    () => (extra[1].id = id(11)),
  )
  await count(1)
  await review.click()
  await expire(
    () => enrolled.add(extra[0].id),
    () => enrolled.delete(extra[0].id),
  )
  await count(0)
  assert.equal(await review.isDisabled(), true)
  await button(modal, '取消').click()
  await p.locator('.theme-btn').click()
  await open()
  await p.setViewportSize({ width: 320, height: 680 })
  await pick.selectOption({ index: 4 })
  await search.fill('WideTitle')
  await modal.locator('.bp-list input').check()
  await modal.getByLabel(/执行 · 必选/).check()
  await layout()
  await review.click()
  await modal.getByText(/LongDevice/).waitFor()
  await layout()
  await back.click()
  await pick.selectOption({ index: 2 })
  await button(modal, '取消当前选择').click()
  await search.fill('潮汐')
  await modal.getByLabel('同名 2 · 潮汐实验室').check()
  await search.fill('星图')
  await button(modal, '全选筛选结果').click()
  await p.setViewportSize({ width: 390, height: 990 })
  await layout('batchnarrow')
  await review.click()
  await p.evaluate(() => window.dispatchEvent(new Event('offline')))
  await modal.getByText(/请返回重新核对/).waitFor()
  const restored = p.waitForResponse('**/api/control/hub')
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await restored
  await p.waitForTimeout(120)
  assert.equal(await confirm.isDisabled(), true)
  await back.click()
  await review.click()
  assert.deepEqual(await modal.locator('.bp-review strong').allTextContents(), [
    '同名 2 · 潮汐实验室',
    names[1],
    names[2],
  ])
  assert.equal(writes.length, 0)
  const ticket = setup
  await confirm.click()
  await p.getByText(/已为 3 个项目设置/).waitFor()
  assert.deepEqual(writes, [
    {
      op: 'trust/batch',
      fields: {
        ticket,
        projects: [id(14), id(11), id(12)],
        device: id(102),
        rights: ['execute'],
        days: 30,
        confirm: true,
      },
    },
  ])
  assert.equal(enrolled.has(host.id), true)
  // Dropped acknowledgement. A new read of the same scope must never
  // re-arm the confirmation or send again on its own.
  drop = true
  await open()
  await pick.selectOption({ index: 1 })
  await search.fill('极地')
  await modal.locator('.bp-list input').check()
  await modal.getByLabel(/执行 · 必选/).check()
  await review.click()
  await confirm.click()
  await modal.getByText(/未收到回执/).waitFor()
  await poll()
  assert.equal(await confirm.isDisabled(), true)
  assert.equal(writes.length, 2)
  assert.deepEqual(writes[1].fields.projects, [id(10)])
  console.log(
    'Batch picker: visible scope, hidden choices, identity changes, reconnect and exact submission passed.',
  )
}, 'control')
