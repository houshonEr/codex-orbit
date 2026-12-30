import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

// Only the archive fixture is used. Additional IDs point back to its own artwork.
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const sky = board.projects.find((p) => p.name === '星图工作室')
  const originals = board.archive.items.filter((x) => x.name === '环月海报.png')
  const moon = (n) => originals.find((p) => p.snapshot.version === n)
  const tide = board.archive.items.find((p) => p.name === '潮位曲线.png')
  const sample = board.tasks.find((t) => t.id === moon(1).task)
  assert.equal(originals.length, 4)
  const alias = new Map()
  const key = (n) => n.toString(16).padStart(24, '0')
  const title = (n) =>
    n === 2
      ? '复核远山的亮度与暗部细节'
      : n === 7
        ? '校对观测区间的月升时间'
        : [
            '调整环月海报的夜空层次',
            '优化月相与星轨的构图',
            '测试青绿色海报的对比度',
            '统一展览区的标题字重',
          ][n % 4]
  const task = (n) => ({
    ...sample,
    id: key(1000 + n),
    thread: 'sample-turns',
    number: n,
    title: title(n),
    summary: n === 3 ? '保留山脊上的冷色轮廓' : '本轮已完成图层校对。',
    started: sample.started + n * 1000,
    updated: sample.updated + n * 1000,
    cover: null,
    rev: 'version-' + n,
  })
  const long = '一份很长的文件名' + 'DeepSky'.repeat(21) + '.png'
  function version(n, series = 1) {
    const image = moon(n === 3 ? 2 : ((n - 1) % 4) + 1)
    const id = key(10000 + series * 100 + n)
    alias.set(id, image.id)
    const snapshot = {
      ...image.snapshot,
      version: n,
      series: 'collection-' + series,
      captured: image.snapshot.captured - 100000 * (34 - n),
    }
    return {
      ...image,
      id,
      task: task(n).id,
      snapshot,
      name:
        series === 1 ? '环月海报.png' : series === 2 ? '环月海报.png' : series === 3 ? '星座指引.png' : long,
    }
  }
  const foreign = {
    ...tide,
    name: '环月海报.png',
    snapshot: { ...tide.snapshot, series: 'collection-1', version: 32, digest: version(2).snapshot.digest },
  }
  let revision = 0,
    phase = ''
  const payload = (data) => {
    const tasks = Array.from({ length: 34 }, (_, i) => task(34 - i))
    const images = Array.from({ length: phase ? 33 : 32 }, (_, i) => version(i + 1)).reverse()
    // Two series share a filename within this project. Another project even
    // shares a series string and digest; none is an earlier version of this one.
    const extra = [
      version(6, 2),
      version(5, 2),
      version(2, 2),
      version(15, 3),
      version(6, 3),
      version(3, 3),
      version(1, 4),
    ]
    const items = [foreign, ...images, ...extra]
    if (phase === 'replaced') items.find((t) => t.id === version(2).id).snapshot.digest = 'replaced'
    if (phase === 'revoked')
      tasks.splice(
        tasks.findIndex((t) => t.number === 2),
        1,
      )
    return { ...data, tasks: [...tasks, ...data.tasks], archive: { ...data.archive, items } }
  }
  const commandWrites = []
  async function enter(p, isPhone = false) {
    let seen = -1
    await p.route('**/api/board*', async (r) => {
      const headers = r.request().headers()
      if (seen === revision && headers['if-none-match']) return r.continue()
      delete headers['if-none-match']
      delete headers['x-orbit-delta']
      const response = await r.fetch({ headers })
      const json = payload(await response.json())
      seen = revision
      return r.fulfill({ response, json })
    })
    await p.route(/\/api\/(?:image|archive\/file)\//, (r) => {
      const url = new URL(r.request().url())
      const id = url.pathname.split('/').at(-1)
      const mapped = alias.get(id)
      if (!mapped) return r.continue()
      url.pathname = url.pathname.replace(id, mapped)
      return r.continue({ url: url.href })
    })
    await p.route('**/api/control/**', (r) => {
      if (!['status', 'hub', 'summary'].includes(r.request().url().split('/').at(-1)))
        commandWrites.push(r.request().url())
      return r.fallback()
    })
    await p.reload()
    await p
      .locator(isPhone ? '.mobile-nav' : '.main-nav')
      .getByText(isPhone ? '项目' : '项目一览', { exact: true })
      .click()
    await p.locator('.project-card').filter({ hasText: sky.name }).locator('.stretch').click()
    await p.locator('.desk-tabs button[data-tab="gallery"]').click()
    await p.locator('.vf-open').waitFor()
    await p.evaluate(() => window.scrollTo(0, 0))
  }
  const shot = async (p, name) => {
    await inspect(p)
    assert.deepEqual(
      await p.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            '.desk-gallery,.desk-image,.vf-dialog,.vf-list,.vf-row,.vf-tools,.vf-search,.vf-meta,.vf-bar,.vf-summary',
          ),
        )
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map((el) => el.className),
      ),
      [],
    )
    if (name && process.env.ORBIT_600_SHOTS === '1') {
      const dir = '.local/v600'
      await mkdir(dir, { recursive: true })
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 94 })
        .toFile(dir + '/' + name + '600.webp')
    }
  }
  const show = async (p) => {
    await p.evaluate(() => {
      const el = document.querySelector('.desk-gallery')
      window.scrollBy(0, el.getBoundingClientRect().top - (innerWidth < 600 ? 132 : 148))
    })
  }
  const cards = (p) => p.locator('.desk-gallery-grid .desk-image')
  const first = (p) => cards(p).first()
  const search = (p) => p.getByLabel('查找项目版本', { exact: true })
  const picker = (p) => p.getByRole('dialog', { name: '选择版本' })
  const nested = (p) => p.getByLabel('查找本组版本', { exact: true })
  const label = (card, n) => card.locator('.desk-picture b').filter({ hasText: 'V' + n + ' ·' })
  const current = async (p, n) => {
    await label(first(p), n).waitFor()
    assert((await first(p).locator('.desk-picture img').getAttribute('src')).includes(version(n).id))
  }
  const update = async (next) => {
    revision++
    phase = next
    const response = pc.waitForResponse((r) => r.url().includes('/api/board') && r.status() === 200)
    await pc.evaluate(() => window.dispatchEvent(new Event('online')))
    await response
  }
  await enter(pc)
  await current(pc, 32)
  assert.equal(await cards(pc).count(), 4)
  assert.equal(await first(pc).locator('.desk-versions button').count(), 32)
  await shot(pc, 'versionwide')
  await search(pc).fill('环月 V03 第 3 轮')
  await current(pc, 3)
  assert.equal(await cards(pc).count(), 1)
  assert.match(await first(pc).innerText(), /命中 V3.*1\/32/)
  assert.equal(await first(pc).locator('.desk-compare').innerText(), '与 V1 对比')
  await first(pc).locator('.desk-compare').click()
  await pc.locator('.gallery .split input').waitFor()
  await pc.locator('.go-trigger').click()
  await button(pc, '核对 A 图来源').click()
  await pc.locator('.go-version').getByText('V1', { exact: true }).waitFor()
  await button(pc, '核对 B 图来源').click()
  await pc.locator('.go-version').getByText('V3', { exact: true }).waitFor()
  await pc.keyboard.press('Escape')
  await pc.locator('.gallery .close').click()
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await search(pc).fill('山脊')
  await current(pc, 3)
  await search(pc).fill('远山 V3')
  await button(pc, '显示全部版本').click()
  await current(pc, 3)
  await search(pc).fill('远山')
  await current(pc, 2)
  assert.equal(await cards(pc).count(), 2)
  for (const i of [0, 1])
    assert(
      (await cards(pc).nth(i).locator('.desk-picture img').getAttribute('src')).includes(
        version(2, i + 1).id,
      ),
    )
  await search(pc).press('Escape')
  assert.equal(await search(pc).inputValue(), '')
  await first(pc).locator('.vf-open').press('Enter')
  await nested(pc).fill('未命中')
  await button(picker(pc), '显示全部版本').click()
  await button(picker(pc), '最早优先').click()
  assert.equal(await picker(pc).locator('.vf-row strong').first().innerText(), 'V1')
  await nested(pc).press('ArrowDown')
  await pc.keyboard.press('ArrowDown')
  await pc.keyboard.press('Enter')
  await picker(pc).waitFor({ state: 'detached' })
  await current(pc, 2)
  assert(
    await first(pc)
      .locator('.vf-open')
      .evaluate((el) => document.activeElement === el),
  )
  await first(pc).locator('.desk-picture').click()
  await pc.locator('.gallery').waitFor()
  assert((await pc.locator('.gallery-download').getAttribute('href')).endsWith(version(2).id))
  await update('fresh')
  await pc.waitForTimeout(200)
  assert((await pc.locator('.gallery-download').getAttribute('href')).endsWith(version(2).id))
  await pc.goBack()
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await current(pc, 2)
  assert.equal(await first(pc).locator('.desk-versions button').count(), 33)
  console.log(
    '✓ project and turn isolation, explicit early versions, prior distinct snapshot, origins and stable live order',
  )
  await first(pc).locator('.desk-picture').click()
  await pc.locator('.gallery').waitFor()
  await update('replaced')
  await pc.locator('.gallery').waitFor({ state: 'detached' })
  await button(first(pc), '查看 V33').waitFor()
  assert.equal(await first(pc).locator('img').count(), 0)
  await button(first(pc), '查看 V33').click()
  await current(pc, 33)
  const activeButton = first(pc).locator('.desk-versions button[aria-pressed=true]')
  await activeButton.press('End')
  await current(pc, 1)
  await activeButton.press('ArrowLeft')
  await current(pc, 2)
  await update('revoked')
  await button(first(pc), '查看 V33').waitFor()
  assert.equal(await first(pc).locator('.desk-picture').count(), 0)
  await search(pc).fill('第2轮')
  await button(pc, '显示全部版本').click()
  assert.equal(await first(pc).locator('.desk-picture').count(), 0)
  console.log('✓ replaced image and permission withdrawal dismiss viewer, no automatic substitute')
  phase = ''
  revision++
  await mobile.setViewportSize({ width: 390, height: 930 })
  await enter(mobile, true)
  await show(mobile)
  await shot(mobile, 'versionphone')
  await first(mobile).locator('.vf-open').click()
  await button(picker(mobile), '最早优先').click()
  await shot(mobile, 'versionpick')
  await nested(mobile).fill('第 2 轮')
  assert.equal(await picker(mobile).locator('.vf-row').count(), 1)
  await picker(mobile).locator('.vf-row').click()
  await current(mobile, 2)
  await mobile.locator('.theme-btn').click()
  await mobile.setViewportSize({ width: 320, height: 875 })
  await search(mobile).fill('远山 V2')
  await search(mobile).blur()
  await show(mobile)
  await shot(mobile, 'versionfound')
  await search(mobile).fill('DeepSky')
  assert.equal(await cards(mobile).count(), 1)
  await shot(mobile)
  await search(mobile).fill('无效的版本')
  await search(mobile).blur()
  await show(mobile)
  await shot(mobile, 'versionempty')
  await button(mobile, '显示全部版本').click()
  await current(mobile, 2)
  await first(mobile).locator('.vf-open').click()
  await mobile.setViewportSize({ width: 690, height: 320 })
  await shot(mobile)
  await nested(mobile).fill('V1')
  await picker(mobile).locator('.vf-row').click()
  await current(mobile, 1)
  assert.equal(await first(mobile).locator('.desk-compare').count(), 0)
  await button(first(mobile), '版本详情').click()
  await mobile.locator('.archive-inspector').first().waitFor()
  assert(
    (await mobile.locator('.archive-inspector:visible .archive-download').getAttribute('href')).endsWith(
      version(1).id,
    ),
  )
  assert.deepEqual(commandWrites, [])
  assert(
    await mobile.evaluate(() =>
      [localStorage, sessionStorage].every((store) => !JSON.stringify(store).includes('无效的版本')),
    ),
  )
  console.log(
    '✓ mobile search, long names, day/night, portrait/landscape, exact archive details and no control changes',
  )
})
