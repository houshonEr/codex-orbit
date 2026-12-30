// The archive and the two browser identities are disposable loopback fixtures.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const mobile = await phone()
  const pick = (name, version) =>
    board.archive.items.find((item) => item.name === name && item.snapshot.version === version)
  const moon = pick('环月海报.png', 4)
  const before = pick('环月海报.png', 3)
  const tide = pick('潮位曲线.png', 3)
  assert(moon && before && tide)
  const source = (item, data = board) => data.tasks.find((task) => task.id === item.task)
  const project = (item, data = board) => data.projects.find((p) => p.id === item.project)
  const name = '观测展板.png'
  const dialog = (p) => p.getByRole('dialog', { name: '核对来源' })
  const trigger = (p) => p.locator('.go-trigger')
  const tab = (p, letter) => button(dialog(p), '核对 ' + letter + ' 图来源')
  // The existing polling loop advances only the dashboard recap timestamp.
  // Keep all other fields, in particular the full set of read markers.
  const stored = (p) =>
    p.evaluate(() =>
      [localStorage, sessionStorage].map((store) =>
        Object.fromEntries(
          Object.entries(store).map(([key, value]) => {
            if (!key.startsWith('orbit.recap.')) return [key, value]
            const recap = JSON.parse(value)
            delete recap.at
            return [key, recap]
          }),
        ),
      ),
    )
  const side = (p) => dialog(p).locator('.go-scroll')
  const select = (p, item) =>
    p.locator('.archive-turn .archive-shot').filter({ has: p.locator('img[src*="/' + item.id + '?"]') })
  const stageState = (p) =>
    p.evaluate(() => ({
      source: [...document.querySelectorAll('.compare-pickers button[aria-pressed]')].map((b) => [
        b.title,
        b.getAttribute('aria-pressed'),
      ]),
      zoom: document.querySelector('.zoom-label')?.textContent,
      frames: [...document.querySelectorAll('.image-stage img,.diff-field>div')].map((img) => [
        img.getAttribute('src'),
        img.style.transform,
      ]),
      sliders: [...document.querySelectorAll('.gallery input')].map((input) => input.value),
      mode: document.querySelector('.gallery-modes [aria-pressed=true]')?.textContent,
      location: [location.href, history.length, JSON.stringify(history.state)],
      active: document.querySelector('.filmstrip [aria-pressed=true]')?.title,
    }))
  const physical = (p) =>
    p.evaluate(() =>
      [
        ...document.querySelectorAll(
          'dialog.gallery header,.gallery-inside,.go-trigger,.go-layout,.go-switch,.go-switch button,.go-return,.go-scroll,.go-counts,.go-top,.go-project,.go-relation,.go-version,.go-stale',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
  const show = async (p, width, height, tag = '') => {
    await p.setViewportSize({ width, height })
    await p.mouse.move(1, 1)
    await inspect(p)
    assert.deepEqual(await physical(p), [])
    if (!tag || process.env.ORBIT_480_SHOTS !== '1') return
    const folder = '.local/v480'
    await mkdir(folder, { recursive: true })
    await sharp(await p.screenshot({ animations: 'disabled' }))
      .webp({ quality: 94 })
      .toFile(folder + '/' + tag + '480.webp')
  }
  const layout = async (p) => {
    for (const [width, height] of [
      [320, 632],
      [350, 628],
      [375, 744],
      [430, 772],
      [540, 320],
      [844, 390],
      [1024, 768],
    ]) {
      await show(p, width, height)
      const target = (await dialog(p).isVisible()) ? button(dialog(p), '返回对照') : trigger(p)
      assert.ok(
        await target.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        }),
      )
    }
  }
  const cleared = async (p) => {
    await dialog(p).waitFor({ state: 'hidden' })
    await p.waitForFunction(() => document.activeElement?.classList.contains('go-trigger'))
  }
  const open = async (p, a, b) => {
    await button(p, '按轮次').click()
    await button(p, '自由对比').click()
    await select(p, a).click()
    await select(p, b).click()
    await button(p, '开始对比').click()
    await trigger(p).waitFor()
    await p.locator('.filmstrip img').evaluateAll((nodes) => Promise.all(nodes.map((img) => img.decode())))
    await p.locator('.image-stage img').evaluateAll((nodes) => Promise.all(nodes.map((img) => img.decode())))
  }
  const verify = async (p, item, letter, data = board) => {
    const t = source(item, data)
    await side(p).getByText(t.title, { exact: false }).waitFor()
    assert.equal(await tab(p, letter).getAttribute('aria-pressed'), 'true')
    assert.equal(await side(p).locator('.go-project > span:first-of-type').innerText(), project(item).name)
    assert.equal(await side(p).locator('h3 span').innerText(), '第 ' + t.number + ' 轮')
    assert.equal(await side(p).locator('.go-version b').innerText(), 'V' + item.snapshot.version)
    const ref = await side(p).innerText()
    assert.ok(ref.includes(t.files + ' 个文件'))
    assert.ok(ref.includes('新增 ' + t.added + ' 行') && ref.includes('删除 ' + t.removed + ' 行'))
    assert.ok(ref.includes('采集于') && ref.includes('任务更新于') && ref.includes('已完成'))
    assert.ok(ref.includes(t.summary))
    assert.doesNotMatch(ref, /undefined|NaN|\[object Object\]/)
  }
  const monitor = async (p, small) => {
    let data = structuredClone(board)
    let watching = false,
      duplicate = false
    const requests = []
    const entry = (image) => data.archive.items.find((item) => item.id === image.id)
    const reset = (copy = false) => {
      data = structuredClone(board)
      duplicate = copy
      for (const item of [tide, moon, before]) entry(item).name = name
      if (copy) {
        const { width, height, digest } = moon.snapshot
        Object.assign(entry(tide).snapshot, { width, height, digest })
        Object.assign(source(tide, data), {
          title: '为海岸观测站归档环月展板',
          summary: '沿用星图工作室的青绿版海报，保留月面位置与山脊的层次。',
        })
      }
    }
    reset()
    await p.route('**/api/board*', (route) => route.fulfill({ json: data }))
    await p.route('**/api/image/**', (route) => {
      const url = route.request().url()
      if (duplicate && url.includes('/image/' + tide.id))
        return route.continue({ url: url.replace(tide.id, moon.id) })
      return route.fallback()
    })
    p.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (
        watching &&
        (/\/archive\/file\/|\/image\/|\/task\//.test(path) ||
          (req.method() !== 'GET' && !/\/(?:summary|info|pulse|status)$/.test(path)))
      )
        requests.push([req.method(), path])
    })
    const visit = async () => {
      await p.reload()
      await p
        .locator(small ? '.mobile-nav' : '.main-nav')
        .getByText(small ? '画廊' : '成果画廊', { exact: true })
        .click()
      await p.locator('.archive-page').waitFor()
    }
    const check = async () => {
      const snapshot = await stageState(p)
      const storage = await stored(p)
      watching = true
      await trigger(p).click()
      await dialog(p).waitFor()
      assert.equal(await dialog(p).locator('canvas:visible').count(), 2)
      return async () => {
        await cleared(p)
        watching = false
        assert.deepEqual(await stageState(p), snapshot)
        assert.deepEqual(await stored(p), storage)
        assert.deepEqual(requests, [])
      }
    }
    return {
      visit,
      check,
      reset,
      entry,
      get data() {
        return data
      },
    }
  }
  const desktop = await monitor(pc, false)
  // Reloading does not discard the current browser history entry. Revisit the
  // archive without closing the first comparison and reopen it from scratch.
  const leaveViewer = async (p) => {
    await button(p, '关闭图片').click()
    await p.locator('.gallery').waitFor({ state: 'detached', timeout: 3000 })
  }
  const traverse = async (p, direction) => {
    const at = p.url()
    if (direction === 'back') await p.goBack()
    else await p.goForward()
    assert.equal(p.url(), at)
    await p.locator('.archive-page').waitFor()
  }
  await desktop.visit()
  await open(pc, moon, tide)
  await trigger(pc).click()
  await dialog(pc).waitFor()
  await desktop.visit()
  await open(pc, moon, tide)
  await leaveViewer(pc)
  await button(pc, '开始对比').click()
  await trigger(pc).waitFor()
  await traverse(pc, 'back')
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await traverse(pc, 'forward')
  assert.equal(await pc.locator('.gallery,.go-panel').count(), 0)
  await button(pc, '开始对比').click()
  await leaveViewer(pc)
  await button(pc, '开始对比').click()
  await trigger(pc).waitFor()
  await button(pc, '左右并排').click()
  await show(pc, 1440, 920, 'originwide')
  const normalRestore = await desktop.check()
  await tab(pc, 'A').click()
  await show(pc, 1440, 920, 'originproof')
  await button(dialog(pc), '返回对照').click()
  await normalRestore()
  await button(pc, '放大').click()
  const stage = await pc.locator('.image-stage').boundingBox()
  await pc.mouse.move(stage.width / 4, stage.y + stage.height / 2)
  await pc.mouse.down()
  await pc.mouse.move(stage.width / 4 + 80, stage.y + stage.height / 2 + 60, { steps: 4 })
  await pc.mouse.up()
  await pc.waitForFunction(() =>
    document.querySelector('.gallery-panes img')?.style.transform.includes('80px'),
  )
  const restore = await desktop.check()
  await verify(pc, tide, 'B')
  await dialog(pc).getByText('不同项目').waitFor()
  await dialog(pc).getByText('文件同名').waitFor()
  await pc.keyboard.press('ArrowLeft')
  await verify(pc, moon, 'A')
  await pc.keyboard.press('+')
  await pc.keyboard.press('-')
  await pc.keyboard.press('Escape')
  await restore()
  await button(pc, '交换左右图片').click()
  await button(pc, '滑动对照').click()
  const divider = pc.getByLabel('调节图片分隔位置')
  await divider.press('ArrowRight')
  assert.equal(await divider.inputValue(), '51')
  const dividerRestore = await desktop.check()
  await verify(pc, moon, 'B')
  await tab(pc, 'A').click()
  await verify(pc, tide, 'A')
  await button(dialog(pc), '返回对照').click()
  await dividerRestore()
  await button(pc, '透明叠加').click()
  await pc.getByLabel('B 图不透明度').press('ArrowLeft')
  const fadeRestore = await desktop.check()
  await button(dialog(pc), '返回对照').click()
  await fadeRestore()

  const hand = await monitor(mobile, true)
  const sheet = mobile.locator('.archive-sheet')
  const inspectVersion = async () => {
    await button(mobile, '按轮次').click()
    await select(mobile, moon).click()
    await sheet.waitFor()
    await sheet.locator('.archive-compare').click()
    await trigger(mobile).waitFor()
  }
  // A mobile preview has its own details sheet underneath. A stale entry
  // from before reload must not be mistaken for either live layer.
  await hand.visit()
  await inspectVersion()
  await hand.visit()
  await inspectVersion()
  await leaveViewer(mobile)
  await sheet.waitFor()
  await button(sheet, '关闭版本详情').click()
  await sheet.waitFor({ state: 'detached', timeout: 3000 })
  await inspectVersion()
  await trigger(mobile).click()
  await dialog(mobile).waitFor()
  await traverse(mobile, 'back')
  await mobile.locator('.gallery,.go-panel').first().waitFor({ state: 'detached' })
  await sheet.waitFor()
  await traverse(mobile, 'forward')
  assert.equal(await mobile.locator('.gallery,.go-panel').count(), 0)
  await sheet.locator('.archive-compare').click()
  await leaveViewer(mobile)
  await sheet.waitFor()
  await traverse(mobile, 'back')
  await sheet.waitFor({ state: 'detached', timeout: 3000 })
  await inspectVersion()
  await leaveViewer(mobile)
  await button(sheet, '关闭版本详情').click()
  await sheet.waitFor({ state: 'detached' })
  console.log('✓ real reload, one-click close, browser back/forward and nested mobile details')
  await hand.visit()
  await mobile.locator('.theme-btn').click()
  await open(mobile, before, moon)
  await layout(mobile)
  await show(mobile, 390, 846)
  await button(mobile, '放大').click()
  await button(mobile, '放大').click()
  await trigger(mobile).click()
  await show(mobile, 390, 846, 'originround')
  await button(dialog(mobile), '返回对照').click()
  await cleared(mobile)
  await button(mobile, '差异高亮').click()
  await mobile.locator('.gallery-diff canvas').waitFor()
  const canvas = await mobile.locator('.gallery-diff canvas').elementHandle()
  const diffRestore = await hand.check()
  await verify(mobile, moon, 'B')
  await dialog(mobile).getByText('同一对话 · 不同轮次').waitFor()
  await tab(mobile, 'A').tap()
  await verify(mobile, before, 'A')
  await button(dialog(mobile), '返回对照').click()
  await diffRestore()
  assert.ok(await canvas.evaluate((el) => el.isConnected))
  await trigger(mobile).click()
  await layout(mobile)
  await show(mobile, 390, 846)
  await button(dialog(mobile), '返回对照').click()
  await cleared(mobile)
  const leave = async () => {
    await button(mobile, '关闭图片').click()
    await mobile.locator('.gallery').waitFor({ state: 'detached' })
  }
  await leave()
  hand.reset(true)
  await hand.visit()
  await mobile.locator('.theme-btn').click()
  await open(mobile, moon, tide)
  await button(mobile, '放大').click()
  await button(mobile, '放大').click()
  await trigger(mobile).click()
  await dialog(mobile).getByText('内容相同').waitFor()
  await verify(mobile, tide, 'B', hand.data)
  await show(mobile, 390, 850, 'originsame')
  await button(dialog(mobile), '返回对照').click()
  await cleared(mobile)
  await leave()
  hand.reset()
  await hand.visit()
  await open(mobile, moon, tide)
  await button(mobile, '放大').click()
  await button(mobile, '放大').click()
  await trigger(mobile).click()
  const live = source(tide, hand.data)
  Object.assign(live, {
    state: 'running',
    step: '重新核对海图标注和版式间距。',
    hasResult: false,
    updated: Date.now(),
    rev: 'live',
  })
  await side(mobile).getByText(live.step).waitFor()
  assert.equal(await side(mobile).locator('.status').innerText(), '进行中')
  await show(mobile, 390, 850, 'originphone')
  Object.assign(live, { title: '长标题' + 'A'.repeat(180), step: 'B'.repeat(1300), rev: 'long' })
  await side(mobile).getByText(live.step).waitFor()
  await show(mobile, 320, 580)
  const scroll = side(mobile)
  assert.ok(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight))
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await tab(mobile, 'A').click()
  assert.equal(await side(mobile).evaluate((el) => el.scrollTop), 0)
  Object.assign(live, { thread: 'new-identity', title: '其他对话的资料', rev: 'changed' })
  await mobile.locator('.go-stale').waitFor()
  assert.equal(await mobile.locator('.go-panel,.gallery').count(), 0)
  assert.doesNotMatch(await mobile.locator('.go-stale').textContent(), /其他对话的资料|展板|星图工作室/)
  await show(mobile, 390, 844, 'originexpired')
  await button(mobile, '关闭图片').click()
  await mobile.locator('.go-stale').waitFor({ state: 'detached' })
  await trigger(pc).click()
  desktop.data.archive.items = desktop.data.archive.items.filter((item) => item.id !== moon.id)
  await pc.locator('.go-panel').waitFor({ state: 'detached' })
  assert.equal(await pc.locator('.gallery').count(), 0)
  console.log(
    '✓ comparison provenance, same filename, equal content, cross-turn identity, live progress, keyboard, mobile, all modes and read-only return',
  )
})
