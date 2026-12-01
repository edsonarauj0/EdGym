import { Timestamp } from 'firebase/firestore'

export type UserRole = 'admin' | 'user'

export type ExerciseDifficulty = 'Iniciante' | 'Intermediário' | 'Avançado'
export type ExerciseCategory = 'Força' | 'Funcional' | 'Cardio' | 'Mobilidade' | 'Isométrico'

export interface LibraryExercise {
  id: string
  name: string
  description: string
  muscleGroups: string[]   // e.g. ["Peito", "Tríceps"]
  equipment: string        // e.g. "Barra", "Sem equipamento"
  sets: string
  reps: string
  restSeconds: number
  difficulty: ExerciseDifficulty
  category: ExerciseCategory
  videoSearchQuery: string
  aiGenerated: boolean
  ownerId?: string
  createdAt: Timestamp
}

export interface AppUser {
  uid: string
  name: string
  email: string
  role: UserRole
  assignedGroupIds: string[]
  currentGroupIndex: number
  isolatedScope?: boolean
  goal?: string
  experienceLevel?: string
  initialWeightKg?: number
  createdAt: Timestamp
}

export interface Equipment {
  id: string
  name: string
  imageUrl: string
  musclesWorked: string[]
  aiSuggestions: string // raw AI tip text
  createdAt: Timestamp
  ownerId?: string
}

export interface Exercise {
  id: string
  name: string
  equipmentId: string
  equipmentName: string
  description: string
  sets: string
  reps: string
  restSeconds: number
  videoSearchQuery: string
  imageUrl?: string
  ownerId?: string
  orderIndex: number
}

export interface WorkoutGroup {
  id: string
  name: string        // e.g., "Grupo A - Superiores Frente"
  description: string
  muscleTarget: string // e.g., "Peito, Ombro, Tríceps"
  exercises: Exercise[]
  assignedUserIds: string[]
  colorHex: string    // visual identifier
  createdAt: Timestamp
  ownerId?: string    // If present, it's a personal group for this user
}

export interface PersonalWorkout {
  id: string
  userId: string
  name: string
  exercises: Exercise[]
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

export interface CompletedExerciseSnapshot {
  id: string
  name: string
  sets: string
  reps: string
  equipmentName?: string
  weightKg?: number
  substitutedFrom?: string
}

export interface TemporarySubstitution {
  originalExerciseId: string
  originalExerciseName: string
  substituteName: string
  equipmentName: string
  sets: string
  reps: string
  restSeconds: number
  description: string
  videoSearchQuery: string
  reason?: string
  createdAt: number
}

export interface WorkoutSession {
  id: string
  userId: string
  date: Timestamp
  groupId: string
  groupName: string
  muscleTarget?: string
  personalWorkoutId?: string
  durationMinutes: number
  bodyWeightKg: number
  notes: string
  completedExerciseIds: string[]
  totalExercises?: number
  exerciseWeights?: Record<string, number>
  exerciseWeightsByName?: Record<string, number>
  completedExercises?: CompletedExerciseSnapshot[]
  createdAt: Timestamp
}

// For calendar display
export interface SessionSummary {
  date: string        // 'YYYY-MM-DD'
  groupName: string
  durationMinutes: number
  bodyWeightKg: number
}
