// The Reweave mark: a small woven square. Drawn as SVG so it stays sharp at any size.
export function Logo({ size = 36 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Reweave" className="logo">
      <defs>
        <linearGradient id="rw-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill="url(#rw-g)" />
      {/* three horizontal strands, with three vertical ones woven over and under them */}
      <g stroke="#fff" strokeWidth="4.5" strokeLinecap="round" fill="none">
        <path d="M11 17h26" opacity=".95" />
        <path d="M11 24h26" opacity=".95" />
        <path d="M11 31h26" opacity=".95" />
      </g>
      <g stroke="#0f766e" strokeWidth="6.5" strokeLinecap="butt" fill="none">
        <path d="M17 12v10" />
        <path d="M24 26v10" />
        <path d="M31 12v10" />
      </g>
      <g stroke="#fff" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity=".9">
        <path d="M17 11v12" />
        <path d="M24 25v12" />
        <path d="M31 11v12" />
      </g>
    </svg>
  )
}
