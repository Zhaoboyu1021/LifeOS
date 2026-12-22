type TomatoLayout = {
  viewBox: string
  width: number
  height: number
  cx: number
  cy: number
  rx: number
  ry: number
  tickCy: number
  tickInner: number
  tickOuter: number
  leafScale: number
}

const COMPACT: TomatoLayout = {
  viewBox: '0 0 420 360',
  width: 420,
  height: 360,
  cx: 210,
  cy: 372,
  rx: 286,
  ry: 228,
  tickCy: 140,
  tickInner: 86,
  tickOuter: 102,
  leafScale: 1.05,
}

const LARGE: TomatoLayout = {
  viewBox: '0 0 1000 720',
  width: 1000,
  height: 720,
  cx: 500,
  cy: 728,
  rx: 720,
  ry: 488,
  tickCy: 228,
  tickInner: 156,
  tickOuter: 184,
  leafScale: 2.35,
}

function horizonArc(layout: TomatoLayout, lift: number) {
  const points: string[] = []
  for (let index = 0; index <= 28; index += 1) {
    const angle = Math.PI * (1 - index / 28)
    const x = layout.cx + (layout.rx + lift) * Math.cos(angle)
    const y = layout.cy - (layout.ry + lift) * Math.sin(angle)
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`)
  }
  return `M ${points.join(' L ')}`
}

export function TomatoClock({
  value,
  label,
  progress,
  caption,
  large = false,
}: {
  value: string
  label: string
  progress: number
  caption: string
  large?: boolean
}) {
  const layout = large ? LARGE : COMPACT
  const clamped = Math.min(1, Math.max(0, progress))
  const arc = horizonArc(layout, large ? 10 : 6)
  const tomatoTop = layout.cy - layout.ry
  const leafX = layout.cx
  const leafY = tomatoTop + 8
  const timeTop = `${(((tomatoTop + layout.ry * (large ? 0.22 : 0.34)) / layout.height) * 100).toFixed(1)}%`
  const bodyId = large ? 'lifeos-tomato-body-large' : 'lifeos-tomato-body'
  const shadeId = large ? 'lifeos-tomato-shade-large' : 'lifeos-tomato-shade'
  const arcId = large ? 'lifeos-tomato-arc-large' : 'lifeos-tomato-arc'
  const glowId = large ? 'lifeos-tomato-glow-large' : 'lifeos-tomato-glow'

  return (
    <div
      className={
        large
          ? 'relative h-full w-full overflow-hidden bg-[#05070d] text-white'
          : 'relative h-[360px] w-full max-w-[460px] overflow-hidden rounded-[28px] bg-[#05070d] text-white'
      }
      role="timer"
      aria-label={`${label} ${value}`}
    >
      <svg
        viewBox={layout.viewBox}
        preserveAspectRatio={large ? 'xMidYMax meet' : 'xMidYMid meet'}
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={bodyId} cx="36%" cy="22%" r="78%">
            <stop offset="0%" stopColor="#ff8a70" />
            <stop offset="42%" stopColor="#e23b2f" />
            <stop offset="100%" stopColor="#8d1716" />
          </radialGradient>
          <radialGradient id={shadeId} cx="70%" cy="78%" r="55%">
            <stop offset="0%" stopColor="rgba(40,0,0,0.28)" />
            <stop offset="100%" stopColor="rgba(40,0,0,0)" />
          </radialGradient>
          <linearGradient id={arcId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#9be7ff" />
            <stop offset="45%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#ffe7a3" />
          </linearGradient>
          <filter id={glowId} x="-30%" y="-40%" width="160%" height="180%">
            <feGaussianBlur stdDeviation={large ? 8 : 6} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {Array.from({ length: 27 }, (_, index) => {
          const angle = Math.PI * (1 - index / 26)
          const outer = index % 3 === 0 ? layout.tickOuter + 6 : layout.tickOuter
          return (
            <line
              key={index}
              x1={layout.cx + Math.cos(angle) * layout.tickInner}
              y1={layout.tickCy - Math.sin(angle) * layout.tickInner}
              x2={layout.cx + Math.cos(angle) * outer}
              y2={layout.tickCy - Math.sin(angle) * outer}
              stroke="rgba(255,255,255,0.38)"
              strokeWidth={index % 3 === 0 ? 1.6 : 1}
              strokeLinecap="round"
            />
          )
        })}
        <ellipse cx={layout.cx} cy={layout.cy} rx={layout.rx} ry={layout.ry} fill={`url(#${bodyId})`} />
        <ellipse cx={layout.cx} cy={layout.cy} rx={layout.rx} ry={layout.ry} fill={`url(#${shadeId})`} />
        <ellipse
          cx={layout.cx - layout.rx * 0.28}
          cy={tomatoTop + layout.ry * 0.28}
          rx={layout.rx * 0.18}
          ry={layout.ry * 0.08}
          fill="rgba(255,255,255,0.18)"
        />
        <g transform={`translate(${leafX} ${leafY}) scale(${layout.leafScale}) translate(-210 -118)`}>
          <path
            d="M210 96 C200 70, 174 62, 152 76 C174 84, 190 100, 210 118 C230 100, 246 84, 268 76 C246 62, 220 70, 210 96 Z"
            fill="#3f9a45"
          />
          <path d="M210 96 C206 76, 214 56, 226 44" fill="none" stroke="#2f7a36" strokeWidth="6" strokeLinecap="round" />
        </g>
        <path d={arc} fill="none" stroke="rgba(186,230,255,0.28)" strokeWidth={large ? 7 : 5} />
        <path
          d={arc}
          fill="none"
          stroke={`url(#${arcId})`}
          strokeWidth={large ? 8 : 5.5}
          strokeLinecap="round"
          filter={`url(#${glowId})`}
          pathLength={100}
          strokeDasharray={100}
          strokeDashoffset={100 * (1 - clamped)}
        />
      </svg>
      <div className="absolute inset-x-0 z-10 text-center" style={{ top: timeTop }}>
        <p
          className={
            large
              ? 'text-[min(12vmin,112px)] leading-none font-semibold tracking-tight tabular-nums drop-shadow-[0_2px_12px_rgba(0,0,0,0.55)]'
              : 'text-[56px] leading-none font-semibold tracking-tight tabular-nums drop-shadow-[0_2px_12px_rgba(0,0,0,0.55)]'
          }
        >
          {value}
        </p>
        <p className={large ? 'mt-4 text-[min(2.4vmin,20px)] text-white/75' : 'mt-3 text-[13px] text-white/75'}>{caption}</p>
      </div>
    </div>
  )
}
