// Disposable phone and synthetic hub. No account, desktop or permission changes.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ phone, call }) => {
  const page = await phone()
  const board = await call('board')
  const [sky, sea, museum] = ['星图工作室', '潮汐观测站', '微型博物馆'].map((name) =>
    board.projects.find((p) => p.name === name),
  )
  const now = Math.floor(Date.now() / 60000) * 60000
  const day = 86400000
  const hour = day / 24
  const all = ['execute', 'interrupt', 'approve']
  const projects = [sky, sea, museum]
  const add = (name) => {
    const p = { ...sky, name, id: 'private-id-' + projects.length }
    projects.push(p)
    return p
  }
  const other = add('缺少手机授权')
  const expired = add('信任已过期')
  const temporaryOnly = add('仅有临时控制')
  const malformed = add('范围不完整')
  const hidden = add('D:/private-location/docs')
  const copies = Array.from({ length: 18 }, (_, i) =>
    add(
      '夜空图册 · Atlas ' +
        String(i + 1).padStart(2, '0') +
        (i === 16 ? ' · ' + '北方大熊座'.repeat(11) : ''),
    ),
  )
  let revision = 0,
    scenario = 'initial'
  const rule = (p, until, trustedRights, extras = {}) => ({
    project: p.id,
    until,
    rights: trustedRights,
    mode: 'trusted',
    trustedUntil: until,
    trustedRights,
    reason: 'private-reason',
    tasks: [],
    ticket: 'private-offer-' + revision,
    ...extras,
  })
  function hub() {
    revision++
    const active = scenario === 'restrict' ? ['execute'] : revision % 2 ? all : [...all].reverse()
    const rows = [
      rule(sky, now + day, active, { mode: 'active', until: now + 4 * hour }),
      rule(sea, now + (scenario === 'later' ? 11 : 3) * day, ['execute', 'approve'], {
        mode: 'temporary',
        until: now + 2 * hour,
        rights: ['execute', 'interrupt'],
      }),
      rule(museum, now + 7 * day, ['execute', 'interrupt']),
      rule(expired, now, all),
      rule(temporaryOnly, now + hour, all, { mode: 'temporary', trustedUntil: 0, trustedRights: [] }),
      rule(malformed, now + 11 * day, ['unknown']),
      rule(hidden, now + 7 * day + 1, ['execute']),
      ...copies.map((p, i) => rule(p, now + (i + 12) * day, i % 2 ? ['execute'] : ['execute', 'approve'])),
    ]
    if (scenario === 'expire') rows[0].until = now + 1500
    return {
      local: false,
      serverTime: scenario === 'unknown' ? undefined : now,
      activeProject: sky.id,
      activeTask: '',
      temporaryProject: sea.id,
      temporaryUntil: now + 2 * hour,
      devices: [],
      setup: '',
      free: 0,
      projects: rows.filter((r) => scenario !== 'revoke' || r.project !== sea.id).reverse(),
    }
  }
  const writes = []
  await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, projects, tasks: [] } }))
  await page.route('**/api/control/**', (r) => {
    const req = r.request(),
      op = req.url().split('/api/control/')[1]
    const send = (json) => r.fulfill({ json })
    if (op === 'summary')
      return send({
        hub: true,
        projects: [sky, sea].map((p) => ({
          project: p.id,
          enabled: true,
          trusted: true,
          parked: p === sea,
          rev: 'sample',
        })),
      })
    if (op === 'hub') {
      assert.deepEqual(req.postDataJSON(), {})
      return send(hub())
    }
    writes.push(op)
    return r.abort()
  })
  await page.reload()
  await page.locator('.mobile-nav .command-nav').click()
  const show = button(page, '查看信任详情')
  const view = page.getByRole('dialog', { name: '本手机的项目信任' })
  const rows = view.locator('.tm-read')
  const row = (p) => rows.filter({ hasText: p.name })
  const search = view.getByLabel('搜索信任项目')
  const soon = view.getByRole('button', { name: /7 天内到期/ })
  const access = view.getByLabel('筛选长期信任权限')
  const reset = button(view, '重置筛选')
  const more = view.getByRole('button', { name: /^显示更多项目/ })
  const quantity = async (n) => assert.equal(await rows.count(), n)
  const enter = async () => {
    await show.click()
    await search.waitFor()
    assert.equal(await search.inputValue(), '')
    assert.equal(await soon.getAttribute('aria-pressed'), 'false')
    assert.equal(await access.inputValue(), '')
  }
  const poll = async (next) => {
    scenario = next
    await page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  }
  const shot = async (tag, width, height) => {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    await view.locator('.popup-body').evaluate((el) => {
      document.activeElement?.blur()
      el.scrollTop = 0
    })
    await inspect(page)
    const overflow = await view.evaluate((dialog) =>
      [
        ...dialog.querySelectorAll(
          '.pt-tools,.pt-options,.pt-count,.pt-entry,.pt-name,.pt-rights,.pt-live,.pt-list button',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [])
    if (tag && process.env.ORBIT_840_SHOTS)
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_840_SHOTS + '/' + tag + '840.webp')
  }
  await enter()
  await quantity(8)
  await view.getByText('长期信任 · 匹配 22 / 22 项').waitFor()
  const date = (locator) => locator.locator('time').getAttribute('datetime')
  const label = (p, name) => row(p).getByRole('group', { name, exact: true })
  assert.equal(await date(label(sky, '本次接管')), new Date(now + 4 * hour).toISOString())
  assert.equal(await date(label(sky, '长期信任')), new Date(now + day).toISOString())
  assert.equal(await date(label(sea, '临时控制')), new Date(now + 2 * hour).toISOString())
  assert.equal(await date(label(sea, '长期信任')), new Date(now + 3 * day).toISOString())
  assert.match(await label(sea, '长期信任').innerText(), /单次审批/)
  assert.doesNotMatch(await label(sea, '长期信任').innerText(), /暂停本轮|中断与排队/)
  assert.match(await label(sea, '临时控制').innerText(), /中断与排队/)
  assert.doesNotMatch(await label(sea, '临时控制').innerText(), /审批/)
  await shot('trustphone', 390, 850)
  await more.click()
  await quantity(16)
  await more.click()
  await quantity(22)
  const content = await view.evaluate((el) => el.outerHTML)
  for (const text of [
    other.name,
    expired.name,
    temporaryOnly.name,
    malformed.name,
    'private-',
    sky.id,
    sea.id,
  ])
    assert(!content.includes(text))
  assert.equal(await view.getByRole('button', { name: /撤销|续期|收窄权限|确认|接管任务/ }).count(), 0)
  await soon.press('Enter')
  await quantity(3) // The seven-day boundary is inclusive. A millisecond later is outside.
  await access.selectOption('interrupt')
  await quantity(2)
  assert.equal(await row(sea).count(), 0)
  await access.selectOption('approve')
  await quantity(2)
  await search.fill('潮　汐')
  await quantity(1)
  await poll('initial') // Identical scope, reordered rights and a new ticket keep the search.
  assert.equal(await search.inputValue(), '潮　汐')
  await quantity(1)
  await access.selectOption('only')
  await view.getByText('没有符合筛选条件的项目').waitFor()
  await reset.click()
  await quantity(8)
  await search.fill('ＡＴＬＡＳ  １７')
  await quantity(1)
  await shot('', 320, 660)
  await button(view, '清除项目搜索').click()
  await search.fill('private-location')
  await quantity(0)
  await reset.click()
  await soon.click()
  await access.selectOption('approve')
  await shot('trustnarrow', 320, 850)
  await button(view, '返回').click()
  await page.locator('.theme-btn').click()
  await enter()
  await search.fill('潮汐')
  await shot('trustnight', 390, 840)

  // Server scope changes close the old read-only view even if other projects survive.
  await poll('later')
  await view.waitFor({ state: 'detached' })
  await enter()
  await soon.click()
  assert.equal(await row(sea).count(), 0) // Temporary expiry is independent of trust.
  await poll('restrict')
  await view.waitFor({ state: 'detached' })
  await enter()
  assert.doesNotMatch(await row(sky).innerText(), /单次审批|暂停本轮/)
  await poll('revoke')
  await view.waitFor({ state: 'detached' })
  await enter()
  await search.fill(sea.name)
  await quantity(0)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await view.waitFor({ state: 'detached' })
  scenario = 'expire'
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await enter()
  await view.waitFor({ state: 'detached', timeout: 3000 })
  scenario = 'unknown'
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForResponse((r) => r.url().endsWith('/api/control/hub'))
  await show.waitFor({ state: 'detached' })
  assert.deepEqual(writes, [])
  assert.equal(
    await page.evaluate(() =>
      [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(
        (text) => text.includes('ＡＴＬＡＳ') || text.includes('private-offer'),
      ),
    ),
    false,
  )
  console.log(
    '✓ read-only phone trust: 22 projects, independent grants, filtering, privacy, expiry and revocation',
  )
}, 'control')
