// Only the isolated archive fixture. Hold back synthetic versions so we
// can replay them independently of their filename, clock time or list order.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call, advance }) => {
  const mobile = await phone()
  const board = await call('board')
  const all = board.archive.items
  const moon = all.filter((p) => p.name === '环月海报.png')
  const tide = all.filter((p) => p.name === '潮位曲线.png')
  assert.equal(moon.length, 4)
  assert.equal(tide.length, 3)
  const first = all.filter((p) => ![moon[0], moon[1], tide[0]].includes(p))
  const received = all.map((p) =>
    p === moon[1] ? { ...p, snapshot: { ...p.snapshot, captured: p.snapshot.captured - 20 * 86400000 } } : p,
  )
  await advance('extra')
  const next = await call('board')
  const extra = next.archive.items.find((p) => !all.some((old) => old.id === p.id))
  assert.ok(extra)
  const exercise = async (page, small) => {
    const gallery = page.locator('.archive-page')
    const bar = gallery.locator('.aa-wrap')
    const trigger = bar.locator('.aa-toggle')
    const amount = (n) =>
      bar
        .locator('.aa-toggle b')
        .filter({ hasText: new RegExp('^' + n + '$') })
        .waitFor()
    const back = button(bar, '返回原筛选')
    const mark = (n) => button(bar, '标记 ' + n + ' 个为已查看')
    const project = gallery.getByLabel('筛选项目')
    const search = gallery.getByLabel('搜索归档图片')
    const role = gallery.getByLabel('图片类型')
    const inspector = page.locator('.archive-inspector:visible')
    const activeVersion = inspector.locator('.archive-version[aria-pressed=true] b')
    const card = (name) => gallery.locator('.archive-select').filter({ hasText: name })
    const close = async () => {
      if (!small) return
      await button(inspector, '关闭版本详情').click()
      await page.locator('.archive-sheet').waitFor({ state: 'detached' })
    }
    const enter = async () => {
      await page
        .locator(small ? '.mobile-nav' : '.main-nav')
        .getByText(small ? '画廊' : '成果画廊', { exact: true })
        .click()
      await gallery.waitFor()
    }
    const shot = async (width, height, label) => {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => window.scrollTo(0, 0))
      await inspect(page)
      const over = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            '.archive-page,.archive-layout,.archive-caption,.archive-card,.archive-tools,.aa-wrap,.aa-toggle,.aa-mark,.archive-filters,.archive-sheet,.archive-tray',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(over, [], width + 'px ' + JSON.stringify(over))
      if (label && process.env.ORBIT_ARRIVAL_SHOTS) {
        await page.locator('.signal-toast').waitFor({ state: 'detached' })
        await page.mouse.move(0, 0)
        await page.evaluate(async () => {
          await Promise.all(
            Array.from(document.querySelectorAll('.archive-page img'))
              .filter((img) => img.getBoundingClientRect().top < innerHeight)
              .map((img) => img.decode().catch(() => {})),
          )
        })
        await sharp(await page.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_ARRIVAL_SHOTS + '/new' + label + '950.webp')
      }
    }

    let data,
      revision = 0
    const writes = []
    const manifest = (items, options = {}) => ({ ...next, archive: { ...next.archive, items }, ...options })
    data = manifest(first, { archive: { ...board.archive, items: [], warning: '档案尚未就绪' } })
    await page.route('**/api/board*', (r) =>
      r.fulfill({ json: data, headers: { 'x-sample': '' + revision } }),
    )
    page.on('request', (r) => {
      if (r.method() !== 'GET' && /\/api\/(archive|project)\//.test(r.url())) writes.push(r.url())
    })
    const sync = async (items, options) => {
      data = manifest(items, options)
      revision++
      const got = page.waitForResponse((r) => r.headers()['x-sample'] === String(revision))
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await got
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
    }
    await page.reload()
    await enter()
    await gallery.getByText('档案尚未就绪').waitFor()
    assert.equal(await bar.count(), 0)
    await sync([])
    assert.equal(await bar.count(), 0)
    await sync(first)
    await amount(0)
    await sync([...first].reverse().map((p) => ({ ...p, name: '临时更名.png' })))
    await amount(0)
    await sync(first)
    await amount(0)

    await project.selectOption(moon[0].project)
    await role.selectOption('auto')
    await search.fill('环月')
    await card('环月海报').click()
    await inspector.locator('.archive-version').last().click()
    await activeVersion.filter({ hasText: 'V01' }).waitFor()
    const before = await inspector.getByLabel('对比基准').inputValue()
    const storage = () =>
      page.evaluate(() => JSON.stringify(Object.keys(localStorage).concat(Object.keys(sessionStorage))))
    const keys = await storage()
    const oldFocus = await activeVersion.evaluate((el) => el.closest('button') === document.activeElement)
    await sync(received)
    await amount(2)
    assert.equal(await activeVersion.innerText(), 'V01')
    assert.equal(await inspector.locator('.aa-new').count(), 2)
    if (oldFocus)
      assert.ok(await activeVersion.evaluate((el) => el.closest('button') === document.activeElement))
    assert.equal(await inspector.locator('.archive-version').count(), 4)
    assert.equal(await inspector.getByLabel('对比基准').inputValue(), before)
    await close()
    await shot(small ? 390 : 1440, small ? 868 : 980, small ? 'phone' : undefined)
    await trigger.focus()
    const scroll = await page.evaluate(() => {
      window.scrollBy(0, 80)
      return window.scrollY
    })
    await trigger.press('Enter')
    await back.waitFor()
    await mark(2).waitFor()
    assert.match(await bar.innerText(), /筛选外还有 1 个/)
    assert.equal(await gallery.locator('.archive-card').count(), 1)
    if (small) await card('环月海报').click()
    await activeVersion.filter({ hasText: 'V04' }).waitFor()
    assert.equal(await inspector.locator('.archive-version').count(), 4)
    if (small) await shot(390, 890, 'chain')
    await inspector.getByLabel('对比基准').selectOption(moon[3].id)
    await inspector.locator('.archive-compare').click()
    await page.locator('.gallery').waitFor()
    await button(page.locator('.gallery'), '关闭图片').click()
    await page.locator('.gallery').waitFor({ state: 'detached' })
    await close()
    await button(gallery, '清除筛选').click()
    await mark(3).waitFor()
    await project.selectOption(tide[0].project)
    await mark(1).waitFor()
    await search.fill('没有此图')
    await gallery.getByText('当前筛选暂无新增版本').waitFor()
    await back.press('Enter')
    await amount(2)
    assert.ok(await trigger.evaluate((el) => document.activeElement === el))
    assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - scroll) < 3)
    assert.equal(await project.inputValue(), moon[0].project)
    assert.equal(await search.inputValue(), '环月')
    assert.equal(await role.inputValue(), 'auto')
    assert.equal(await storage(), keys)
    if (!small) {
      assert.equal(await activeVersion.innerText(), 'V01')
      assert.equal(await inspector.getByLabel('对比基准').inputValue(), before)
    }
    await button(gallery, '清除筛选').click()
    await amount(3)
    if (small) await shot(390, 920, 'entry')
    await gallery.getByLabel('归档日期').selectOption('week')
    await amount(2)
    await gallery.getByLabel('归档日期').selectOption('all')
    await amount(3)
    await trigger.click()
    await mark(3).waitFor()
    await button(gallery, '版本演进').click()
    assert.equal(await gallery.locator('.archive-story').count(), 2)
    assert.equal(await gallery.locator('.archive-shot').count(), 3)
    await button(gallery, '按轮次').click()
    assert.equal(await gallery.locator('.archive-shot').count(), 3)
    await button(gallery, '瀑布流').click()
    assert.equal(await gallery.locator('.archive-card').count(), 2)
    await button(gallery, '网格').click()
    if (small) {
      await page.locator('.theme-btn').click()
      for (const width of [320, 358, 376, 420, 675]) await shot(width, width === 675 ? 320 : 786)
      await shot(390, 882, 'dark')
      await page.locator('.theme-btn').click()
    } else await shot(1440, 1180, 'wide')

    await back.click()
    await button(gallery, '自由对比').click()
    await card('环月海报').click()
    await card('潮位曲线').click()
    const slots = () =>
      gallery.locator('.archive-slot img').evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')))
    const pair = await slots()
    assert.equal(pair.length, 2)
    await trigger.click()
    await project.selectOption(moon[0].project)
    await mark(2).click()
    await amount(1)
    assert.deepEqual(await slots(), pair)
    await button(gallery, '退出自由对比').click()
    await trigger.click()
    await mark(1).click()
    await amount(0)
    await sync([...received, { ...extra, task: 'no-access' }])
    await amount(0)
    await sync([...received, extra, extra])
    await amount(0)
    await sync(received)
    await amount(0)

    await button(gallery, '制作图册').click()
    const album = page.getByRole('dialog', { name: '制作图册', exact: true })
    await album.locator('.ae-tile').first().click()
    const chosen = album.locator('.ae-tile[aria-pressed=true] img')
    const image = await chosen.getAttribute('src')
    await sync([extra, ...received])
    await amount(1)
    assert.equal(await chosen.getAttribute('src'), image)
    await button(album, '关闭图册').click()
    await trigger.click()
    await sync(received)
    await gallery.getByText('当前筛选暂无新增版本').waitFor()
    assert.equal(await bar.locator('.aa-mark').count(), 0)
    await back.click()
    await amount(0)
    await sync(first, { warning: 'busy' })
    await bar.waitFor({ state: 'detached' })
    await sync(all)
    await amount(0)
    await sync([extra, ...all])
    await amount(1)
    await trigger.click()
    if (small) await card('环月海报').click()
    await sync([extra, ...all], { archive: { ...next.archive, warning: '暂时无法核对' } })
    await bar.waitFor({ state: 'detached' })
    if (small) {
      assert.equal(await activeVersion.innerText(), 'V05')
      assert.equal(await inspector.locator('.aa-new').count(), 0)
      await close()
    }
    await sync(all)
    await amount(0)
    await sync([extra, ...all])
    await amount(1)
    await page
      .locator(small ? '.mobile-nav' : '.main-nav')
      .getByText(small ? '总览' : '任务总览', { exact: true })
      .click()
    await gallery.waitFor({ state: 'detached' })
    await enter()
    await amount(0)
    if (small) {
      const info = await page.request.get(new URL('/api/info', page.url()).href).then((r) => r.json())
      const access = { ...info }
      await page.route('**/api/info', (r) => r.fulfill({ json: access }))
      await sync(first, { warning: 'busy' })
      await sync(first)
      await amount(0)
      await sync(all)
      await amount(3)
      access.verification = 'chatgpt'
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.locator('.orbit-hero').waitFor()
      await enter()
      await amount(0)
      access.verification = undefined
      await page.reload()
      await enter()
      await gallery.locator('.archive-card').first().waitFor()
      assert.equal(await bar.count(), 0)
      Object.assign(access, info, { view: 'd'.repeat(24) })
      data = { ...data, view: access.view }
      await page.reload()
      await enter()
      await amount(0)
    } else {
      await sync([], { archive: { ...board.archive, items: [], files: 0, bytes: 0 } })
      await gallery.getByText('还没有归档图片').waitFor()
      await sync(all)
      await amount(0)
    }
    assert.deepEqual(writes, [])
    assert.doesNotMatch(await bar.innerText(), /[0-9a-f]{24}/i)
  }
  await exercise(pc, false)
  await exercise(mobile, true)
  console.log(
    '✓ Archive session arrivals, duplicate names, filtered reads, version chain, selections, focus, warnings, reset, 320px and dark',
  )
})
