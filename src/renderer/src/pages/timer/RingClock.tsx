export function RingClock({
  value,
  label,
  progress,
  large = false,
}: {
  value: string
  label: string
  progress: number
  large?: boolean
}) {
  const radius = 118
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(1, Math.max(0, progress))
  return (
    <div
      className={
        large
          ? 'relative grid size-[min(72vmin,640px)] place-items-center'
          : 'relative grid size-[280px] place-items-center'
      }
      role="timer"
      aria-label={`${label} ${value}`}
    >
      <svg viewBox="0 0 280 280" className="absolute inset-0 size-full" aria-hidden="true">
        <circle cx="140" cy="140" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="10" />
        <circle
          cx="140"
          cy="140"
          r={radius}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform="rotate(-90 140 140)"
        />
      </svg>
      <p
        className={
          large
            ? 'text-[min(12vmin,96px)] leading-none font-semibold tracking-tight tabular-nums'
            : 'text-[42px] leading-none font-semibold tracking-tight tabular-nums'
        }
      >
        {value}
      </p>
    </div>
  )
}
