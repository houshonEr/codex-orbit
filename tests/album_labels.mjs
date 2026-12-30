// Two synthetic projects use the same title, artwork filename and version numbers.
// The gallery gets a renamed board. Image, watch and offline export data stay local to the fixture.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

async function check(page, name = '') {
  await inspect(page)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.archive-grid,.archive-card,.archive-sheet,.archive-tray,.compare-pickers,.go-layout,.go-switch,.go-scroll,.ae-editor,.ae-grid,.ae-tile,.ae-pages li,.vault-clean,.watch-panel',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  )
  assert.deepEqual(overflow, [])
  const dir = process.env.ORBIT_LABEL_SHOTS
  if (!dir || !name) return
  await mkdir(dir, { recursive: true })
  await page.mouse.move(0, 0)
  await sharp(await page.screenshot({ animations: 'disabled' }))
    .webp({ quality: 94 })
    .toFile(dir + '/' + name + '970.webp')
}

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const name = '星海研究站'
  const file = '观测展板.png'
  const photos = ['环月海报.png', '潮位曲线.png'].map((n) =>
    board.archive.items.find((item) => item.name === n),
  )
  const ids = photos.map((p) => p.project).sort()
  assert.notEqual(ids[0], ids[1])
  const label = (id) => '同名 ' + (ids.indexOf(id) + 1) + ' · ' + name
  const titles = photos.map((p) => label(p.project))
  for (const p of board.projects) if (ids.includes(p.id)) p.name = name
  for (const item of board.archive.items)
    if (photos.some((p) => p.snapshot.series === item.snapshot.series)) item.name = file
  const options = async (select) => {
    for (const id of ids)
      assert.equal(await select.locator('option[value="' + id + '"]').textContent(), label(id))
  }
  const pick = (scope, image) => scope.filter({ has: scope.page().locator('img[src*="/' + image.id + '?"]') })

  async function visit(page, mobile) {
    // Reverse project order on the second device. Numbering must still match, even when filtered.
    const data = mobile ? { ...board, projects: [...board.projects].reverse() } : board
    await page.route('**/api/board*', (r) => r.fulfill({ json: data }))
    await page.reload()
    await page
      .locator(mobile ? '.mobile-nav' : '.main-nav')
      .getByText(mobile ? '画廊' : '成果画廊', { exact: true })
      .click()
    const gallery = page.locator('.archive-page')
    const cards = gallery.locator('.archive-select')
    const projects = gallery.getByLabel('筛选项目')
    const search = gallery.getByLabel('搜索归档图片')
    await options(projects)
    await search.fill('同名')
    await gallery.getByText('没有匹配的归档图片').waitFor()
    await search.fill(name + ' ' + file)
    assert.deepEqual(await cards.locator('.project-label').allTextContents(), titles)
    await projects.selectOption(photos[1].project)
    assert.equal(await cards.count(), 1)
    await pick(cards, photos[1]).click()
    const detail = page.locator('.archive-source .project-label')
    assert.equal(await detail.textContent(), titles[1])
    if (mobile) await button(page, '关闭版本详情').click()
    await button(gallery, '清除筛选').click()
    if (!mobile) await check(page, 'albumgallery')

    await button(gallery, '制作图册').click()
    const editor = page.locator('.ae-editor')
    const scope = editor.getByLabel('筛选图册项目')
    const query = editor.getByLabel('搜索图册成果')
    const tiles = editor.locator('.ae-tile')
    await options(scope)
    await query.fill('同名')
    await editor.getByText('没有匹配的成果图').waitFor()
    await query.fill(file)
    for (const photo of photos) {
      await scope.selectOption(photo.project)
      const tile = pick(tiles, photo)
      assert.equal(await tile.locator('.ae-copy small').textContent(), label(photo.project))
      assert.ok((await tile.getAttribute('aria-label')).startsWith(label(photo.project)))
      await tile.click()
    }
    await scope.selectOption('')
    if (mobile) await check(page, 'albumchoice')
    await button(editor, '核对与排序').click()
    assert.deepEqual(await editor.locator('.ae-line small').allTextContents(), titles)
    await button(editor, '上移第 2 张').press('Enter')
    assert.deepEqual(await editor.locator('.ae-line small').allTextContents(), [...titles].reverse())
    await button(editor, '核对第 1 张图片').click()
    await page.locator('.ae-preview').getByText(titles[1], { exact: false }).waitFor()
    await button(page, '返回排序').click()
    await check(page)
    if (!mobile) {
      await button(editor, '生成图册').click()
      const link = editor.getByRole('link', { name: '下载图册' })
      const [fileData] = await Promise.all([page.waitForEvent('download'), link.click()])
      const chunks = []
      for await (const chunk of await fileData.createReadStream()) chunks.push(chunk)
      await fileData.delete()
      const html = Buffer.concat(chunks).toString('utf8')
      assert.match(html, /^<!doctype html>/i)
      for (const field of ['同名', name, file, ...ids]) assert.ok(!html.includes(field))
    }
    await button(editor, '关闭图册').click()

    if (mobile) await page.locator('.theme-btn').click()
    await button(gallery, '自由对比').click()
    for (const photo of photos) {
      await projects.selectOption(photo.project)
      await pick(cards, photo).click()
    }
    const pair = async (selector) => {
      const names = await page.locator(selector).allTextContents()
      assert.equal(names.length, 2)
      names.forEach((v, i) => assert.ok(v.startsWith(titles[i]), v))
    }
    await pair('.archive-slot > span')
    await button(page, '离线对比').click()
    await editor.waitFor()
    await pair('.pe-pair .ae-copy')
    await check(page)
    await button(page, '关闭离线对比').click()
    await button(page, '开始对比').click()
    await page.locator('.go-trigger').waitFor()
    await pair('.compare-pickers small')
    await button(page, '核对来源').click()
    await pair('.go-name')
    await button(page, '核对 B 图来源').click()
    assert.equal(await page.locator('.go-project > span').first().textContent(), titles[1])
    if (mobile) {
      await check(page, 'albumorigin')
      await page.setViewportSize({ width: 320, height: 640 })
      await check(page)
    }
    await button(page, '返回对照').click()
    await button(page, '交换左右图片').click()
    assert.deepEqual(
      (await page.locator('.compare-pickers small').allTextContents()).map((t) => t.split(' · 第')[0]),
      [...titles].reverse(),
    )
    await button(page, '关闭图片').click()
    await button(page, '退出自由对比').click()
  }

  await visit(pc, false)
  await visit(await phone(), true)
  // The fixture provisions an empty exports subdirectory in the first project.
  await call('archive/watch', {
    op: 'add',
    project: photos[0].project,
    folder: 'exports',
    includeExisting: false,
  })
  await pc.locator('.archive-settings').click()
  const vault = pc.locator('.vault-dialog')
  assert.equal(await vault.locator('.watch-rule strong').textContent(), titles[0])
  await button(vault, '添加目录').click()
  await options(vault.getByLabel('监控项目'))
  await button(vault, '管理版本').click()
  const search = vault.getByLabel('筛选待管理版本')
  await search.fill('同名')
  await vault.getByText('没有找到匹配的版本。').waitFor()
  await search.fill(name)
  const matches = button(vault, '移除快照 ' + file + ' V1')
  assert.deepEqual(
    (await matches.evaluateAll((els) => els.map((el) => el.getAttribute('aria-description')))).sort(),
    [...titles].sort(),
  )
  await matches.first().click()
  await button(vault, '取消').click()
  await check(pc)
  console.log('✓ 同名项目与同名成果 · 手机、电脑筛选与详情 · 图册、对比来源、快照管理 · 离线文件隐私')
})
