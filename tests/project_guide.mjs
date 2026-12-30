// The single simulated request below is intercepted and dropped before reaching the server.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { button, fixture, inspect } from './studio110.mjs'

await fixture(async ({ pc, phone, call }) => {
  const mobile = await phone()
  const board = await call('board')
  const project = board.projects.find((p) => p.name === '星图工作室').id
  const turn = board.tasks.find((t) => t.project === project && t.state === 'running')
  const base = await call('control/status', { project })
  const now = Date.now()
  const until = now + 3600000
  const rights = ['execute', 'interrupt', 'approve']
  const job = {
    id: 'sample-job',
    thread: turn.thread,
    task: turn.id,
    mode: 'new',
    state: 'running',
    title: turn.title,
    prompt: '核对星图在手机上的阅读体验。',
    caption: '',
    write: false,
    mobile: true,
    created: now - 60000,
    updated: now,
    text: '已检查星图图例，正在核对窄屏上的标题和间距。',
    question: null,
  }
  const exercise = async (page, local) => {
    let online = true,
      enabled = local,
      drop = false,
      track = '',
      rev = 1
    const writes = []
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('online')))
    const trigger = page.locator('.ct-project-hero .cg-open')
    const projectSelect = page.getByLabel('切换控制项目')
    const guide = page.getByRole('dialog', { name: '控制指南', exact: true })
    const search = guide.getByRole('textbox', { name: '搜索控制指南' })
    await page.route('**/api/control/**', (route) => {
      const request = route.request()
      const op = request.url().split('/api/control/')[1]
      const data = request.postDataJSON()
      const send = (json) => route.fulfill({ json })
      if (op === 'summary')
        return send({
          hub: true,
          inbox: { approve: 0, answer: 0, join: 0 },
          projects: [
            {
              project,
              hub: true,
              enabled,
              waiting: 0,
              running: Number(enabled),
              queued: 0,
              rev: String(rev),
            },
          ],
        })
      if (op === 'hub')
        return send({
          local,
          activeProject: project,
          activeTask: turn.id,
          serverTime: Date.now(),
          devices: [],
          setup: '',
          free: 0,
          projects: [
            {
              project,
              mode: 'active',
              rights,
              until,
              reason: '',
              ticket: '',
              tasks: [{ task: turn.id, state: 'running', current: true, selectable: false, approval: false }],
            },
          ],
        })
      if (op === 'status')
        return online
          ? send({
              ...base,
              project: data.project,
              local,
              serverTime: Date.now(),
              enabled,
              channel: 'example-' + rev,
              rev: String(rev),
              until: enabled ? until : 0,
              rights: enabled ? rights : [],
              devices: [],
              jobs: enabled ? [job] : [],
              receipts: track
                ? [
                    {
                      id: track,
                      op: 'steer',
                      task: turn.id,
                      state: 'confirmed',
                      created: now,
                      updated: Date.now(),
                    },
                  ]
                : [],
            })
          : route.abort()
      writes.push(op)
      if (drop && op === 'steer') {
        track = data.track
        drop = false
        online = false
      }
      return route.abort()
    })
    const check = async (width, height, shot) => {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => window.scrollTo(0, 0))
      await inspect(page)
      const over = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.ct-project-hero,.ct-title,.cg-title,.cg-open,.ct-line,.ct-live,.ct-toolbar,.ct-page,.rc-lost,.rc-recheck,.cg-dialog,.cg-dialog *',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      )
      assert.deepEqual(over, [], width + ' px ' + JSON.stringify(over))
      if (await guide.isVisible()) return
      assert.ok(
        await trigger.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return (
            width >= 40 &&
            height >= 40 &&
            el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          )
        }),
        'Guide button must remain reachable at ' + width + ' px',
      )
      if (shot && process.env.ORBIT_GUIDE_SHOTS) {
        await page.mouse.move(0, 0)
        await sharp(await page.screenshot({ animations: 'disabled' }))
          .webp({ quality: 93 })
          .toFile(process.env.ORBIT_GUIDE_SHOTS + '/guide' + shot + '870.webp')
      }
    }
    const open = async () => {
      await trigger.press('Enter')
      await guide.waitFor()
      assert.equal(await page.locator('dialog[open]').count(), 1)
      await page.keyboard.press('/')
      await search.fill('断线')
    }
    const close = async () => {
      assert.equal(await search.inputValue(), '断线')
      await button(guide, '关闭控制指南').click()
      await page.waitForFunction(() => document.activeElement?.matches('.ct-project-hero .cg-open'))
      assert.equal(await page.locator('dialog[open]').count(), 0)
    }
    await page.reload()
    if (local) {
      await page.locator('.main-nav button').filter({ hasText: '远程控制' }).click()
      if ((await projectSelect.inputValue()) !== project) await projectSelect.selectOption(project)
      await page.locator('.ct-project-hero .ct-setup').waitFor()
    } else {
      await page.locator('.mobile-nav .command-nav').click()
      await page.locator('.hb-current').click()
      await page.locator('.ct-locked').waitFor()
    }
    await check(320, 740)
    await open()
    await check(704, 320)
    online = false
    await refresh()
    await page.getByText('暂时无法连接任务控制', { exact: true }).waitFor()
    await close()
    await check(320, 740)
    await open()
    enabled = online = true
    rev++
    await refresh()
    await page.locator('.ct-progress').waitFor()
    await close()
    assert.equal(await projectSelect.inputValue(), project)
    assert.deepEqual(writes, [])
    for (const width of [320, 384, 387, 430, 508, 528, 586, 725]) await check(width, 740)
    if (local) await check(1440, 925, 'wide')
    else {
      await page.locator('.ct-project-hero .qs-open').waitFor()
      await check(390, 884, 'phone')
      await page.locator('.theme-btn').click()
    }

    // A missing response may leave the user on the offline header. The same
    // project, query, delivery number and keyboard return target must survive.
    await button(page, '追加指令').click()
    await page.getByLabel('追加内容').fill('再核对图例。')
    await button(page, '预览指令').click()
    drop = true
    await button(page, '确认追加').click()
    await page.locator('.rc-lost .rc-recheck[data-state=offline]').waitFor()
    assert.match(track, /^[a-f0-9]{32}$/)
    const number = '#' + track.slice(-8).toUpperCase()
    assert.equal(await page.locator('.rc-subject code').textContent(), number)
    await check(320, 740)
    await check(387, 740)
    await check(744, 320)
    if (!local) await check(390, 884, 'lost')
    await open()
    await check(320, 740)
    online = true
    await refresh()
    await page.locator('.rc-recheck[data-state=confirmed]').waitFor()
    await close()
    assert.equal(await page.locator('.rc-subject code').textContent(), number)
    assert.equal(await projectSelect.inputValue(), project)
    await check(320, 740)
    assert.deepEqual(writes, ['steer'])
    await page.unrouteAll({ behavior: 'wait' })
  }
  await exercise(pc, true)
  await exercise(mobile, false)
  console.log(
    '✓ Project guide, no grants, reconnect focus and query, same receipt, no replay, phone, PC, dark and landscape',
  )
}, 'control')
