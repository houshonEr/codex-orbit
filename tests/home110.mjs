import assert from 'node:assert/strict'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, advance, phone }) => {
  const art = pc.locator('.latest-art')
  await pc.locator('.activity-panel').waitFor()
  await pc.waitForFunction(() =>
    Array.from(document.querySelectorAll('.art-lead img,.task img')).every(
      (i) =>
        !i.getBoundingClientRect().height ||
        i.getBoundingClientRect().top > window.innerHeight ||
        i.naturalWidth > 0,
    ),
  )
  await inspect(pc, 'home110')
  await button(art, '对比上版').click()
  await pc.locator('.gallery-inside').waitFor()
  await pc.keyboard.press('Escape')
  await pc.locator('.gallery-inside').waitFor({ state: 'detached' })
  await button(pc, '自定义主页').click()
  const custom = pc.getByRole('dialog', { name: '自定义主页' })
  await button(custom, '最新成果上移').click()
  await button(custom, '最新成果切换分栏').click()
  await custom.getByText('项目动态', { exact: true }).click()
  await inspect(pc, 'layout110', custom)
  await button(custom, '完成').click()
  await pc.reload()
  await pc.locator('.mission-feed .latest-art').waitFor()
  assert.equal(await pc.locator('.project-pulse').count(), 0)
  await button(pc, '自定义主页').click()
  await button(custom, '进行中切换分栏').click()
  await button(custom, '最近完成切换分栏').click()
  await button(custom, '完成').click()
  for (const width of [1440, 1190, 992, 941, 850, 600, 390, 320]) {
    await pc.setViewportSize({ width, height: 850 })
    await inspect(pc)
  }
  await button(pc, '自定义主页').click()
  await button(custom, '恢复默认').click()
  await button(custom, '完成').click()
  await pc.setViewportSize({ width: 1440, height: 992 })
  await pc.locator('.sync-state:visible').click()
  await pc.getByRole('switch', { name: '紧凑布局' }).click()
  await button(pc.getByRole('dialog', { name: '同步设置' }), '关闭').click()
  await pc.reload()
  await pc.locator('html[data-density="compact"] .activity-panel').waitFor()
  await inspect(pc)
  await advance('extra')
  await pc.locator('.signal-toast').waitFor()
  assert.match(await pc.locator('.signal-toast').textContent(), /新增快照/)
  await pc.locator('.signal-toast').click()
  const news = pc.getByRole('dialog', { name: '最近更新' })
  await news.locator('.signal-settings>summary').click()
  await news.getByText('定时免打扰').click()
  await news.getByLabel('开始时间').fill('00:00')
  await news.getByLabel('结束时间').fill('00:00')
  await news.getByText('按项目接收提醒').click()
  await news.getByText('星图工作室', { exact: true }).first().click()
  await inspect(pc, 'signals110', news)
  await button(news, '关闭').click()
  await advance('review')
  await pc.locator('.live-section .task').filter({ hasText: '检查海报暗部亮度' }).waitFor()
  assert.equal(await pc.locator('.signal-toast').count(), 0)
  const mobile = await phone()
  await mobile.locator('.attention-row').first().waitFor()
  await inspect(mobile, 'mobile-home110')
  await mobile.locator('.theme-btn').click()
  for (const width of [320, 360, 390, 430, 540]) {
    await mobile.setViewportSize({ width, height: 840 })
    await inspect(mobile)
  }
  console.log(
    '✓ dashboard arrangement and persistence, compact layouts, comparisons, new snapshot alerts, project filters and quiet hours',
  )
})
