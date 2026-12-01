import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { getSessionTimestampMs } from '@/lib/utils'
import type { Exercise, WorkoutSession } from '@/types'

export function normalizeExerciseName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function getExerciseKey(exercise: Pick<Exercise, 'id'>, groupId: string, index: number): string {
  return exercise.id && exercise.id.trim() !== '' ? exercise.id : `${groupId}-${index}`
}

export function parseWeightInput(raw: string | number | undefined | null): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null
  }
  const cleaned = raw
    .trim()
    .replace(/kg$/i, '')
    .trim()
    .replace(',', '.')
  if (!cleaned) return null
  const num = Number(cleaned)
  return Number.isFinite(num) && num >= 0 ? num : null
}

export function formatWeightValue(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(1).replace('.', ',')
}

/**
 * Busca sessões do usuário com fallback automático caso o índice composto
 * (userId + createdAt) ainda não exista no Firestore.
 */
export async function fetchUserSessions(uid: string, maxCount = 100): Promise<WorkoutSession[]> {
  try {
    const q = query(
      collection(db, 'sessions'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(maxCount),
    )
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as WorkoutSession))
      .sort((a, b) => getSessionTimestampMs(b) - getSessionTimestampMs(a))
  } catch (err) {
    console.warn('[Sessions] Fallback sem orderBy (índice composto ausente):', err)
    const simpleQuery = query(
      collection(db, 'sessions'),
      where('userId', '==', uid),
    )
    const snap = await getDocs(simpleQuery)
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as WorkoutSession))
      .sort((a, b) => getSessionTimestampMs(b) - getSessionTimestampMs(a))
      .slice(0, maxCount)
  }
}

/**
 * Extrai a última carga registrada para cada exercício do grupo, buscando primeiro
 * pelo ID do exercício e depois pelo nome normalizado (resiste a edições/reordenações).
 */
export function extractLastExerciseWeights(
  sessions: WorkoutSession[],
  exercises: Exercise[],
  groupId: string,
): Record<string, number> {
  const result: Record<string, number> = {}
  const exerciseMeta = exercises.map((ex, index) => ({
    key: getExerciseKey(ex, groupId, index),
    normalizedName: normalizeExerciseName(ex.name),
  }))

  for (const session of sessions) {
    const byId = session.exerciseWeights
    const byName = session.exerciseWeightsByName
    const snapshots = session.completedExercises

    for (const meta of exerciseMeta) {
      if (result[meta.key] !== undefined) continue

      if (byId && byId[meta.key] !== undefined && Number.isFinite(Number(byId[meta.key]))) {
        result[meta.key] = Number(byId[meta.key])
        continue
      }

      if (byName && meta.normalizedName && byName[meta.normalizedName] !== undefined) {
        const val = Number(byName[meta.normalizedName])
        if (Number.isFinite(val)) {
          result[meta.key] = val
          continue
        }
      }

      if (snapshots && meta.normalizedName) {
        const match = snapshots.find(
          (snap) =>
            (snap.id === meta.key || normalizeExerciseName(snap.name) === meta.normalizedName) &&
            snap.weightKg != null &&
            Number.isFinite(Number(snap.weightKg)),
        )
        if (match?.weightKg != null) {
          result[meta.key] = Number(match.weightKg)
        }
      }
    }

    if (Object.keys(result).length === exerciseMeta.length) {
      break
    }
  }

  return result
}

/**
 * Extrai a série histórica de cargas de um exercício específico a partir das sessões.
 */
export function getExerciseWeightFromSession(
  session: WorkoutSession,
  exerciseId: string,
  exerciseName: string,
): number | null {
  if (session.exerciseWeights && session.exerciseWeights[exerciseId] !== undefined) {
    const val = Number(session.exerciseWeights[exerciseId])
    if (Number.isFinite(val)) return val
  }

  const normName = normalizeExerciseName(exerciseName)
  if (session.exerciseWeightsByName && normName && session.exerciseWeightsByName[normName] !== undefined) {
    const val = Number(session.exerciseWeightsByName[normName])
    if (Number.isFinite(val)) return val
  }

  if (session.completedExercises && normName) {
    const match = session.completedExercises.find(
      (snap) =>
        (snap.id === exerciseId || normalizeExerciseName(snap.name) === normName) &&
        snap.weightKg != null &&
        Number.isFinite(Number(snap.weightKg)),
    )
    if (match?.weightKg != null) return Number(match.weightKg)
  }

  return null
}
