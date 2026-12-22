import { useEffect } from 'react'
import { create } from 'zustand'

import {
  clampMinutes,
  finishedNote,
  type ClockStyle,
  type TimeFace,
  type TimerPhase,
} from '@/lib/timer'
import type { AssistantTimer } from '@/types'

const PREFS_KEY = 'lifeos-timer-prefs'
const RUN_KEY = 'lifeos-timer-run'

type TimerPrefs = {
  style: ClockStyle
  face: TimeFace
  focusMinutes: number
  shortMinutes: number
  longMinutes: number
  rounds: number
}

type TimerRun = {
  phase: TimerPhase
  remainingMs: number
  durationMs: number
  running: boolean
  endsAt: number | null
  completedFocus: number
  finished: boolean
  note: string | null
}

type TimerState = TimerPrefs &
  TimerRun & {
    setStyle: (style: ClockStyle) => void
    setFace: (face: TimeFace) => void
    setMinutes: (phase: TimerPhase, minutes: number) => void
    setRounds: (rounds: number) => void
    selectPhase: (phase: TimerPhase) => void
    start: () => void
    startCountdown: (minutes: number) => void
    pause: () => void
    reset: () => void
    tick: (now?: number) => void
  }

const defaultPrefs: TimerPrefs = {
  style: 'tomato',
  face: 'hms',
  focusMinutes: 25,
  shortMinutes: 5,
  longMinutes: 15,
  rounds: 4,
}

function minutesFor(prefs: TimerPrefs, phase: TimerPhase) {
  if (phase === 'short') return prefs.shortMinutes
  if (phase === 'long') return prefs.longMinutes
  return prefs.focusMinutes
}

function durationMs(prefs: TimerPrefs, phase: TimerPhase) {
  return minutesFor(prefs, phase) * 60_000
}

function readJson(key: string): unknown {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Preferences still apply for this session when storage is unavailable.
  }
}

function loadPrefs(): TimerPrefs {
  const raw = readJson(PREFS_KEY)
  if (!raw || typeof raw !== 'object') return defaultPrefs
  const value = raw as Partial<TimerPrefs>
  return {
    style: value.style === 'flip' || value.style === 'ring' || value.style === 'tomato' ? value.style : defaultPrefs.style,
    face: value.face === 'hm' || value.face === 'hms' ? value.face : defaultPrefs.face,
    focusMinutes: clampMinutes(Number(value.focusMinutes), defaultPrefs.focusMinutes),
    shortMinutes: clampMinutes(Number(value.shortMinutes), defaultPrefs.shortMinutes),
    longMinutes: clampMinutes(Number(value.longMinutes), defaultPrefs.longMinutes),
    rounds: Math.min(12, Math.max(1, Math.round(Number(value.rounds) || defaultPrefs.rounds))),
  }
}

function loadRun(prefs: TimerPrefs): TimerRun {
  const idle: TimerRun = {
    phase: 'focus',
    remainingMs: durationMs(prefs, 'focus'),
    durationMs: durationMs(prefs, 'focus'),
    running: false,
    endsAt: null,
    completedFocus: 0,
    finished: false,
    note: null,
  }
  const raw = readJson(RUN_KEY)
  if (!raw || typeof raw !== 'object') return idle
  const value = raw as Partial<TimerRun>
  const phase = value.phase === 'short' || value.phase === 'long' || value.phase === 'focus' ? value.phase : 'focus'
  const duration = durationMs(prefs, phase)
  const remaining = Number(value.remainingMs)
  const endsAt = typeof value.endsAt === 'number' ? value.endsAt : null
  const running = value.running === true && endsAt !== null
  const now = Date.now()
  const left = running && endsAt !== null ? Math.max(0, endsAt - now) : Number.isFinite(remaining) ? Math.max(0, remaining) : duration
  const finished = left === 0
  return {
    phase,
    remainingMs: left,
    durationMs: duration,
    running: running && left > 0,
    endsAt: running && left > 0 ? endsAt : null,
    completedFocus: Math.max(0, Math.round(Number(value.completedFocus) || 0)),
    finished,
    note: finished ? finishedNote(phase) : typeof value.note === 'string' ? value.note : null,
  }
}

function savePrefs(state: TimerPrefs) {
  writeJson(PREFS_KEY, {
    style: state.style,
    face: state.face,
    focusMinutes: state.focusMinutes,
    shortMinutes: state.shortMinutes,
    longMinutes: state.longMinutes,
    rounds: state.rounds,
  })
}

function saveRun(state: TimerRun) {
  writeJson(RUN_KEY, {
    phase: state.phase,
    remainingMs: state.remainingMs,
    durationMs: state.durationMs,
    running: state.running,
    endsAt: state.endsAt,
    completedFocus: state.completedFocus,
    finished: state.finished,
    note: state.note,
  })
}

function announce(note: string) {
  if (typeof Notification === 'undefined') return
  try {
    if (Notification.permission === 'granted') {
      new Notification('LifeOS 计时', { body: note })
      return
    }
    if (Notification.permission === 'default') {
      void Notification.requestPermission().then((permission) => {
        if (permission === 'granted') new Notification('LifeOS 计时', { body: note })
      })
    }
  } catch {
    // The page still shows the finished note when the system notice is unavailable.
  }
}

const initialPrefs = loadPrefs()
const initialRun = loadRun(initialPrefs)

export const useTimerStore = create<TimerState>((set, get) => ({
  ...initialPrefs,
  ...initialRun,
  setStyle: (style) => {
    set({ style })
    savePrefs(get())
  },
  setFace: (face) => {
    set({ face })
    savePrefs(get())
  },
  setMinutes: (phase, minutes) => {
    const next = clampMinutes(minutes, minutesFor(get(), phase))
    const patch: Partial<TimerState> =
      phase === 'short' ? { shortMinutes: next } : phase === 'long' ? { longMinutes: next } : { focusMinutes: next }
    const state = get()
    if (!state.running && state.phase === phase) {
      const duration = next * 60_000
      Object.assign(patch, { durationMs: duration, remainingMs: duration, finished: false, note: null, endsAt: null })
    }
    set(patch)
    savePrefs(get())
    saveRun(get())
  },
  setRounds: (rounds) => {
    set({ rounds: Math.min(12, Math.max(1, Math.round(rounds) || 4)) })
    savePrefs(get())
  },
  selectPhase: (phase) => {
    const state = get()
    if (state.running) return
    const duration = durationMs(state, phase)
    set({
      phase,
      durationMs: duration,
      remainingMs: duration,
      finished: false,
      note: null,
      endsAt: null,
    })
    saveRun(get())
  },
  start: () => {
    const state = get()
    const remaining = state.finished || state.remainingMs <= 0 ? state.durationMs : state.remainingMs
    const endsAt = Date.now() + remaining
    set({ running: true, remainingMs: remaining, endsAt, finished: false, note: null })
    saveRun(get())
  },
  startCountdown: (minutes) => {
    const next = clampMinutes(minutes, get().focusMinutes)
    const duration = next * 60_000
    set({
      phase: 'focus',
      focusMinutes: next,
      durationMs: duration,
      remainingMs: duration,
      running: true,
      endsAt: Date.now() + duration,
      finished: false,
      note: null,
    })
    savePrefs(get())
    saveRun(get())
  },
  pause: () => {
    const state = get()
    if (!state.running || state.endsAt === null) return
    set({ running: false, remainingMs: Math.max(0, state.endsAt - Date.now()), endsAt: null })
    saveRun(get())
  },
  reset: () => {
    const state = get()
    set({
      running: false,
      remainingMs: state.durationMs,
      endsAt: null,
      finished: false,
      note: null,
    })
    saveRun(get())
  },
  tick: (now = Date.now()) => {
    const state = get()
    if (!state.running || state.endsAt === null) return
    const remaining = Math.max(0, state.endsAt - now)
    if (remaining > 0) {
      set({ remainingMs: remaining })
      return
    }
    const completedFocus = state.phase === 'focus' ? state.completedFocus + 1 : state.completedFocus
    const note = finishedNote(state.phase)
    set({
      running: false,
      remainingMs: 0,
      endsAt: null,
      finished: true,
      completedFocus,
      note,
    })
    saveRun(get())
    announce(note)
  },
}))

export function useTimerTicker() {
  const running = useTimerStore((state) => state.running)
  const tick = useTimerStore((state) => state.tick)
  useEffect(() => {
    if (!running) return
    tick()
    const id = window.setInterval(() => tick(), 200)
    return () => window.clearInterval(id)
  }, [running, tick])
}

export function applyAssistantTimer(command: AssistantTimer) {
  const store = useTimerStore.getState()
  if (command.action === 'pause') {
    store.pause()
    return
  }
  if (command.action === 'resume') {
    store.start()
    return
  }
  if (command.action === 'reset') {
    store.reset()
    return
  }
  store.startCountdown(command.minutes ?? store.focusMinutes)
}

export function nextPhase(phase: TimerPhase, completedFocus: number, rounds: number): TimerPhase {
  if (phase !== 'focus') return 'focus'
  return completedFocus > 0 && completedFocus % rounds === 0 ? 'long' : 'short'
}
