import { useEffect, useMemo, useRef, useState } from 'react'
import { Timestamp, addDoc, collection, doc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore'
import { format, isSameDay } from 'date-fns'
import {
  Bot,
  Calendar as CalendarIcon,
  CheckSquare,
  Clock,
  Dumbbell,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Undo2,
  Weight,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAuth } from '@/contexts/AuthContext'
import { db } from '@/lib/firebase'
import {
  extractLastExerciseWeights,
  fetchUserSessions,
  formatWeightValue,
  getExerciseKey,
  normalizeExerciseName,
  parseWeightInput,
} from '@/lib/sessions'
import { getYouTubeSearchUrl, parseLocalDateInput, toLocalDateInputValue } from '@/lib/utils'
import { useWorkoutAiStore } from '@/stores/workoutAiStore'
import {
  CompletedExerciseSnapshot,
  Exercise,
  PersonalWorkout,
  TemporarySubstitution,
  WorkoutGroup,
  WorkoutSession,
} from '@/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import confetti from 'canvas-confetti'

interface WorkoutRegistrationDialogProps {
  groups: WorkoutGroup[]
  personalWorkout?: PersonalWorkout | null
  defaultGroupId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onRegistered: () => void
}

interface WorkoutDraft {
  selectedGroupId: string
  completedIds: string[]
  exerciseWeights: Record<string, string>
  tempSubstitutions?: Record<string, TemporarySubstitution>
  startedAt: number
  lastCheckedAt: number | null
  sessionDate?: string
  form: { bodyWeightKg: string; notes: string }
}

function getDraftKey(uid: string) {
  return `edgym_workout_draft_${uid}`
}

function readDraft(uid: string): WorkoutDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(getDraftKey(uid)) || 'null')
    return value && typeof value.startedAt === 'number' ? (value as WorkoutDraft) : null
  } catch {
    return null
  }
}

function removeDraft(uid: string) {
  try {
    localStorage.removeItem(getDraftKey(uid))
  } catch { }
}

export function WorkoutRegistrationDialog({
  groups,
  personalWorkout,
  defaultGroupId,
  open,
  onOpenChange,
  onRegistered,
}: WorkoutRegistrationDialogProps) {
  const { appUser } = useAuth()
  const {
    openAi,
    resumeWorkoutRequested,
    clearResumeWorkout,
    setActiveWorkout,
    tempSubstitutions,
    setTempSubstitutions,
    removeTempSubstitution,
    clearTempSubstitutions,
    openReceipt,
  } = useWorkoutAiStore()

  const [selectedGroupId, setSelectedGroupId] = useState(defaultGroupId ?? '')
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set())
  const [exerciseWeights, setExerciseWeights] = useState<Record<string, string>>({})
  const [lastWeights, setLastWeights] = useState<Record<string, number>>({})
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null)
  const [sessionDate, setSessionDate] = useState(() => toLocalDateInputValue(new Date()))
  const [currentTime, setCurrentTime] = useState(Date.now())
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ bodyWeightKg: '', notes: '' })
  const restoredUserRef = useRef<string | null>(null)
  const wasOpenRef = useRef(false)

  const workoutOptions = useMemo(() => [
    ...(personalWorkout
      ? [{ ...personalWorkout, muscleTarget: 'Plano exclusivo para você', colorHex: '#a855f7', isPersonal: true, isOwnerGroup: false }]
      : []),
    ...groups.map((group) => ({
      ...group,
      isPersonal: false,
      isOwnerGroup: Boolean(group.ownerId && group.ownerId === appUser?.uid),
    })),
  ], [groups, personalWorkout, appUser?.uid])

  const selectedGroup = useMemo(
    () => workoutOptions.find((group) => group.id === selectedGroupId) ?? null,
    [workoutOptions, selectedGroupId],
  )

  const exercises = useMemo(() => selectedGroup?.exercises ?? [], [selectedGroup])

  // Restaura automaticamente caso exista um treino em andamento salvo em rascunho
  useEffect(() => {
    if (!appUser || restoredUserRef.current === appUser.uid) return
    restoredUserRef.current = appUser.uid

    const draft = readDraft(appUser.uid)
    if (draft) {
      if (draft.tempSubstitutions) {
        setTempSubstitutions(draft.tempSubstitutions)
      }
      onOpenChange(true)
    }
  }, [appUser, onOpenChange, setTempSubstitutions])

  // Permite que o painel da IA reabra o modal do treino quando o usuário clicar em "Voltar ao treino"
  useEffect(() => {
    if (resumeWorkoutRequested) {
      clearResumeWorkout()
      onOpenChange(true)
    }
  }, [resumeWorkoutRequested, clearResumeWorkout, onOpenChange])

  // Inicializa o estado APENAS quando o dialog transiciona de fechado -> aberto
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    if (wasOpenRef.current) return
    wasOpenRef.current = true

    const draft = appUser ? readDraft(appUser.uid) : null
    if (draft) {
      setSelectedGroupId(draft.selectedGroupId)
      setCompletedIds(new Set(draft.completedIds))
      setExerciseWeights(draft.exerciseWeights ?? {})
      setStartedAt(draft.startedAt)
      setLastCheckedAt(draft.lastCheckedAt)
      setSessionDate(draft.sessionDate || toLocalDateInputValue(new Date(draft.startedAt)))
      setForm(draft.form ?? { bodyWeightKg: '', notes: '' })
      // Preserva substituições mais recentes já aplicadas na store, mesclando com o rascunho
      const storeSubs = useWorkoutAiStore.getState().tempSubstitutions
      if (Object.keys(storeSubs).length === 0 && draft.tempSubstitutions) {
        setTempSubstitutions(draft.tempSubstitutions)
      }
      return
    }

    const initialGroupId = defaultGroupId || personalWorkout?.id || groups[0]?.id || ''
    setSelectedGroupId(initialGroupId)
    setCompletedIds(new Set())
    setExerciseWeights({})
    setStartedAt(null)
    setLastCheckedAt(null)
    setSessionDate(toLocalDateInputValue(new Date()))
    setForm({ bodyWeightKg: '', notes: '' })
  }, [open, appUser, defaultGroupId, groups, personalWorkout, setTempSubstitutions])

  // Garante um grupo válido caso `groups` carregue logo após o modal abrir
  useEffect(() => {
    if (!open || selectedGroupId || workoutOptions.length === 0) return
    setSelectedGroupId(defaultGroupId || workoutOptions[0].id)
  }, [open, selectedGroupId, workoutOptions, defaultGroupId])

  // Busca os últimos pesos registrados sempre que o grupo selecionado estiver pronto
  useEffect(() => {
    if (!open || !appUser || !selectedGroup) return
    let cancelled = false

    const loadLastWeights = async () => {
      try {
        const sessions = await fetchUserSessions(appUser.uid, 100)
        if (cancelled) return
        const weightsMap = extractLastExerciseWeights(sessions, selectedGroup.exercises ?? [], selectedGroup.id)
        setLastWeights(weightsMap)
      } catch (err) {
        console.error('[WorkoutRegistration] Erro ao buscar últimos pesos:', err)
        if (!cancelled) setLastWeights({})
      }
    }

    loadLastWeights()
    return () => {
      cancelled = true
    }
  }, [open, appUser, selectedGroup])

  // Mantém o contexto do treino ativo sincronizado para o Robô Ed (IA)
  useEffect(() => {
    if (!selectedGroup) {
      if (!startedAt) setActiveWorkout(null)
      return
    }
    if (open || startedAt) {
      setActiveWorkout({
        groupId: selectedGroup.id,
        groupName: selectedGroup.name,
        muscleTarget: selectedGroup.muscleTarget,
        isPersonal: selectedGroup.isPersonal,
        isOwnerGroup: selectedGroup.isOwnerGroup,
        exercises: exercises.map((ex, i) => ({
          ...ex,
          resolvedId: getExerciseKey(ex, selectedGroup.id, i),
        })),
        completedIds: Array.from(completedIds),
      })
    }
  }, [selectedGroup, exercises, completedIds, open, startedAt, setActiveWorkout])

  // Salva rascunho no localStorage enquanto houver treino iniciado
  useEffect(() => {
    if (!appUser || !startedAt) return

    const draft: WorkoutDraft = {
      selectedGroupId,
      completedIds: Array.from(completedIds),
      exerciseWeights,
      tempSubstitutions,
      startedAt,
      lastCheckedAt,
      sessionDate,
      form,
    }

    try {
      localStorage.setItem(getDraftKey(appUser.uid), JSON.stringify(draft))
    } catch { }
  }, [appUser, completedIds, exerciseWeights, tempSubstitutions, form, lastCheckedAt, selectedGroupId, sessionDate, startedAt])

  useEffect(() => {
    if (!startedAt) return
    const interval = window.setInterval(() => setCurrentTime(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [startedAt])

  const progress = exercises.length ? (completedIds.size / exercises.length) * 100 : 0

  // Pausa automática: se passou 1h sem marcar nenhum exercício, congela o cronômetro
  const INACTIVITY_LIMIT_MS = 60 * 60 * 1000
  const lastActivity = Math.max(startedAt ?? 0, lastCheckedAt ?? 0)
  const isFromPreviousDay = startedAt != null && !isSameDay(new Date(startedAt), new Date(currentTime))
  const isTimerPaused = startedAt != null && (currentTime - lastActivity) > INACTIVITY_LIMIT_MS
  const cappedNow = isTimerPaused
    ? (lastCheckedAt ?? (startedAt ?? 0) + INACTIVITY_LIMIT_MS)
    : currentTime
  const elapsedSeconds = startedAt ? Math.max(0, Math.floor((cappedNow - startedAt) / 1000)) : 0
  const elapsedLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(elapsedSeconds % 60).padStart(2, '0')}`

  const setExerciseCompleted = (id: string, checked: boolean) => {
    setCompletedIds((previous) => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
    if (checked) {
      const now = Date.now()
      const currentLastActivity = Math.max(startedAt ?? now, lastCheckedAt ?? 0)
      if (startedAt && (now - currentLastActivity) > INACTIVITY_LIMIT_MS) {
        if (!lastCheckedAt) {
          setLastCheckedAt(startedAt + INACTIVITY_LIMIT_MS)
        }
      } else {
        setLastCheckedAt(now)
      }
    }
  }

  const startWorkout = () => {
    const now = Date.now()
    setStartedAt(now)
    setLastCheckedAt(null)
    setCompletedIds(new Set())
    // Preserva pesos que o usuário eventualmente já tenha digitado antes de iniciar
    if (!sessionDate) {
      setSessionDate(toLocalDateInputValue(new Date(now)))
    }
  }

  const cancelWorkout = () => {
    if (completedIds.size > 0 && !window.confirm('Cancelar o treino em andamento? O progresso marcado será perdido.')) {
      return
    }
    if (appUser) removeDraft(appUser.uid)
    clearTempSubstitutions()
    setActiveWorkout(null)
    setStartedAt(null)
    setLastCheckedAt(null)
    setSessionDate(toLocalDateInputValue(new Date()))
    setCompletedIds(new Set())
    setExerciseWeights({})
  }

  const handleAskAiGeneral = () => {
    // Fecha o modal temporariamente (rascunho já fica salvo) para não conflitar foco com o painel da IA
    onOpenChange(false)
    openAi()
  }

  const handleAskAiSubstitute = (exercise: Exercise, exerciseId: string) => {
    if (!selectedGroup) return
    onOpenChange(false)
    const prompt = `Estou fazendo o treino "${selectedGroup.name}" agora e o aparelho do exercício "${exercise.name}" (ID: ${exerciseId}, ${exercise.sets}x${exercise.reps}) está ocupado. Sugira uma substituição temporária usando os aparelhos disponíveis na academia e já aplique no meu treino de hoje!`
    openAi(prompt)
  }

  const handleWeightChange = (exerciseId: string, value: string) => {
    // Permite números, vírgula ou ponto decimal
    const sanitized = value.replace(/[^0-9.,]/g, '')
    setExerciseWeights((previous) => ({ ...previous, [exerciseId]: sanitized }))
  }

  const handleSave = async () => {
    if (!appUser || !selectedGroup) return
    if (!startedAt) {
      toast.error('Inicie o treino antes de registrá-lo.')
      return
    }
    if (completedIds.size === 0 || !lastCheckedAt) {
      toast.error('Marque ao menos um exercício concluído.')
      return
    }

    const durationMinutes = Math.max(1, Math.ceil((lastCheckedAt - startedAt) / 60000))
    const startedDate = new Date(startedAt)
    const startedDateStr = toLocalDateInputValue(startedDate)
    const resolvedDate =
      !sessionDate || sessionDate === startedDateStr
        ? startedDate
        : parseLocalDateInput(sessionDate, startedDate)

    // Monta os pesos registrados por ID e por nome normalizado
    const recordedWeights: Record<string, number> = {}
    const recordedWeightsByName: Record<string, number> = {}
    const completedSnapshots: CompletedExerciseSnapshot[] = []

    exercises.forEach((ex, index) => {
      const id = getExerciseKey(ex, selectedGroup.id, index)
      const sub = tempSubstitutions[id]
      const effectiveName = sub ? sub.substituteName : ex.name
      const effectiveSets = sub ? sub.sets : String(ex.sets)
      const effectiveReps = sub ? sub.reps : String(ex.reps)
      const effectiveEquipment = sub ? sub.equipmentName : (ex.equipmentName || '')

      const typedWeight = parseWeightInput(exerciseWeights[id])
      // Para exercício substituído temporariamente, só usa o peso digitado hoje (não herda do exercício original)
      const resolvedWeight =
        typedWeight !== null
          ? typedWeight
          : !sub && lastWeights[id] != null
            ? lastWeights[id]
            : null

      if (resolvedWeight !== null) {
        if (!sub) {
          recordedWeights[id] = resolvedWeight
        }
        const normName = normalizeExerciseName(effectiveName)
        if (normName) {
          recordedWeightsByName[normName] = resolvedWeight
        }
      }

      if (completedIds.has(id)) {
        const snapshot: CompletedExerciseSnapshot = {
          id,
          name: effectiveName,
          sets: effectiveSets,
          reps: effectiveReps,
          ...(effectiveEquipment ? { equipmentName: effectiveEquipment } : {}),
          ...(resolvedWeight !== null ? { weightKg: resolvedWeight } : {}),
          ...(sub ? { substitutedFrom: ex.name } : {}),
        }
        completedSnapshots.push(snapshot)
      }
    })

    const parsedBodyWeight = parseWeightInput(form.bodyWeightKg) ?? 0
    const sessionTimestamp = Timestamp.fromDate(resolvedDate)

    setSaving(true)
    try {
      const payload = {
        userId: appUser.uid,
        groupId: selectedGroup.isPersonal ? '' : selectedGroup.id,
        groupName: selectedGroup.name,
        muscleTarget: selectedGroup.muscleTarget || '',
        ...(selectedGroup.isPersonal ? { personalWorkoutId: selectedGroup.id } : {}),
        date: sessionTimestamp,
        durationMinutes,
        bodyWeightKg: parsedBodyWeight,
        notes: form.notes,
        completedExerciseIds: Array.from(completedIds),
        totalExercises: exercises.length,
        exerciseWeights: recordedWeights,
        exerciseWeightsByName: recordedWeightsByName,
        completedExercises: completedSnapshots,
        createdAt: serverTimestamp(),
      }

      const docRef = await addDoc(collection(db, 'sessions'), payload)

      const usersSnapshot = await getDocs(query(collection(db, 'users'), where('uid', '==', appUser.uid)))
      if (!selectedGroup.isPersonal && !usersSnapshot.empty) {
        const userDocument = usersSnapshot.docs[0]
        const assignedGroupIds = userDocument.data().assignedGroupIds ?? []
        const selectedIndex = assignedGroupIds.indexOf(selectedGroup.id)
        if (selectedIndex >= 0 && assignedGroupIds.length > 0) {
          const nextIndex = (selectedIndex + 1) % assignedGroupIds.length
          await updateDoc(doc(db, 'users', userDocument.id), { currentGroupIndex: nextIndex })
        }
      }

      if (!isSameDay(resolvedDate, new Date())) {
        toast.success(`Treino registrado em ${format(resolvedDate, 'dd/MM/yyyy')}! 💪`)
      } else {
        toast.success('Treino registrado com sucesso! 💪')
      }

      confetti({
        particleCount: 150,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#22c55e', '#3b82f6', '#a855f7', '#f97316', '#eab308'],
      })

      const savedSession: WorkoutSession = {
        id: docRef.id,
        userId: appUser.uid,
        groupId: selectedGroup.isPersonal ? '' : selectedGroup.id,
        groupName: selectedGroup.name,
        muscleTarget: selectedGroup.muscleTarget || '',
        ...(selectedGroup.isPersonal ? { personalWorkoutId: selectedGroup.id } : {}),
        date: sessionTimestamp,
        durationMinutes,
        bodyWeightKg: parsedBodyWeight,
        notes: form.notes,
        completedExerciseIds: Array.from(completedIds),
        totalExercises: exercises.length,
        exerciseWeights: recordedWeights,
        exerciseWeightsByName: recordedWeightsByName,
        completedExercises: completedSnapshots,
        createdAt: Timestamp.now(),
      }

      removeDraft(appUser.uid)
      clearTempSubstitutions()
      setActiveWorkout(null)
      setStartedAt(null)
      setLastCheckedAt(null)
      setCompletedIds(new Set())
      setExerciseWeights({})
      onOpenChange(false)
      onRegistered()

      // Abre automaticamente o comprovante de treino para compartilhar com amigos
      openReceipt(savedSession, appUser.name)
    } catch (error) {
      console.error(error)
      toast.error('Não foi possível registrar o treino.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100vh-3rem)] w-[calc(100%-3rem)] max-w-xl gap-0 overflow-x-hidden overflow-y-auto p-0 sm:w-full sm:max-w-xl"
        aria-describedby="workout-registration-description"
      >
        <DialogHeader className="p-6 pb-4 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="flex items-center gap-2">
              <CheckSquare className="size-5 text-primary" />
              Registrar treino
            </DialogTitle>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleAskAiGeneral}
              className="h-8 gap-1.5 border-primary/40 text-xs text-primary hover:bg-primary/10"
            >
              <Bot className="size-3.5" />
              Robô Ed (IA)
            </Button>
          </div>
          <DialogDescription id="workout-registration-description">
            Escolha o treino realizado, registre as cargas e marque os exercícios concluídos.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 px-6 pb-6">
          {isFromPreviousDay && startedAt && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <CalendarIcon className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <div className="space-y-0.5">
                <p className="font-medium text-amber-300">
                  Treino pendente de {format(new Date(startedAt), 'dd/MM/yyyy')}
                </p>
                <p className="text-xs text-muted-foreground">
                  Iniciado em {format(new Date(startedAt), "dd/MM 'às' HH:mm")}. Ao concluir, ele será registrado na data de início para não duplicar o treino de hoje.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label>Qual treino você realizou?</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {workoutOptions.map((group) => {
                const selected = group.id === selectedGroupId
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      if (group.id === selectedGroupId) return
                      if (startedAt && completedIds.size > 0 && !window.confirm('Trocar de treino? O progresso do treino em andamento será perdido.')) {
                        return
                      }
                      if (startedAt && appUser) removeDraft(appUser.uid)
                      clearTempSubstitutions()
                      setSelectedGroupId(group.id)
                      setCompletedIds(new Set())
                      setExerciseWeights({})
                      setLastWeights({})
                      setStartedAt(null)
                      setLastCheckedAt(null)
                      setSessionDate(toLocalDateInputValue(new Date()))
                    }}
                    className={`min-w-0 rounded-lg border p-3 text-left transition-colors ${selected ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'}`}
                  >
                    <span className="flex min-w-0 items-start gap-2 font-medium">
                      <span className="size-2 shrink-0 rounded-lg mt-1.5" style={{ backgroundColor: group.colorHex || '#22c55e' }} />
                      <span className="min-w-0 flex-1 break-words whitespace-normal">{group.name}</span>
                    </span>
                    {group.muscleTarget && (
                      <span className="mt-1 block break-words whitespace-normal text-xs text-muted-foreground">
                        {group.muscleTarget}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          {selectedGroup && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <Label>Exercícios concluídos</Label>
                  <p className={`mt-1 text-xs ${isTimerPaused ? 'text-yellow-500 font-medium' : 'text-muted-foreground'}`}>
                    {isFromPreviousDay
                      ? '⏸ Treino iniciado em outro dia. A data original e a duração foram preservadas.'
                      : isTimerPaused
                        ? '⏸ Cronômetro pausado por inatividade (mais de 1h sem marcações).'
                        : 'A duração final considera sua última marcação. Se um aparelho estiver ocupado, peça uma troca rápida à IA.'}
                  </p>
                </div>
                {!startedAt ? (
                  <Button type="button" size="sm" className="shrink-0" onClick={startWorkout}>
                    <Play className="size-4" /> Iniciar
                  </Button>
                ) : (
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`flex items-center gap-1 text-sm font-semibold ${isTimerPaused ? 'text-yellow-500' : 'text-primary'}`}>
                      {isTimerPaused ? <Pause className="size-4" /> : <Clock className="size-4" />}
                      {elapsedLabel}
                    </span>
                    <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={cancelWorkout}>
                      <X className="size-4" /> Cancelar
                    </Button>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Progresso</span>
                <span className="text-sm font-medium text-primary">{completedIds.size}/{exercises.length}</span>
              </div>
              <Progress value={progress} className="h-2" />
              <div className="space-y-2">
                {exercises.map((exercise: Exercise, index) => {
                  const exerciseId = getExerciseKey(exercise, selectedGroup.id, index)
                  const checked = completedIds.has(exerciseId)
                  const sub = tempSubstitutions[exerciseId]
                  const displayName = sub ? sub.substituteName : exercise.name
                  const displaySets = sub ? sub.sets : String(exercise.sets)
                  const displayReps = sub ? sub.reps : String(exercise.reps)
                  const displayVideo = sub
                    ? (sub.videoSearchQuery || sub.substituteName)
                    : (exercise.videoSearchQuery || exercise.name)
                  const previousWeight = !sub ? lastWeights[exerciseId] : undefined
                  const weightPlaceholder = previousWeight != null ? `↑ ${formatWeightValue(previousWeight)} kg` : 'kg'

                  return (
                    <div
                      key={exerciseId}
                      className={`flex flex-col gap-3 rounded-lg border p-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        checked
                          ? 'border-primary/50 bg-primary/5'
                          : sub
                            ? 'border-amber-500/40 bg-amber-500/5'
                            : 'border-border/60'
                      }`}
                    >
                      {/* Lado esquerdo (Desktop) / Linha principal (Mobile) */}
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                        <div className="flex shrink-0 flex-col items-center gap-2 sm:flex-row sm:gap-3">
                          <Checkbox
                            className="size-6"
                            checked={checked}
                            onCheckedChange={(value) => setExerciseCompleted(exerciseId, value === true)}
                            disabled={!startedAt}
                            aria-label={`Marcar ${displayName} como concluído`}
                          />

                          {/* Badge Mobile */}
                          <Badge
                            variant="outline"
                            className="flex h-auto flex-col items-center justify-center gap-0.5 px-2 py-1 text-center font-semibold leading-none sm:hidden"
                          >
                            <span className="text-[11px] leading-tight">{displaySets}x</span>
                            <div className="flex flex-col items-center text-[10px] leading-none text-muted-foreground">
                              {displayReps.includes('-') ? (
                                <>
                                  <span>{displayReps.split('-')[0].trim()}</span>
                                  <span className="text-[8px] leading-[0.5]">-</span>
                                  <span>{displayReps.split('-')[1].trim()}</span>
                                </>
                              ) : (
                                <span>{displayReps}</span>
                              )}
                            </div>
                          </Badge>
                        </div>

                        <div className="min-w-0 flex-1">
                          <span className={`block break-words pt-0.5 text-base font-medium sm:pt-0 ${checked ? 'text-muted-foreground line-through' : ''}`}>
                            {displayName}
                          </span>

                          {sub && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                              <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-amber-500 text-[10px]">
                                Troca temporária
                              </Badge>
                              <span className="text-muted-foreground">
                                Original: {exercise.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeTempSubstitution(exerciseId)}
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                              >
                                <Undo2 className="size-3" />
                                Desfazer
                              </button>
                            </div>
                          )}

                          {previousWeight != null && !exerciseWeights[exerciseId] && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Última carga: <span className="font-medium text-foreground">{formatWeightValue(previousWeight)} kg</span> (mantida se ficar vazio)
                            </p>
                          )}

                          <div className="mt-2 flex flex-col items-start gap-2 sm:hidden">
                            {/* Input de peso no Mobile */}
                            <div className="flex items-center gap-2">
                              <Input
                                type="text"
                                inputMode="decimal"
                                className="h-8 w-32"
                                value={exerciseWeights[exerciseId] ?? ''}
                                onChange={(event) => handleWeightChange(exerciseId, event.target.value)}
                                placeholder={weightPlaceholder}
                                aria-label={`Peso usado em ${displayName}, em kg`}
                              />
                              <span className="text-xs text-muted-foreground">kg</span>
                            </div>

                            {/* Ações no Mobile */}
                            <div className="flex flex-wrap items-center gap-3">
                              <a
                                href={getYouTubeSearchUrl(displayVideo)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary hover:text-primary/80 inline-flex items-center gap-1.5 text-sm"
                                aria-label={`Ver vídeo de ${displayName}`}
                                title="Ver vídeo"
                              >
                                <ExternalLink className="size-4" />
                                Ver vídeo
                              </a>
                              <button
                                type="button"
                                onClick={() => handleAskAiSubstitute(exercise, exerciseId)}
                                className="inline-flex items-center gap-1 text-xs text-amber-500 hover:underline"
                              >
                                <RefreshCw className="size-3.5" />
                                Aparelho ocupado?
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Lado direito (Desktop) */}
                      <div className="hidden shrink-0 items-center gap-2 sm:ml-auto sm:flex sm:justify-end">
                        <div className="relative">
                          <Input
                            type="text"
                            inputMode="decimal"
                            className="h-8 w-24 min-w-0 shrink-0 pr-7"
                            value={exerciseWeights[exerciseId] ?? ''}
                            onChange={(event) => handleWeightChange(exerciseId, event.target.value)}
                            placeholder={weightPlaceholder}
                            aria-label={`Peso usado em ${displayName}, em kg`}
                          />
                          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                            kg
                          </span>
                        </div>

                        <Badge variant="outline" className="shrink-0 text-xs">
                          {displaySets}x{displayReps}
                        </Badge>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-7 shrink-0 text-amber-500 hover:text-amber-400"
                          onClick={() => handleAskAiSubstitute(exercise, exerciseId)}
                          title="Aparelho ocupado? Pedir substituição temporária à IA"
                          aria-label={`Pedir substituição temporária para ${exercise.name}`}
                        >
                          <RefreshCw className="size-3.5" />
                        </Button>

                        <a
                          href={getYouTubeSearchUrl(displayVideo)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 p-1 text-primary hover:text-primary/80"
                          aria-label={`Ver vídeo de ${displayName}`}
                          title="Ver vídeo"
                        >
                          <ExternalLink className="size-4" />
                        </a>
                      </div>
                    </div>
                  )
                })}
                {exercises.length === 0 && (
                  <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
                    Este grupo ainda não possui exercícios cadastrados.
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="modal-date" className="flex items-center gap-1">
                <CalendarIcon className="size-3" /> Data do treino
              </Label>
              <Input
                id="modal-date"
                type="date"
                max={toLocalDateInputValue(new Date())}
                value={sessionDate}
                onChange={(event) => setSessionDate(event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="modal-weight" className="flex items-center gap-1">
                <Weight className="size-3" /> Peso corporal (kg, opcional)
              </Label>
              <Input
                id="modal-weight"
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 75,5"
                value={form.bodyWeightKg}
                onChange={(event) => setForm({ ...form, bodyWeightKg: event.target.value.replace(/[^0-9.,]/g, '') })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="modal-notes">Observações do dia</Label>
            <Textarea
              id="modal-notes"
              rows={3}
              placeholder="Como você se sentiu?"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
            />
          </div>
        </div>

        <DialogFooter className="sticky bottom-0 mx-0 mb-0 gap-2 border-t bg-background p-4 sm:p-6">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving || !selectedGroup}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Dumbbell className="size-4" />}
            {saving ? 'Salvando...' : 'Registrar treino'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
