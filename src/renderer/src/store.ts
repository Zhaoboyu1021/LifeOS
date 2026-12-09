import { create } from 'zustand'

type UiState = {
  collapsed: boolean
  secretaryOpen: boolean
  setCollapsed: (collapsed: boolean) => void
  setSecretaryOpen: (open: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  collapsed: false,
  secretaryOpen: true,
  setCollapsed: (collapsed) => set({ collapsed }),
  setSecretaryOpen: (secretaryOpen) => set({ secretaryOpen }),
}))
