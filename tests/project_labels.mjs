// Rename two synthetic projects in the board response. Keep all fixture IDs
// intact so task, profile and report routing use the ordinary application paths.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const name = '观测图集'
  const sample = (original, description, color) => ({
    ...board.projects.find((p) => p.name === original),
    name,
    profile: { pinned: false, archived: false, color, cover: '', description, milestones: [] },
  })
  const sky = sample('星图工作室', '星空观测与月相海报，适配夜间阅读。', '#297568')
  const sea = sample('潮汐观测站', '潮位曲线与沿岸浮标的每周观测简报。', '#497b96')
  const other = board.projects.find((p) => p.name === '微型博物馆')
  const ids = [sky.id, sea.id].sort()
  const title = (p) => '同名 ' + (ids.indexOf(p.id) + 1) + ' · ' + name

  async function check(page, shot = '') {
    await inspect(page)
    const overflow = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '.project-title,.project-card,.desk-title,.desk-hero,.desk-top,.report-plate,.rf-tools,.cr-card,.pulse-paper',
        ),
      )
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
        .map((e) => e.className),
    )
    assert.deepEqual(overflow, [])
    if (shot && process.env.ORBIT_LABEL_SHOTS) {
      await page.mouse.move(0, 0)
      await page.evaluate(() => {
        document.activeElement?.blur()
        window.scrollTo(0, 0)
      })
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_LABEL_SHOTS + '/' + shot + '980.webp')
    }
  }
  for (const page of [pc, mobile]) {
    const narrow = page === mobile
    const goto = (full, short) =>
      page
        .locator(narrow ? '.mobile-nav' : '.main-nav')
        .getByText(narrow ? short : full, { exact: true })
        .click()
    let projects = [sky, sea, other]
    await page.route('**/api/board*', (r) => r.fulfill({ json: { ...board, projects } }))
    await page.clock.install()
    const sync = async (next) => {
      projects = next
      const pending = page.waitForResponse('**/api/board*')
      await page.clock.fastForward(5100)
      await pending
    }
    await page.reload()
    const live = page.locator('.live-section .project-label')
    await live.first().waitFor()
    if (narrow) await button(page, '切换到夜间模式').click()
    assert.deepEqual((await live.allTextContents()).sort(), [title(sea), title(sky)].sort())
    assert.ok((await page.locator('.attention-row').first().innerText()).includes(title(sea)))
    assert.ok((await page.locator('.art-caption small').innerText()).includes(title(sky)))
    for (const p of [sky, sea]) {
      const pulse = page.locator('.pulse-paper').getByTitle(title(p) + ' · 查看项目时间轴')
      assert.equal(await pulse.locator('.project-label').textContent(), title(p))
    }
    await page
      .locator('.recent-finish')
      .getByRole('button', { name: /^按项目/ })
      .click()
    const completed = page.locator('.cr-card h3')
    assert.deepEqual((await completed.allTextContents()).sort(), [title(sea), title(sky), other.name].sort())
    await check(page)

    await goto('项目一览', '项目')
    const headings = page.locator('.project-title button')
    const card = (p) => page.locator('.project-card').filter({ has: button(page, title(p)) })
    const search = page.getByLabel('搜索项目', { exact: true })
    await card(sea).waitFor()
    await check(page, narrow ? '' : 'indexwide')
    await search.fill(name)
    assert.deepEqual((await headings.allTextContents()).sort(), [title(sky), title(sea)].sort())
    await search.fill(title(sea))
    assert.equal(await headings.count(), 0)
    await search.fill('浮标')
    assert.deepEqual(await headings.allTextContents(), [title(sea)])
    await search.fill('')
    await page.getByLabel('项目排序').selectOption('name')
    const reversed = [other, sea, sky]
    await sync(reversed)
    // Name sort uses the same raw name for both projects. The stable tie
    // follows the new board order, while the displayed numbers stay fixed.
    await search.fill(name)
    await headings
      .first()
      .filter({ hasText: title(sea) })
      .waitFor()
    assert.deepEqual(await headings.allTextContents(), [title(sea), title(sky)])
    assert.equal(await card(sky).locator('h2 button').getAttribute('title'), title(sky))
    if (!narrow) {
      await card(sky).locator('.project-settings').click()
      assert.equal(await page.locator('.dialog-project-name').textContent(), title(sky))
      assert.equal(await page.getByLabel('项目介绍').inputValue(), sky.profile.description)
      await page.locator('.profile-dialog .close').click()
    }
    await card(sky).locator('h2 button').press('Enter')
    const h1 = page.locator('.desk-title h1')
    const picker = page.getByLabel('切换项目', { exact: true })
    const selected = async (p) => {
      await h1.filter({ hasText: title(p) }).waitFor()
      assert.equal(await h1.getAttribute('title'), title(p))
      assert.equal(await picker.inputValue(), p.id)
      assert.equal(await picker.locator('option:checked').textContent(), title(p))
      const id = await page.locator('.turn-content').getAttribute('data-id')
      assert.equal(board.tasks.find((t) => t.id === id).project, p.id)
    }
    await selected(sky)
    await page.locator('.turn-content .turn-reply').waitFor()
    await check(page, narrow ? 'deskphone' : 'deskwide')
    await picker.selectOption(sea.id)
    await selected(sea)
    await button(page, '项目报告').click()
    assert.equal(await page.locator('.report-plate h3').textContent(), title(sea))
    await check(page)
    await page.locator('.report-popup .close').click()

    // On a new board the other project may be archived, leaving only one
    // namesake in the index. It still needs the same number everywhere.
    const archived = { ...sky, profile: { ...sky.profile, archived: true } }
    await sync([sea, archived, other])
    await picker.locator('option').filter({ hasText: '已归档' }).waitFor({ state: 'attached' })
    await selected(sea)
    assert.equal(await picker.locator('option').nth(1).textContent(), title(sky) + ' · 已归档')
    await goto('项目一览', '项目')
    await search.fill(name)
    assert.deepEqual(await headings.allTextContents(), [title(sea)])
    await page.locator('.projects-archived').click()
    assert.deepEqual(await headings.allTextContents(), [title(sky)])
    await goto('任务记录', '记录')
    const filter = page.getByLabel('按项目筛选', { exact: true })
    await filter.selectOption(sky.id)
    assert.equal(await filter.locator('option:checked').textContent(), title(sky))
    assert.equal(await page.locator('.rf-tools .select-input span').first().textContent(), title(sky))
    const labels = page.locator('.records .card-kicker .project-label')
    assert.deepEqual(
      await labels.allTextContents(),
      board.tasks.filter((t) => t.project === sky.id).map(() => title(sky)),
    )
    if (narrow) await page.setViewportSize({ width: 320, height: 680 })
    await check(page)
    await goto('项目一览', '项目')
    await button(page, title(sea)).click()
    await selected(sea)
    await check(page)

    // Resolving the collision during a refresh restores the plain title
    // without changing the project selected in the current workbench.
    await sync([sea, { ...sky, name: '星空观测' }, other])
    await page.locator('.desk-title').getByText(name, { exact: true }).waitFor()
    assert.equal(await picker.inputValue(), sea.id)
    const long = name + ' · 天文及近海监测资料整理与归档全年修订版'
    await sync([{ ...sky, name: long }, { ...sea, name: long }, other])
    await h1.filter({ hasText: long }).waitFor()
    assert.equal(await h1.textContent(), title(sea).replace(name, long))
    assert.equal(await picker.inputValue(), sea.id)
    await check(page)
  }
})
console.log('Home, project index, desk, profile, report and task labels passed.')
