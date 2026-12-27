import { chromium, webkit } from 'playwright-core'

export function launchBrowser() {
  const channel = process.env.ORBIT_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
  if (channel === 'webkit') return webkit.launch({ headless: true })
  return chromium.launch({ channel, headless: true, args: ['--no-proxy-server'] })
}
