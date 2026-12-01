import { create } from 'zustand'
import type { Exercise, TemporarySubstitution, WorkoutSession } from '@/types'

export interface ActiveWorkoutContext {
  groupId: string
  groupName: string
  muscleTarget?: string
  isPersonal: boolean
  isOwnerGroup: boolean
  exercises: Array<Exercise & { resolvedId: string }>
  completedIds: string[]
}

interface WorkoutAiState {
  aiOpen: boolean
  pendingPrompt: string | null
  openAi: (prompt?: string) => void
  closeAi: () => void
  consumePendingPrompt: () => string | null

  resumeWorkoutRequested: boolean
  requestResumeWorkout: () => void
  clearResumeWorkout: () => void

  activeWorkout: ActiveWorkoutContext | null
  setActiveWorkout: (ctx: ActiveWorkoutContext | null) => void

  tempSubstitutions: Record<string, TemporarySubstitution>
  setTempSubstitutions: (subs: Record<string, TemporarySubstitution>) => void
  applyTempSubstitution: (sub: TemporarySubstitution) => void
  removeTempSubstitution: (originalExerciseId: string) => void
  clearTempSubstitutions: () => void

  workoutsVersion: number
  bumpWorkoutsVersion: () => void

  receiptSession: WorkoutSession | null
  receiptAthleteName: string
  openReceipt: (session: WorkoutSession, athleteName?: string) => void
  closeReceipt: () => void
}

export const useWorkoutAiStore = create<WorkoutAiState>((set, get) => ({
  aiOpen: false,
  pendingPrompt: null,
  openAi: (prompt) =>
    set({
      aiOpen: true,
      ...(prompt ? { pendingPrompt: prompt } : {}),
    }),
  closeAi: () => set({ aiOpen: false }),
  consumePendingPrompt: () => {
    const prompt = get().pendingPrompt
    if (prompt) set({ pendingPrompt: null })
    return prompt
  },

  resumeWorkoutRequested: false,
  requestResumeWorkout: () => set({ aiOpen: false, resumeWorkoutRequested: true }),
  clearResumeWorkout: () => set({ resumeWorkoutRequested: false }),

  activeWorkout: null,
  setActiveWorkout: (ctx) => set({ activeWorkout: ctx }),

  tempSubstitutions: {},
  setTempSubstitutions: (subs) => set({ tempSubstitutions: subs }),
  applyTempSubstitution: (sub) =>
    set((state) => ({
      tempSubstitutions: {
        ...state.tempSubstitutions,
        [sub.originalExerciseId]: sub,
      },
    })),
  removeTempSubstitution: (originalExerciseId) =>
    set((state) => {
      const next = { ...state.tempSubstitutions }
      delete next[originalExerciseId]
      return { tempSubstitutions: next }
    }),
  clearTempSubstitutions: () => set({ tempSubstitutions: {} }),

  workoutsVersion: 0,
  bumpWorkoutsVersion: () => set((state) => ({ workoutsVersion: state.workoutsVersion + 1 })),

  receiptSession: null,
  receiptAthleteName: '',
  openReceipt: (session, athleteName = '') =>
    set({ receiptSession: session, receiptAthleteName: athleteName }),
  closeReceipt: () => set({ receiptSession: null }),
}))
