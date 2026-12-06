import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { pct } from '../lib/format.ts'

export function Card({ title, eyebrow, actions, children, className }: { title?: string; eyebrow?: string; actions?: ReactNode; children: ReactNode; className?: string }): React.JSX.Element {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || eyebrow || actions) && (
        <header className="card-head">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            {title && <h2>{title}</h2>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info'

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }): React.JSX.Element {
  return <span className={`badge ${tone}`}>{children}</span>
}

export function Banner({ tone = 'info', children }: { tone?: Tone; children: ReactNode }): React.JSX.Element {
  return (
    <div className={`banner ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export function Btn({ kind = 'secondary', small, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'quiet' | 'danger'; small?: boolean }): React.JSX.Element {
  return <button type="button" {...rest} className={`btn ${kind} ${small ? 'small' : ''} ${className ?? ''}`} />
}

export function Progress({ received, total, indeterminate }: { received: number; total: number | null; indeterminate?: boolean }): React.JSX.Element {
  const p = pct(received, total)
  return (
    <div className="progress" role="progressbar" aria-valuenow={indeterminate ? undefined : p} aria-valuemin={0} aria-valuemax={100}>
      <div className={`bar ${indeterminate ? 'indeterminate' : ''}`} style={indeterminate ? undefined : { width: `${p}%` }} />
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): React.JSX.Element {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={t.id === value ? 'active' : ''} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}
