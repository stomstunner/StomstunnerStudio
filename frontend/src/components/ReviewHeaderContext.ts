import { createContext } from 'react'

export interface ReviewHeaderState {
  title: string
  clipCount: number
  keptCount: number
  exportDisabled: boolean
  onBack: () => void
  onExportKept: () => void
}

export const ReviewHeaderContext = createContext<((state: ReviewHeaderState | null) => void) | null>(null)
