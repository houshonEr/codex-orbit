import { useId, type ReactNode } from 'react'
import { ChevronDown, CircleAlert, type LucideIcon } from 'lucide-react'
import { Close, Modal } from './ui'

export function Sheet({
  title,
  icon: Icon,
  close,
  busy,
  error,
  wide,
  backOnEscape,
  children,
  footer,
}: {
  title: string
  icon: LucideIcon
  close: () => void
  busy: boolean
  error?: string
  wide?: boolean
  backOnEscape?: boolean
  children: ReactNode
  footer: ReactNode
}) {
  const leave = () => {
    if (!busy) close()
  }
  return (
    <Modal
      label={title}
      backOnEscape={backOnEscape}
      className={'popup ct-sheet' + (wide ? ' ct-wide' : '')}
      close={leave}
    >
      <div className="popup-inside">
        <header>
          <h2>
            <Icon size={19} />
            {title}
          </h2>
          <Close action={leave} />
        </header>
        <div className="popup-body" inert={busy}>
          {children}
        </div>
        <footer>
          {error && (
            <div className="ct-alert" role="alert">
              <CircleAlert size={16} />
              {error}
            </div>
          )}
          <div className="ct-actions">{footer}</div>
        </footer>
      </div>
    </Modal>
  )
}

export function Choice({
  title,
  label,
  selected,
  select,
  children,
  before,
  locked,
}: {
  title: string
  label?: string
  selected: string
  select: (value: string) => void
  children: ReactNode
  before?: ReactNode
  locked?: boolean
}) {
  const id = useId()
  return (
    <div className="ct-choice">
      {label && <label htmlFor={id}>{label}</label>}
      <div className="ct-select">
        {before}
        <select
          id={id}
          aria-label={title}
          value={selected}
          onChange={(e) => select(e.target.value)}
          disabled={locked}
        >
          {children}
        </select>
        <ChevronDown size={16} />
      </div>
    </div>
  )
}

// Calibrated orbital paths and a ground-station target, decorative only.
export function OrbitPlate() {
  return (
    <svg aria-hidden="true" viewBox="0 0 360 130" className="ct-orbits" fill="none" stroke="currentColor">
      <g opacity=".52">
        <circle cx="197" cy="76" r="90" strokeDasharray="1 6" />
        <circle cx="197" cy="76" r="71" opacity=".55" />
        <circle cx="197" cy="76" r="63" strokeDasharray="3 5" />
        <path d="M197 1v17m0 93v17m-95-52h26m138 0h26" />
        <path d="M35 113q155 8 296-84" opacity=".4" />
        <ellipse cx="197" cy="76" rx="141" ry="30" transform="rotate(-21 197 76)" />
        <ellipse cx="197" cy="76" rx="106" ry="18" transform="rotate(24 197 76)" />
        <circle cx="105" cy="92" r="4" fill="currentColor" />
        <circle cx="277" cy="121" r="3" fill="currentColor" />
        <path d="M65 37h12m-6-6v12m249-42h9m-4.5-4.5v9m-2 90h11m-5.5-5.5v11" />
      </g>
      <g strokeWidth="1.2" opacity=".85">
        <circle cx="197" cy="76" r="35" />
        <ellipse cx="197" cy="76" rx="14" ry="35" transform="rotate(-24 197 76)" />
        <ellipse cx="197" cy="76" rx="28" ry="35" transform="rotate(-24 197 76)" />
        <path d="M165 90a35 7 -24 0 0 64-28M162 75a32 7 -24 0 0 57-26M176 103a32 7 -24 0 0 56-25" />
      </g>
      <g stroke="var(--orange)" transform="translate(269,29)">
        <circle r="14" opacity=".28" />
        <circle r="9" opacity=".55" />
        <circle r="5" fill="var(--orange)" />
      </g>
    </svg>
  )
}
