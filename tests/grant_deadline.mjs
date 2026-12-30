// All grants in this test are synthetic. No clocks on the host are changed.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, button, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const { projects, tasks } = await call('board')
  const [sky, sea] = ['星图工作室', '潮汐观测站'].map((name) => projects.find((p) => p.name === name).id)
  const task = tasks.find((t) => t.project === sky && t.state === 'running')
  const rights = ['execute', 'interrupt', 'approve']
  const writes = []
  let offset = -3600000
  const now = () => Date.now() + offset
  let until = now() + 3600000
  const trust = Date.now() + 86400000
  function hub(local) {
    const active = until > now()
    return {
      local,
      serverTime: now(),
      activeProject: active ? sea : '',
      activeTask: '',
      devices: [],
      setup: '',
      free: 0,
      temporaryProject: active ? sea : '',
      temporaryUntil: active ? until : 0,
      readiness: { installed: true, listener: true, selectable: true, lockAccess: true, desktop: null },
      projects: [
        {
          project: sky,
          rights,
          mode: 'trusted',
          until: trust,
          reason: '',
          ticket: local ? '' : 'a'.repeat(32),
          tasks: [{ task: task.id, state: 'running', current: false, approval: false, selectable: !local }],
        },
        ...(active
          ? [{ project: sea, rights, mode: 'temporary', until, reason: '', ticket: '', tasks: [] }]
          : []),
      ],
    }
  }
  async function open(page, local) {
    await page.route('**/api/control/**', async (route) => {
      const operation = route.request().url().split('/api/control/')[1]
      if (operation === 'summary')
        return route.fulfill({ json: { hub: true, projects: [], inbox: { approve: 0, answer: 0, join: 0 } } })
      if (operation === 'hub') return route.fulfill({ json: hub(local) })
      if (operation === 'status') return route.fallback()
      writes.push(operation)
      return route.abort()
    })
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      await button(page, '全项目任务台').click()
    } else await page.locator('.mobile-nav .command-nav').click()
    await page.locator('.kp-banner').waitFor()
  }
  const check = async (page, width, height, name) => {
    await page.setViewportSize({ width, height })
    await inspect(page)
    assert.deepEqual(
      await page
        .locator('.kp-expiry,.kp-expiry summary,.kp-head,.kp-note,.kp-actions')
        .evaluateAll((nodes) =>
          nodes
            .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
            .map((el) => el.className),
        ),
      [],
    )
    if (name && process.env.ORBIT_EXPIRY_SHOTS) {
      const dir = process.env.ORBIT_EXPIRY_SHOTS
      await mkdir(dir, { recursive: true })
      await sharp(await page.screenshot({ animations: 'disabled' }))
        .webp({ quality: 92 })
        .toFile(dir + '/expiry' + name + '460.webp')
    }
  }
  await open(mobile, false)
  const timer = mobile.locator('.kp-banner .kp-expiry')
  assert.equal(await timer.count(), 0)
  // A phone one hour ahead still sees the remaining time from the computer.
  until = now() + 275000
  await button(mobile, '同步任务台').click()
  await timer.getByText('临时控制 · 约 5 分钟后到期').waitFor()
  await timer.locator('summary').focus()
  await mobile.keyboard.press('Enter')
  await timer.getByText(/将取消/).waitFor()
  await check(mobile, 320, 740)
  // Laptop and phone now agree on time. A replaced lease starts collapsed.
  offset = 0
  until = now() + 90000
  await button(mobile, '同步任务台').click()
  await timer
    .locator('summary')
    .filter({ hasText: /约 2 分钟后到期/ })
    .waitFor()
  assert.equal(await timer.getAttribute('open'), null)
  await check(mobile, 390, 866, 'phone')
  await timer.locator('summary').click()
  await timer.getByText(/桌面原对话不会因此暂停/).waitFor()
  await check(mobile, 390, 912, 'impact')
  await open(pc, true)
  await pc.locator('.kp-banner .kp-expiry summary').click()
  await check(pc, 1366, 920, 'wide')
  await mobile.locator('.hb-card .hb-entry').first().click()
  const review = mobile.getByRole('dialog', { name: '确认接管任务', exact: true })
  await review.locator('.kp-expiry summary').click()
  await check(mobile, 390, 978, 'change')
  await check(mobile, 844, 390)
  await check(mobile, 320, 640)
  until = now() + 45000
  await review.getByText(/任务或授权已变化/).waitFor()
  assert.equal(await button(review, '确认接管').count(), 0)
  await button(review, '返回').click()
  await mobile.locator('.theme-btn').click()
  await timer.getByText('临时控制 · 1 分钟内到期').waitFor()
  await check(mobile, 390, 872, 'night')
  until = now() - 1
  await button(mobile, '同步任务台').click()
  await mobile.locator('.kp-banner').waitFor({ state: 'detached' })
  assert.equal(await mobile.locator('.kp-expiry').count(), 0)
  await mobile.locator('.hb-card .hb-entry').waitFor()
  assert.deepEqual(writes, [])
  console.log(
    '✓ original temporary deadline, skewed clock, expiry impact, fresh disclosure, no auto-extension or submission',
  )
}, 'control')
