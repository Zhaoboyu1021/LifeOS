import { create } from 'zustand'

export const SIDEBAR_DEFAULT = 240
export const SIDEBAR_MIN = 180
export const SIDEBAR_MAX = 420
export const SECRETARY_DEFAULT = 360
export const SECRETARY_MIN = 280
export const SECRETARY_MAX = 640

type UiState = {
  collapsed: boolean
  secretaryOpen: boolean
  sidebarWidth: number
  secretaryWidth: number
  setCollapsed: (collapsed: boolean) => void
  setSecretaryOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  setSecretaryWidth: (width: number) => void
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)))
}

function loadWidth(key: string, fallback: number, min: number, max: number) {
  if (typeof localStorage === 'undefined') return fallback
  const raw = Number(localStorage.getItem(key))
  return Number.isFinite(raw) && raw > 0 ? clamp(raw, min, max) : fallback
}

function saveWidth(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    // The width still applies for this session when storage is unavailable.
  }
}

export const useUiStore = create<UiState>((set) => ({
  collapsed: false,
  secretaryOpen: true,
  sidebarWidth: loadWidth('lifeos-sidebar-width', SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_MAX),
  secretaryWidth: loadWidth('lifeos-secretary-width', SECRETARY_DEFAULT, SECRETARY_MIN, SECRETARY_MAX),
  setCollapsed: (collapsed) => set({ collapsed }),
  setSecretaryOpen: (secretaryOpen) => set({ secretaryOpen }),
  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_MIN, SIDEBAR_MAX)
    saveWidth('lifeos-sidebar-width', sidebarWidth)
    set({ sidebarWidth })
  },
  setSecretaryWidth: (width) => {
    const secretaryWidth = clamp(width, SECRETARY_MIN, SECRETARY_MAX)
    saveWidth('lifeos-secretary-width', secretaryWidth)
    set({ secretaryWidth })
  },
}))
