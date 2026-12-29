import { useSyncExternalStore } from 'react'
import { Moon, Sun } from 'lucide-react'
import { getPref, pref } from './model'

const changed = 'orbit-theme'
const current = () => document.documentElement.dataset.theme === 'dark'
function subscribe(update: () => void) {
  window.addEventListener(changed, update)
  return () => window.removeEventListener(changed, update)
}

function apply(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#14221f' : '#f8f5eb')
  window.dispatchEvent(new Event(changed))
}

export function initializeTheme() {
  const load = () => apply(getPref<string>('theme', 'light') === 'dark')
  load()
  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === 'orbit.theme') load()
  })
}

function toggle() {
  const next = !current()
  pref('theme', next ? 'dark' : 'light')
  apply(next)
}

export function ThemeButton() {
  const dark = useSyncExternalStore(subscribe, current)
  const label = dark ? '切换到日间模式' : '切换到夜间模式'
  const Icon = dark ? Sun : Moon
  return (
    <button type="button" className="icon-btn theme-btn" title={label} aria-label={label} onClick={toggle}>
      <Icon size={18} />
    </button>
  )
}

export function ThemePreference() {
  const dark = useSyncExternalStore(subscribe, current)
  return (
    <div className="preference">
      <div>
        <strong>夜间模式</strong>
        <p>切换深色界面，保留图片原色。仅在此浏览器生效。</p>
      </div>
      <button className="switch" role="switch" aria-label="夜间模式" aria-checked={dark} onClick={toggle}>
        <i />
      </button>
    </div>
  )
}
