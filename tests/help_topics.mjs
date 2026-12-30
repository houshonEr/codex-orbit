// Synthetic read-only help, available even to an approved phone with no control grants.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

const topics = {
  find: ['第 13 轮', '海报 星图 第 ３ 轮', '怎样按多条件搜索第 ３ 轮？', '如何只找第三轮'],
  locate: ['适应窗口', '图片怎么放大', '定位当前行', '如何在速览里找到刚才那张卡片'],
  overview: ['临时控制已保留', '如何查看两个项目的队列', '待确认 排队', '总览 数字'],
  expiry: [
    '权限不会合并',
    '七天内到期',
    '手机怎么查信任还剩几天',
    '临时控制到期怎么办',
    '临时权限还有多久到期',
    '临时授权和信任有什么区别',
  ],
  receipt: ['电脑已收到本次选择', '断网后怎么补查切换回执', '补查回执后找回刚离开的任务'],
  draft: ['查看临时控制', '切换后怎么取回草稿', '怎么查看临时项目后取回原稿'],
  export: ['下载 HTML', '怎么制作离线图册', '没网怎么打印两张图', '电脑关机后怎么看图', '离线对比'],
  upgrade: ['重新核对', '怎么做升级前检查', '更新后如何刷新网页'],
  device: ['隐藏地址和二维码', '二维码怎么隐藏', '手机地址在哪里收起', '当前连接'],
}

await fixture(async ({ pc, phone }) => {
  const mobile = await phone()
  const dialog = (p) => p.getByRole('dialog', { name: '控制指南' })
  const search = (p) => dialog(p).getByRole('textbox', { name: '搜索控制指南' })
  const open = (p) => p.locator('.hb-hero .cg-open').click()
  const probes = []
  const sentinel = '未匹配的本地示例字样'
  async function setup(p, local) {
    p.on('request', (r) => {
      if ((decodeURI(r.url()) + r.postData()).includes(sentinel)) probes.push('query')
    })
    await p.route('**/api/control/**', (r) => {
      const op = r.request().url().split('/api/control/')[1]
      if (op === 'status') return r.fallback()
      if (op === 'summary') return r.fulfill({ json: { hub: true, projects: [] } })
      if (op === 'hub') {
        assert.deepEqual(r.request().postDataJSON(), {})
        return r.fulfill({
          json: {
            local,
            serverTime: Date.now(),
            setup: '',
            devices: [],
            projects: [],
            activeProject: '',
            activeTask: '',
            inbox: [],
            free: 0,
          },
        })
      }
      probes.push(op)
      return r.abort()
    })
    await p.reload()
    if (local) {
      await p.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(p, '全项目任务台').click()
    } else await p.locator('.mobile-nav .command-nav').click()
    await open(p)
    await dialog(p).waitFor()
  }
  async function check(p, width, height, label) {
    await p.setViewportSize({ width, height })
    await inspect(p)
    const d = dialog(p)
    assert.equal(await d.locator('a,[href],form').count(), 0)
    assert.doesNotMatch(await d.textContent(), /星图工作室|潮汐观测站|dummy-control-/)
    assert.deepEqual(
      await d
        .locator('*')
        .evaluateAll((els) =>
          els.filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2).map((n) => n.className),
        ),
      [],
    )
    if (label && process.env.ORBIT_860_SHOTS) {
      await p.evaluate(() => document.activeElement?.blur())
      await sharp(await p.screenshot({ animations: 'disabled' }))
        .webp({ quality: 93 })
        .toFile(process.env.ORBIT_860_SHOTS + '/help' + label + '860.webp')
    }
  }
  async function first(p, query, id) {
    await search(p).fill(query)
    const result = dialog(p).locator('.cg-link').first()
    assert.equal((await result.count()) && (await result.getAttribute('data-id')), id, query)
  }

  await setup(pc, true)
  for (const [id, [, ...phrases]] of Object.entries(topics)) {
    for (const phrase of phrases) await first(pc, phrase, id)
  }
  // Old, shorter queries keep their established entry points.
  const existing = {
    队列: 'queue',
    信任: 'trust',
    临时控制: 'access',
    Tailscale: 'view',
    断网: 'receipt',
    电脑锁屏的时候能不能接管: 'lock',
    手机如何处理审批: 'approval',
    为什么无法切换项目: 'wait',
  }
  for (const [query, id] of Object.entries(existing)) await first(pc, query, id)
  await search(pc).fill('队列 ' + sentinel)
  await dialog(pc).getByText('未找到相关问题').waitFor()
  assert.equal(
    await pc.evaluate(
      (query) => JSON.stringify([localStorage, sessionStorage, location.href]).includes(query),
      sentinel,
    ),
    false,
  )
  await first(pc, '到期', 'expiry')
  await check(pc, 1440, 940, 'wide')

  await setup(mobile, false)
  for (const [id, [caption, phrase]] of Object.entries(topics)) {
    await first(mobile, phrase, id)
    await search(mobile).press('Enter')
    const article = dialog(mobile).locator('.cg-article')
    await article.waitFor()
    assert.ok((await article.textContent()).includes(caption), id)
    await check(mobile, 320, 610)
    if (id === 'locate') await check(mobile, 844, 390)
    if (id === 'find') await check(mobile, 390, 880, 'phone')
    await button(dialog(mobile), '返回目录').click()
    assert.equal(await search(mobile).inputValue(), phrase)
  }
  await button(dialog(mobile), '关闭控制指南').click()
  await mobile.locator('.theme-btn').click()
  await open(mobile)
  assert.equal(await search(mobile).inputValue(), '')
  await first(mobile, '离线图册', 'export')
  await dialog(mobile).locator('.cg-link').first().click()
  await check(mobile, 390, 880, 'night')
  await dialog(mobile).locator('.cg-related button').first().click()
  await dialog(mobile)
    .locator('.cg-article')
    .getByText(/更换基准/)
    .first()
    .waitFor()
  await mobile.keyboard.press('Escape')
  await dialog(mobile)
    .locator('.cg-article')
    .getByText(/下载 HTML/)
    .waitFor()
  await Promise.all([pc, mobile].map((p) => p.unrouteAll({ behavior: 'wait' })))
  assert.deepEqual(probes, [])
  console.log('✓ help topics, natural phrases, no grants or writes, keyboard, 320px, landscape and dark mode')
}, 'control')
