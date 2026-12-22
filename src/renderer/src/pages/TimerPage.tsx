import { ChevronDown, Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { CLOCK_STYLES, formatRemaining, PHASES, phaseLabel, TIME_FACES, type ClockStyle, type TimerPhase } from '@/lib/timer'
import { nextPhase, useTimerStore } from '@/lib/timer-store'
import { FlipClock } from '@/pages/timer/FlipClock'
import { RingClock } from '@/pages/timer/RingClock'
import { TomatoClock } from '@/pages/timer/TomatoClock'

export function TimerPage() {
  const style = useTimerStore((state) => state.style)
  const face = useTimerStore((state) => state.face)
  const phase = useTimerStore((state) => state.phase)
  const remainingMs = useTimerStore((state) => state.remainingMs)
  const durationMs = useTimerStore((state) => state.durationMs)
  const running = useTimerStore((state) => state.running)
  const finished = useTimerStore((state) => state.finished)
  const note = useTimerStore((state) => state.note)
  const completedFocus = useTimerStore((state) => state.completedFocus)
  const rounds = useTimerStore((state) => state.rounds)
  const focusMinutes = useTimerStore((state) => state.focusMinutes)
  const shortMinutes = useTimerStore((state) => state.shortMinutes)
  const longMinutes = useTimerStore((state) => state.longMinutes)
  const setStyle = useTimerStore((state) => state.setStyle)
  const setFace = useTimerStore((state) => state.setFace)
  const setMinutes = useTimerStore((state) => state.setMinutes)
  const setRounds = useTimerStore((state) => state.setRounds)
  const selectPhase = useTimerStore((state) => state.selectPhase)
  const start = useTimerStore((state) => state.start)
  const pause = useTimerStore((state) => state.pause)
  const reset = useTimerStore((state) => state.reset)
  const [expanded, setExpanded] = useState(false)
  const [openDuration, setOpenDuration] = useState<TimerPhase | null>(null)

  const value = formatRemaining(remainingMs, face)
  const progress = durationMs <= 0 ? 0 : 1 - remainingMs / durationMs
  const label = phaseLabel(phase)
  const upcoming = nextPhase(phase, completedFocus, rounds)

  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded])

  const onDark = style === 'tomato'
  const controls = (
    <>
      <p className={onDark && expanded ? 'mt-4 text-[13px] text-white/80' : 'mt-4 text-[13px] text-muted-foreground'}>
        {label}
        {finished ? ' · 已结束' : running ? ' · 进行中' : ' · 未开始'}
      </p>
      {note ? <p className={onDark && expanded ? 'mt-2 text-[13px] text-white' : 'mt-2 text-[13px]'}>{note}</p> : null}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {running ? (
          <Button onClick={pause}>暂停</Button>
        ) : (
          <Button onClick={start}>{finished ? '再来一次' : '开始'}</Button>
        )}
        <Button variant="outline" onClick={reset}>
          重置
        </Button>
        {finished ? (
          <Button
            variant="outline"
            onClick={() => {
              selectPhase(upcoming)
              start()
            }}
          >
            开始{phaseLabel(upcoming)}
          </Button>
        ) : null}
      </div>
    </>
  )

  const resizeButtonClass = onDark
    ? 'grid place-items-center rounded-full bg-black/40 text-white shadow-[0_1px_4px_rgba(0,0,0,0.35)] backdrop-blur-sm hover:bg-black/55'
    : 'grid place-items-center rounded-full bg-foreground/80 text-background shadow-[0_1px_4px_rgba(0,0,0,0.2)] hover:bg-foreground'

  return (
    <>
    <div className="h-full overflow-auto px-6 py-6" aria-hidden={expanded || undefined} inert={expanded || undefined}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-9 font-semibold tracking-tight">计时</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">专注一段时间，再休息。钟面和显示方式可以换。</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap justify-end gap-2">
            {CLOCK_STYLES.map((item) => (
              <Button key={item.id} variant={style === item.id ? 'default' : 'outline'} onClick={() => setStyle(item.id)}>
                {item.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {TIME_FACES.map((item) => (
              <Button key={item.id} variant={face === item.id ? 'default' : 'outline'} onClick={() => setFace(item.id)}>
                {item.label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {PHASES.map((item) => (
          <PhaseControl
            key={item.id}
            phase={item.id}
            label={item.label}
            selected={phase === item.id}
            minutes={item.id === 'short' ? shortMinutes : item.id === 'long' ? longMinutes : focusMinutes}
            rounds={rounds}
            disabled={running}
            open={openDuration === item.id}
            onSelect={() => selectPhase(item.id)}
            onToggle={() => setOpenDuration((current) => (current === item.id ? null : item.id))}
            onClose={() => setOpenDuration(null)}
            onMinutes={(minutes) => setMinutes(item.id, minutes)}
            onRounds={setRounds}
          />
        ))}
      </div>

      <div className="relative mt-6 grid place-items-center rounded-2xl bg-card px-4 py-8">
        <div className={style === 'tomato' ? 'relative w-full max-w-[460px]' : 'relative'}>
          <ClockFace style={style} value={value} label={label} progress={progress} />
        </div>
        {controls}
        <button
          type="button"
          aria-label="放大时钟"
          onClick={() => setExpanded(true)}
          className="absolute right-3 bottom-3 z-20 grid size-8 place-items-center rounded-full bg-foreground/80 text-background shadow-[0_1px_4px_rgba(0,0,0,0.2)] hover:bg-foreground"
        >
          <Maximize2 aria-hidden="true" className="size-4" />
        </button>
      </div>

    </div>
    {expanded ? (
      <div className={onDark ? 'fixed inset-0 z-50 bg-[#05070d]' : 'fixed inset-0 z-50 bg-background'} role="dialog" aria-label="放大的时钟">
        <div className="absolute inset-0 grid place-items-center">
          <ClockFace style={style} value={value} label={label} progress={progress} large />
        </div>
        <div className="absolute inset-x-0 bottom-8 z-10 flex flex-col items-center">{controls}</div>
        <button
          type="button"
          aria-label="缩小时钟"
          onClick={() => setExpanded(false)}
          className={`absolute right-4 bottom-4 z-20 size-9 ${resizeButtonClass}`}
        >
          <Minimize2 aria-hidden="true" className="size-4" />
        </button>
      </div>
    ) : null}
    </>
  )
}

function ClockFace({
  style,
  value,
  label,
  progress,
  large = false,
}: {
  style: ClockStyle
  value: string
  label: string
  progress: number
  large?: boolean
}) {
  if (style === 'flip') return <FlipClock value={value} label={label} large={large} />
  if (style === 'ring') return <RingClock value={value} label={label} progress={progress} large={large} />
  return <TomatoClock value={value} label={label} progress={progress} caption={label} large={large} />
}

function PhaseControl({
  phase,
  label,
  selected,
  minutes,
  rounds,
  disabled,
  open,
  onSelect,
  onToggle,
  onClose,
  onMinutes,
  onRounds,
}: {
  phase: TimerPhase
  label: string
  selected: boolean
  minutes: number
  rounds: number
  disabled: boolean
  open: boolean
  onSelect: () => void
  onToggle: () => void
  onClose: () => void
  onMinutes: (minutes: number) => void
  onRounds: (rounds: number) => void
}) {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  return (
    <div ref={root} className="relative flex">
      <Button
        variant={selected ? 'default' : 'outline'}
        disabled={disabled}
        className="rounded-r-none pr-2.5"
        onClick={onSelect}
      >
        {label}
      </Button>
      <button
        type="button"
        aria-label={`调整${label}时长`}
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
        className={
          selected
            ? 'grid h-8 w-7 place-items-center rounded-r-full bg-primary text-primary-foreground hover:bg-[#0062c7] disabled:opacity-40 dark:hover:bg-[#409cff]'
            : 'grid h-8 w-7 place-items-center rounded-r-full bg-muted text-foreground hover:bg-[#dedee3] disabled:opacity-40 dark:hover:bg-[#48484a]'
        }
      >
        <ChevronDown aria-hidden="true" className={open ? 'size-3.5 rotate-180' : 'size-3.5'} />
      </button>
      {open ? (
        <div className="absolute top-full left-0 z-30 mt-1 w-40 rounded-xl bg-card p-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
          <label className="block text-[13px]">
            {label}分钟
            <input
              type="number"
              min={1}
              max={180}
              value={minutes}
              aria-label={`${label}分钟`}
              onChange={(event) => onMinutes(Number(event.target.value))}
              className="mt-1 block h-8 w-full rounded-md border border-border bg-background px-2"
            />
          </label>
          {phase === 'long' ? (
            <label className="mt-3 block text-[13px]">
              几轮后长休息
              <input
                type="number"
                min={1}
                max={12}
                value={rounds}
                aria-label="几轮后长休息"
                onChange={(event) => onRounds(Number(event.target.value))}
                className="mt-1 block h-8 w-full rounded-md border border-border bg-background px-2"
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
