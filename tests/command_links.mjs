import assert from 'node:assert/strict'
import { fixture, button, inspect } from './studio110.mjs'
await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const { projects, archive } = await call('board')
  const project = projects.find((p) => p.name === '星图工作室').id
  const snapshot = archive.items.find((i) => i.snapshot.version === 4 && i.project === project)
  const status = () => call('control/status', { project })
  const device = (await status()).devices[0].id
  await button(mobile, '控制设置').waitFor()
  assert.equal(await button(mobile, '新建任务').count(), 0)
  await call('collab/enable', { device, project, minutes: 30, confirm: true })
  await call('control/enable', {
    device,
    project,
    minutes: 30,
    rights: ['execute', 'interrupt', 'approve'],
    confirm: true,
  })
  await mobile.reload()
  await button(mobile, '新建任务').waitFor()
  await inspect(mobile, 'mobile-home120')
  await mobile.locator('.mobile-nav').getByText('画廊', { exact: true }).click()
  const select = mobile.locator('.archive-card').filter({ hasText: '环月海报' }).locator('.archive-select')
  await select.click()
  await button(mobile, '基于此版发起任务').waitFor()
  await button(mobile, '标注与选版').first().click()
  const box = mobile.getByRole('dialog', { name: '标注与选版' })
  await button(box, '框选区域').click()
  // Drawing mode switches the thumbnail to a larger source. WebKit can still be decoding the old one.
  const art = box.locator('.co-canvas.drawing').first()
  await art.scrollIntoViewIfNeeded()
  await mobile.waitForFunction(() => {
    const image = document.querySelector('.co-canvas.drawing img')
    return image?.complete && image.naturalWidth > 0 && image.currentSrc === image.src
  })
  await art.locator('img').evaluate((i) => i.decode())
  const b = await art.boundingBox()
  await mobile.mouse.move(b.x + b.width * 0.17, b.y + b.height * 0.24)
  await mobile.mouse.down()
  await mobile.mouse.move(b.x + b.width * 0.72, b.y + b.height * 0.58, { steps: 9 })
  await mobile.mouse.up()
  await box.locator('.co-rect').waitFor()
  await box.getByLabel('修改意见').fill('调整标题间距，保留月亮位置。')
  await button(box, '交给 Codex · 先预览').click()
  const compose = mobile.getByRole('dialog', { name: '新建远程任务' })
  await compose.waitFor()
  assert.match(await compose.getByLabel('任务要求').inputValue(), /调整标题间距/)
  await compose.getByLabel('本次框选区域').waitFor()
  await compose.getByAltText('本次请求附图').waitFor()
  await button(compose, '预览执行').click()
  const sheet = mobile.getByRole('dialog', { name: '确认远程任务' })
  await sheet.getByAltText('本次请求附图').evaluate((i) => i.decode())
  await sheet.getByLabel('本次框选区域').waitFor()
  assert.match(await sheet.innerText(), /左 1[67]\.\d%.*上 2[34]\.\d%.*宽 5[45]\.\d%.*高 3[34]\.\d%/)
  await inspect(mobile, 'review120')
  assert.equal((await status()).jobs.length, 0)
  await button(sheet, '确认执行').click()
  await button(pc, '待确认 1').waitFor()
  const job = (await status()).jobs[0]
  assert.equal(job.task, snapshot.task)
  assert.equal(job.mode, 'resume')
  assert.equal(job.mobile, true)
  assert.match(job.caption, /V04/)
  assert.ok(job.prompt.includes('调整标题间距'))
  for (const width of [320, 375, 430, 760, 1280, 1440]) {
    await pc.setViewportSize({ width, height: 980 })
    await inspect(pc)
  }
  await inspect(pc, 'home120')
  await button(pc, '待确认 1').click()
  await button(pc, '核对并批准').click()
  await button(pc, '仅允许这一次').click()
  await mobile.getByText('选择发布尺寸', { exact: true }).first().waitFor()
  await call('control/disable', { project })
  await mobile.getByText('此项目仅可查看', { exact: true }).waitFor()
  assert.equal(await mobile.getByText('选择发布尺寸', { exact: true }).count(), 0)
  await pc.locator('.main-nav').getByText('项目一览', { exact: true }).click()
  await pc.locator('.project-card').filter({ hasText: '星图工作室' }).locator('.stretch').click()
  await pc.locator('.turn-select').filter({ hasText: '定稿环月海报的青绿色夜景' }).first().click()
  await button(pc, '继续原对话').click()
  await pc.getByRole('dialog', { name: '新建远程任务' }).waitFor()
  console.log(
    '✓ home and project entry points, snapshot + coordinates, confirm before sending, PC approval and immediate grant removal',
  )
}, 'control')
