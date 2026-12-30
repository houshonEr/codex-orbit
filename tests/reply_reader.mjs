import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

// A disposable board, task and rendered GFM fixture. No real project files.
const report = [
  '## 环月海报定稿',
  '这一版将月面上移，给前景的山脊留出更多空间。保留**月面**纹理，让薄云自然穿过月晕。',
  '> 完成四轮校样，夜景采用青绿版。暖色版保留作对照。',
  '### 构图与色彩',
  '- **月面**　亮部使用淡杏色，暗部保留浅褐色的环形山。',
  '- **山脊**　用四层不同明度的青绿色向远处延伸。',
  '- **天空**　压低靠近地平线的亮度，突出星轨。',
  '### 输出清单',
  '| 画面 | 尺寸 | 版本 |\n|---|---|---|\n| 展厅主屏 | 1440 × 900 | 青绿夜景 |\n| 手机竖版 | 1080 × 1920 | 青绿夜景 |\n| 纸张校样 | 210 × 297 | 暖色对照 |',
  '尺寸以像素为单位，纸张校样使用毫米。导出前先在原图上确认裁切范围。',
  '### 交付检查',
  '1. 在暗色背景下检查月晕和星轨的层次。\n2. 确认手机竖版没有截断月面和文字。\n3. 对照屏幕校样，检查天空的色阶。',
  '可参考[展厅预览说明](https://example.invalid/not-indexed)，并检查![手机构图](https://example.invalid/private.png)。',
  '### 参数记录',
  '~~~txt\nLayer[0] = (a+b).*?\n' + '源色  '.repeat(32) + '聚焦位置\n~~~',
  '[本地文件](file:///synthetic.txt) 和 [内部标记](javascript:ignored) 不应跳转。<script>window.unwanted=true</script>',
  '### 输出清单',
  '此处保留打印校样的补充清单，供下一轮继续检查。',
].join('\n\n')

async function layout(page, width, height, tag = '') {
  await page.setViewportSize({ width, height })
  await inspect(page)
  const over = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.rr-reader,.rr-frame,.rr-layout,.rr-top,.rr-tools,.rr-query,.rr-jump,.rr-pane,.rr-pane .prose,.reply > .detail-heading,.turn-reply > h3',
      ),
    ]
      .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
      .map((n) => n.className),
  )
  assert.deepEqual(over, [])
  const dir = process.env.ORBIT_READER_SHOTS
  if (!dir || !tag) return
  await mkdir(dir, { recursive: true })
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.activeElement?.blur())
  await sharp(await page.screenshot({ animations: 'disabled' }))
    .webp({ quality: 94 })
    .toFile(dir + '/' + tag + '952.webp')
}

await fixture(async ({ pc, phone, call }) => {
  const board = await call('board')
  const task = board.tasks.find((t) => t.title.includes('青绿色夜景'))
  const example = await call('task/' + task.id)
  for (const page of [pc, await phone()]) {
    const mobile = page !== pc
    let result = report,
      revision = task.rev,
      warning,
      reads = 0
    const writes = []
    await page.route('**/api/board*', (route) =>
      route.fulfill({
        json: {
          ...board,
          warning,
          tasks: board.tasks.map((t) => (t === task ? { ...t, rev: revision } : t)),
        },
      }),
    )
    await page.route('**/api/task/' + task.id, (route) => {
      reads++
      return route.fulfill({ json: { ...example, result, rev: mobile ? undefined : revision } })
    })
    page.on('request', (req) => {
      if (
        new URL(req.url()).hostname === 'example.invalid' ||
        (req.method() === 'POST' && !req.url().endsWith('/summary'))
      )
        writes.push(req.method())
    })
    await page.clock.install()
    await page.reload()
    await page
      .locator(mobile ? '.mobile-nav' : '.main-nav')
      .getByText(mobile ? '项目' : '项目一览', { exact: true })
      .click()
    await page.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
    await page.locator('.turn-select').filter({ hasText: '青绿色夜景' }).click()
    const desk = page.locator('.turn-content')
    const panel = page.getByRole('dialog', { name: '任务详情', exact: true })
    const reader = page.getByRole('dialog', { name: '阅读回复', exact: true })
    const body = reader.getByRole('region', { name: '回复正文' })
    const query = reader.getByLabel('查找回复内容')
    const count = reader.getByRole('status')
    const enter = (parent) => button(parent, '阅读回复')
    const search = async (value, expected) => {
      await query.fill(value)
      assert.equal(await count.innerText(), expected)
    }
    const reading = async (parent) => {
      const open = enter(parent)
      await open.scrollIntoViewIfNeeded()
      await open.focus()
      const previous = reads
      const scroll = () => page.evaluate(() => [scrollY, document.querySelector('.detail-scroll')?.scrollTop])
      const position = await scroll()
      await open.press('Enter')
      await reader.waitFor()
      assert.equal(await query.inputValue(), '')
      assert.deepEqual(await scroll(), position)
      return async (keyboard) => {
        if (keyboard) await page.keyboard.press('Escape')
        else await button(reader, '关闭阅读回复').click()
        await reader.waitFor({ state: 'detached' })
        assert.equal(reads, previous)
        assert.deepEqual(await scroll(), position)
        assert.ok(await open.evaluate((el) => el === document.activeElement))
        assert.ok(
          await page.evaluate(
            () => !CSS.highlights.has('orbit-reply-current') && !CSS.highlights.has('orbit-reply-match'),
          ),
        )
      }
    }
    const refresh = async () => {
      const response = page.waitForResponse('**/api/board*')
      await page.clock.fastForward(4500)
      await (await response).finished()
    }
    await desk.locator('.turn-excerpt').waitFor()
    const closeDesk = await reading(desk)
    const original = await body.innerText()
    assert.equal(await body.locator('img,script').count(), 0)
    assert.equal(await body.locator('pre code').count(), 1)
    assert.equal(await body.locator('table').count(), 1)
    const link = body.locator('a')
    assert.equal(await link.count(), 1)
    assert.equal(await link.getAttribute('href'), 'https://example.invalid/not-indexed')
    assert.match(await link.getAttribute('rel'), /noopener/)
    if (mobile) await layout(page, 320, 666, 'readerphone')
    await search('月面', '1 / 4')
    if (!mobile) await layout(page, 1366, 940, 'readerwide')
    await query.press('Enter')
    assert.equal(await count.textContent(), '2 / 4')
    await button(reader, '上一个匹配').click()
    await query.press('Shift+Enter')
    assert.equal(await count.textContent(), '4 / 4')
    await button(reader, '下一个匹配').click()
    assert.equal(await count.textContent(), '1 / 4')
    await search('留月面纹', '1 / 1')
    await search('not-indexed', '未找到')
    await search('private.png', '未找到')
    await search('**', '未找到')
    await search('layer[0] = (a+b).*?', '1 / 1')
    await search('聚焦位置', '1 / 1')
    assert.ok(await body.locator('pre').evaluate((el) => el.scrollLeft > 0))
    // A single hit is still a useful destination after reading another section.
    await body.evaluate((el) => {
      el.scrollTop = 0
      el.querySelector('pre').scrollLeft = 0
    })
    await query.press('Enter')
    assert.ok(await body.locator('pre').evaluate((el) => el.scrollLeft > 0))
    await body.evaluate((el) => (el.querySelector('pre').scrollLeft = 0))
    await button(reader, '上一个匹配').click()
    assert.ok(await body.locator('pre').evaluate((el) => el.scrollLeft > 0))
    assert.equal(await body.innerText(), original)
    await refresh()
    assert.equal(await query.inputValue(), '聚焦位置')
    await closeDesk(true)
    await desk.locator('.turn-excerpt').waitFor()
    await button(desk, '展开完整回复').click()
    const expanded = await reading(desk)
    await expanded(false)
    await button(desk, '收起').waitFor()
    if (mobile) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('.theme-btn').click()
    }
    await desk.locator('h2 button').click()
    await button(panel, '直达回复').click()
    const closePanel = await reading(panel)
    const jump = async (i) => {
      if (mobile) await reader.getByLabel('跳至小标题').selectOption(String(i))
      else
        await reader
          .locator('.rr-outline button')
          .nth(i + 1)
          .click()
      const heading = body.getByRole('heading').nth(i)
      assert.ok(
        await heading.evaluate((el) => {
          const bounds = el.closest('.rr-pane').getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          return rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1
        }),
      )
    }
    await jump(5)
    await jump(2)
    await search('青绿夜景', '1 / 2')
    if (mobile) {
      await layout(page, 390, 844, 'readernight')
      await layout(page, 700, 320)
      await layout(page, 320, 568)
    }
    await button(reader, '清空查找').click()
    await closePanel(true)
    await button(panel, '复制回复').waitFor()
    await reading(panel)
    result = '## 新的回复\n\n这一轮已重新核对。'
    revision = 'a'.repeat(24)
    await refresh()
    await reader.waitFor({ state: 'detached' })
    await panel.locator('.reply').getByText('这一轮已重新核对。').waitFor()
    await reading(panel)
    assert.doesNotMatch(await body.innerText(), /打印校样/)
    warning = 'unavailable'
    await refresh()
    await reader.waitFor({ state: 'detached' })
    assert.equal(await enter(panel).count(), 0)
    assert.deepEqual(writes, [])
    assert.equal(await page.evaluate(() => window.unwanted), undefined)
  }
  console.log(
    '✓ 阅读回复 · 单轮范围、可见文字查找、标题定位、代码表格、键盘、滚动与焦点还原、回复变化和访问范围失效',
  )
})
