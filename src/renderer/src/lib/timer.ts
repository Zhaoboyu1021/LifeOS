export type ClockStyle = 'flip' | 'ring' | 'tomato'
export type TimeFace = 'hm' | 'hms'
export type TimerPhase = 'focus' | 'short' | 'long'

export const CLOCK_STYLES: { id: ClockStyle; label: string }[] = [
  { id: 'flip', label: '翻页' },
  { id: 'ring', label: '圆环' },
  { id: 'tomato', label: '番茄' },
]

export const TIME_FACES: { id: TimeFace; label: string }[] = [
  { id: 'hms', label: '时分秒' },
  { id: 'hm', label: '时分' },
]

export const PHASES: { id: TimerPhase; label: string }[] = [
  { id: 'focus', label: '专注' },
  { id: 'short', label: '短休息' },
  { id: 'long', label: '长休息' },
]

export function clampMinutes(value: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(180, Math.max(1, Math.round(value)))
}

export function formatRemaining(ms: number, face: TimeFace) {
  const safe = Math.max(0, ms)
  if (face === 'hm') {
    const totalMinutes = Math.ceil(safe / 60000)
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
  }
  const totalSeconds = Math.ceil(safe / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function phaseLabel(phase: TimerPhase) {
  return PHASES.find((item) => item.id === phase)?.label ?? '专注'
}

export function finishedNote(phase: TimerPhase) {
  if (phase === 'focus') return '这一段专注结束了。'
  if (phase === 'short') return '短休息结束了。'
  return '长休息结束了。'
}
