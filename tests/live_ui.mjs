// The fixture uses demo data and never opens a user terminal or connects to a real account.
import assert from 'node:assert/strict'
import { fixture, button, inspect } from './studio110.mjs'

const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
async function verify(page, name = '', node = null) {
  await inspect(page, name, node)
  const over = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.ct-page, .ct-panel, .ct-grid, .ct-command, .ct-sheet, .ct-sheet footer, .lv-row, .lv-permission, .lv-hint, .lv-guide, .lv-clipboard, .lv-actions, .lv-message',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
  )
  assert.deepEqual(over, [], name + ' ' + JSON.stringify(over))
}
const enter = async (page, project, mobile = false) => {
  if (mobile) {
    await page.locator('button.stretch').filter({ hasText: '优化手机上的星图阅读体验' }).first().click()
    await button(page, '电脑任务 · 查看控制方式').click()
  } else await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
  const select = page.getByLabel('切换控制项目')
  if ((await select.inputValue()) !== project) await select.selectOption(project)
  await page.locator('.ct-grid,.ct-locked').first().waitFor()
}

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const project = (await call('board')).projects.find((p) => p.name === '星图工作室').id
  const state = () => call('control/status', { project })
  const device = (await state()).devices[0].id
  await enter(pc, project)
  await enter(mobile, project, true)
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await mobile.locator('.lv-terminal,.lv-row').count(), 0)
  await call('control/enable', {
    project,
    device,
    rights: ['execute', 'interrupt', 'approve'],
    minutes: 30,
    confirm: true,
  })
  const independent = mobile.locator('.lv-row[data-source=independent]').first()
  await button(dialog(mobile, '原客户端任务'), '返回').click()
  await independent.click()
  const native = dialog(mobile, '原客户端任务')
  await native.waitFor()
  assert.equal(await button(native, '下一轮留言').count(), 0)
  assert.equal(
    await native.locator('a[rel~="noreferrer"]').getAttribute('href'),
    'https://learn.chatgpt.com/docs/remote-connections',
  )
  await button(native, '返回').click()
  await button(pc, '允许手机留言').click()
  await button(pc, '确认允许留言').click()
  await mobile.locator('.ct-pills').getByText('下一轮留言', { exact: true }).waitFor()
  await independent.click()
  await button(native, '下一轮留言').click()
  await mobile.getByLabel('留言内容').fill('本轮结束后先汇总移动版排版变化，保留原始海报。')
  await button(mobile, '预览留言').click()
  const review = dialog(mobile, '核对下一轮留言')
  await review.getByText(/须在开跑前主动撤回/).waitFor()
  assert.equal((await state()).live.messages.length, 0)
  await verify(mobile, 'external130')
  await button(review, '确认提交留言').click()
  await button(mobile, '核对状态').click()
  await button(mobile, '撤回留言').click()
  await button(mobile, '确认撤回留言').click()
  await mobile.locator('[data-message=gone]').waitFor()
  await button(pc, '关闭留言权限').click()
  await button(pc, '确认关闭留言').click()
  await mobile.locator('.lv-message').waitFor({ state: 'detached' })
  console.log('✓ independent client information, separate grant, preview, submit, check, recall and removal')
  await button(pc, '打开共享终端').click()
  const terminal = dialog(pc, '打开共享终端')
  await verify(pc, 'terminal130', terminal)
  assert.equal((await state()).live.host, 'off')
  await button(terminal, '确认打开').click()
  await terminal.waitFor({ state: 'detached' })
  await pc.locator('.lv-row[data-source=shared]').first().waitFor()
  await mobile.locator('.lv-row[data-source=shared]').first().waitFor()
  assert.equal(await mobile.locator('.lv-terminal').count(), 0)
  await button(pc, '收起回执').click()
  await verify(pc, 'live130')
  for (const width of [320, 360, 390, 420, 768, 960, 1220, 1680]) {
    await pc.setViewportSize({ width, height: 920 })
    await verify(pc)
  }
  await mobile.locator('.lv-row[data-source=shared]').first().click()
  const join = dialog(mobile, '接入当前轮次')
  await verify(mobile, 'mobile-live130')
  assert.equal((await state()).jobs.length, 0)
  await button(join, '确认接入').click()
  await button(mobile, '追加指令').click()
  await mobile.getByLabel('追加内容').fill('保留月亮位置，只调整标题与副标题之间的距离。')
  await button(mobile, '预览指令').click()
  await verify(mobile, 'steer130')
  await button(mobile, '确认追加').click()
  await mobile.locator('.ct-progress').filter({ hasText: '保留月亮位置' }).waitFor()
  await button(mobile, '暂停任务').click()
  await button(mobile, '确认暂停任务').click()
  await button(mobile, '恢复任务').click()
  const recovery = dialog(mobile, '从暂停处恢复')
  assert.equal((await state()).paused, true)
  assert.equal(await button(recovery, '只读分析').getAttribute('aria-pressed'), 'true')
  await button(recovery, '允许写入项目').click()
  await verify(mobile, 'recover130')
  for (const width of [320, 375, 430, 550, 820]) {
    await mobile.setViewportSize({ width, height: 830 })
    await verify(mobile)
  }
  await mobile.setViewportSize({ width: 390, height: 844 })
  await button(recovery, '确认恢复任务').click()
  await button(mobile, '核对并批准').waitFor()
  const resumed = await state()
  assert.equal(resumed.paused, true)
  assert.equal(resumed.jobs[0].thread, resumed.jobs[1].thread)
  assert.equal(resumed.jobs[0].write, true)
  assert.equal(resumed.jobs[1].recovered, true)
  await mobile.locator('.theme-btn').click()
  await verify(mobile)
  await button(mobile, '核对并批准').click()
  await button(mobile, '仅允许这一次').click()
  await button(mobile, '竖版海报').click()
  await button(mobile, '预览答复').click()
  await button(mobile, '确认答复').click()
  await mobile.locator('.ct-result[data-state=done]').first().waitFor()
  await button(mobile, '恢复队列').click()
  await button(mobile, '确认恢复').click()
  await button(pc, '关闭终端共享').click()
  await button(pc, '确认关闭').click()
  await button(pc, '打开共享终端').waitFor()
  assert.equal((await state()).live.host, 'off')
  await call('control/disable', { project })
  await mobile.locator('.ct-locked').waitFor()
  assert.equal(await mobile.locator('.lv-tasks, .ct-result').count(), 0)
  console.log(
    '✓ shared terminal and turn, steer, suspend, recover, approval, answer and explicit queue resume',
  )
}, 'control')
