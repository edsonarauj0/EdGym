import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { useAuth } from '@/contexts/AuthContext'
import { canAccessScopedItem } from '@/lib/scope'
import { useWorkoutAiStore } from '@/stores/workoutAiStore'
import { getExerciseKey } from '@/lib/sessions'
import { getYouTubeSearchUrl } from '@/lib/utils'
import { Equipment, Exercise, LibraryExercise, PersonalWorkout, WorkoutGroup } from '@/types'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Dumbbell,
  Plus,
  Trash2,
  Loader2,
  Play,
  Bot,
  ChevronDown,
  ChevronUp,
  Pencil,
  ExternalLink,
  ArrowUp,
  ArrowDown,
  Copy,
  Monitor,
  BookOpen,
  Search,
  Clock,
  Check,
  X,
} from 'lucide-react'
import { WorkoutRegistrationDialog } from '@/components/user/WorkoutRegistrationDialog'
import { ExerciseEditorDialog } from '@/components/shared/ExerciseEditorDialog'
import { toast } from 'sonner'

const GROUP_COLORS = [
  '#22c55e', '#3b82f6', '#a855f7', '#f59e0b',
  '#ef4444', '#06b6d4', '#ec4899', '#84cc16',
]

type TargetKind = 'personal_group' | 'personal_workout'

interface ManageableGroup {
  id: string
  name: string
  muscleTarget?: string
  description?: string
  colorHex: string
  exercises: Exercise[]
  kind: 'personal_group' | 'personal_workout' | 'assigned_group'
  editable: boolean
}

export function UserWorkoutsPage() {
  const { appUser } = useAuth()
  const navigate = useNavigate()
  const workoutsVersion = useWorkoutAiStore((state) => state.workoutsVersion)
  const bumpWorkoutsVersion = useWorkoutAiStore((state) => state.bumpWorkoutsVersion)
  const openAi = useWorkoutAiStore((state) => state.openAi)

  const [personalGroups, setPersonalGroups] = useState<WorkoutGroup[]>([])
  const [assignedGroups, setAssignedGroups] = useState<WorkoutGroup[]>([])
  const [personalWorkout, setPersonalWorkout] = useState<PersonalWorkout | null>(null)
  const [equipmentList, setEquipmentList] = useState<Equipment[]>([])
  const [equipmentExercises, setEquipmentExercises] = useState<Exercise[]>([])
  const [libraryExercises, setLibraryExercises] = useState<LibraryExercise[]>([])

  const [loading, setLoading] = useState(true)
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null)
  const [registrationOpen, setRegistrationOpen] = useState(false)
  const [selectedGroupToStart, setSelectedGroupToStart] = useState<string | undefined>()

  // Criar grupo
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [createForm, setCreateForm] = useState({
    name: '',
    muscleTarget: '',
    description: '',
    colorHex: GROUP_COLORS[0],
  })

  // Editar metadados do grupo
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [editGroupForm, setEditGroupForm] = useState({
    name: '',
    muscleTarget: '',
    description: '',
    colorHex: GROUP_COLORS[0],
  })
  const [savingGroupMeta, setSavingGroupMeta] = useState(false)

  // Modal de editar/criar exercício
  const [exerciseEditorState, setExerciseEditorState] = useState<{
    open: boolean
    targetId: string
    targetKind: TargetKind
    exercise: Exercise | null
    exerciseIndex: number | null
  }>({
    open: false,
    targetId: '',
    targetKind: 'personal_group',
    exercise: null,
    exerciseIndex: null,
  })

  // Modal de adicionar exercício (Aparelhos / Biblioteca / Manual)
  const [addExerciseTarget, setAddExerciseTarget] = useState<{
    id: string
    name: string
    kind: TargetKind
  } | null>(null)
  const [addTab, setAddTab] = useState<'equipment' | 'library' | 'manual'>('equipment')
  const [addSearch, setAddSearch] = useState('')
  const [addingId, setAddingId] = useState<string | null>(null)

  const loadWorkouts = useCallback(async () => {
    if (!appUser) return
    setLoading(true)
    try {
      const [pgSnap, pwSnap, equipSnap, eqExSnap, libSnap] = await Promise.all([
        getDocs(query(collection(db, 'workoutGroups'), where('ownerId', '==', appUser.uid))),
        getDoc(doc(db, 'personalWorkouts', appUser.uid)),
        getDocs(collection(db, 'equipment')),
        getDocs(collection(db, 'exercises')),
        getDocs(collection(db, 'libraryExercises')),
      ])

      const loadedPersonalGroups = pgSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkoutGroup))
      setPersonalGroups(loadedPersonalGroups)

      if (pwSnap.exists()) {
        setPersonalWorkout({ id: pwSnap.id, ...pwSnap.data() } as PersonalWorkout)
      } else {
        setPersonalWorkout(null)
      }

      const validGroupIds = (appUser.assignedGroupIds || []).filter((id: string) => id && id.trim() !== '')
      let loadedAssigned: WorkoutGroup[] = []
      if (validGroupIds.length > 0) {
        const groupsSnaps = await Promise.all(
          validGroupIds.map((groupId: string) => getDoc(doc(db, 'workoutGroups', groupId))),
        )
        loadedAssigned = groupsSnaps
          .filter((s) => s.exists())
          .map((s) => ({ id: s.id, ...s.data() } as WorkoutGroup))
      }
      setAssignedGroups(loadedAssigned)

      // Aparelhos e exercícios visíveis no escopo do usuário
      const visibleEquip = equipSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as Equipment))
        .filter((eq) => canAccessScopedItem(eq, appUser, false))
      const visibleEquipIds = new Set(visibleEquip.map((e) => e.id))
      setEquipmentList(visibleEquip)

      const loadedEqExercises = eqExSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as Exercise))
        .filter(
          (ex) =>
            (!ex.equipmentId || visibleEquipIds.has(ex.equipmentId)) &&
            canAccessScopedItem(ex, appUser, false),
        )
      setEquipmentExercises(loadedEqExercises)

      setLibraryExercises(
        libSnap.docs
          .map((d) => ({ id: d.id, ...d.data() } as LibraryExercise))
          .filter((ex) => canAccessScopedItem(ex, appUser, false)),
      )

      // Expande o primeiro grupo automaticamente na primeira carga
      setExpandedGroupId((current) => {
        if (current) return current
        return loadedPersonalGroups[0]?.id ?? (pwSnap.exists() ? pwSnap.id : loadedAssigned[0]?.id ?? null)
      })
    } catch (err) {
      console.error(err)
      toast.error('Erro ao carregar treinos.')
    } finally {
      setLoading(false)
    }
  }, [appUser])

  useEffect(() => {
    loadWorkouts()
  }, [loadWorkouts, workoutsVersion])

  const dialogGroups = useMemo(
    () => [...personalGroups, ...assignedGroups],
    [personalGroups, assignedGroups],
  )

  const allManageableGroups = useMemo<ManageableGroup[]>(() => {
    const items: ManageableGroup[] = []

    for (const g of personalGroups) {
      items.push({
        id: g.id,
        name: g.name,
        muscleTarget: g.muscleTarget || (g as any).focus || '',
        description: g.description || '',
        colorHex: g.colorHex || '#22c55e',
        exercises: g.exercises || [],
        kind: 'personal_group',
        editable: true,
      })
    }

    if (personalWorkout) {
      items.push({
        id: personalWorkout.id,
        name: personalWorkout.name,
        muscleTarget: 'Treino personalizado',
        description: '',
        colorHex: '#a855f7',
        exercises: personalWorkout.exercises || [],
        kind: 'personal_workout',
        editable: true,
      })
    }

    for (const g of assignedGroups) {
      items.push({
        id: g.id,
        name: g.name,
        muscleTarget: g.muscleTarget || (g as any).focus || '',
        description: g.description || '',
        colorHex: g.colorHex || '#3b82f6',
        exercises: g.exercises || [],
        kind: 'assigned_group',
        editable: false,
      })
    }

    return items
  }, [personalGroups, personalWorkout, assignedGroups])

  const persistExercises = async (targetId: string, targetKind: TargetKind, nextExercises: Exercise[]) => {
    const normalized = nextExercises.map((ex, idx) => ({
      ...ex,
      id: ex.id || crypto.randomUUID(),
      orderIndex: idx,
    }))

    if (targetKind === 'personal_workout') {
      await setDoc(
        doc(db, 'personalWorkouts', targetId),
        {
          exercises: normalized,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      )
    } else {
      await updateDoc(doc(db, 'workoutGroups', targetId), {
        exercises: normalized,
        updatedAt: serverTimestamp(),
      })
    }
    bumpWorkoutsVersion()
  }

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!appUser || !createForm.name.trim()) return

    setCreatingGroup(true)
    try {
      const ref = await addDoc(collection(db, 'workoutGroups'), {
        name: createForm.name.trim(),
        muscleTarget: createForm.muscleTarget.trim(),
        focus: createForm.muscleTarget.trim(),
        description: createForm.description.trim(),
        colorHex: createForm.colorHex,
        exercises: [],
        assignedUserIds: [],
        ownerId: appUser.uid,
        createdAt: serverTimestamp(),
      })
      toast.success(`Grupo "${createForm.name.trim()}" criado!`)
      setCreateForm({ name: '', muscleTarget: '', description: '', colorHex: GROUP_COLORS[0] })
      setShowCreateForm(false)
      setExpandedGroupId(ref.id)
      bumpWorkoutsVersion()
    } catch (err) {
      console.error(err)
      toast.error('Erro ao criar grupo de treino.')
    } finally {
      setCreatingGroup(false)
    }
  }

  const startEditingGroup = (group: ManageableGroup) => {
    setEditingGroupId(group.id)
    setEditGroupForm({
      name: group.name,
      muscleTarget: group.muscleTarget || '',
      description: group.description || '',
      colorHex: group.colorHex || GROUP_COLORS[0],
    })
  }

  const handleSaveGroupMeta = async (group: ManageableGroup) => {
    if (!editGroupForm.name.trim()) {
      toast.error('Informe o nome do grupo.')
      return
    }
    setSavingGroupMeta(true)
    try {
      if (group.kind === 'personal_workout') {
        await setDoc(
          doc(db, 'personalWorkouts', group.id),
          { name: editGroupForm.name.trim(), updatedAt: serverTimestamp() },
          { merge: true },
        )
      } else {
        await updateDoc(doc(db, 'workoutGroups', group.id), {
          name: editGroupForm.name.trim(),
          muscleTarget: editGroupForm.muscleTarget.trim(),
          focus: editGroupForm.muscleTarget.trim(),
          description: editGroupForm.description.trim(),
          colorHex: editGroupForm.colorHex,
          updatedAt: serverTimestamp(),
        })
      }
      toast.success('Grupo atualizado!')
      setEditingGroupId(null)
      bumpWorkoutsVersion()
    } catch (err) {
      console.error(err)
      toast.error('Erro ao atualizar grupo.')
    } finally {
      setSavingGroupMeta(false)
    }
  }

  const handleDeletePersonalGroup = async (groupId: string, name: string) => {
    if (!confirm(`Deseja excluir o grupo "${name}"?`)) return
    try {
      await deleteDoc(doc(db, 'workoutGroups', groupId))
      toast.success('Grupo excluído.')
      if (expandedGroupId === groupId) setExpandedGroupId(null)
      bumpWorkoutsVersion()
    } catch (err) {
      console.error(err)
      toast.error('Erro ao excluir grupo.')
    }
  }

  const handleCloneAssignedGroup = async (group: ManageableGroup) => {
    if (!appUser) return
    try {
      const clonedExercises = (group.exercises || []).map((ex, idx) => ({
        ...ex,
        id: ex.id || crypto.randomUUID(),
        orderIndex: idx,
      }))
      const ref = await addDoc(collection(db, 'workoutGroups'), {
        name: `${group.name} (Meu)`,
        muscleTarget: group.muscleTarget || '',
        focus: group.muscleTarget || '',
        description: group.description || '',
        colorHex: group.colorHex || '#22c55e',
        exercises: clonedExercises,
        assignedUserIds: [],
        ownerId: appUser.uid,
        createdAt: serverTimestamp(),
      })
      toast.success('Cópia pessoal criada! Agora você pode alterar e excluir exercícios livremente.')
      setExpandedGroupId(ref.id)
      bumpWorkoutsVersion()
    } catch (err) {
      console.error(err)
      toast.error('Não foi possível criar cópia personalizada.')
    }
  }

  const handleSaveExercise = async (updated: Exercise) => {
    const { targetId, targetKind, exerciseIndex } = exerciseEditorState
    const group = allManageableGroups.find((g) => g.id === targetId)
    if (!group) return

    const currentList = [...group.exercises]
    if (exerciseIndex !== null && exerciseIndex >= 0 && exerciseIndex < currentList.length) {
      currentList[exerciseIndex] = { ...updated, orderIndex: exerciseIndex }
      toast.success(`Exercício "${updated.name}" atualizado!`)
    } else {
      currentList.push({ ...updated, orderIndex: currentList.length })
      toast.success(`Exercício "${updated.name}" adicionado!`)
    }

    await persistExercises(targetId, targetKind, currentList)
  }

  const handleDeleteExercise = async (group: ManageableGroup, exerciseIndex: number, exerciseName: string) => {
    if (!confirm(`Remover "${exerciseName}" de "${group.name}"?`)) return
    try {
      const next = group.exercises.filter((_, idx) => idx !== exerciseIndex)
      await persistExercises(group.id, group.kind as TargetKind, next)
      toast.success('Exercício removido.')
    } catch (err) {
      console.error(err)
      toast.error('Erro ao remover exercício.')
    }
  }

  const handleMoveExercise = async (group: ManageableGroup, index: number, direction: -1 | 1) => {
    const targetIdx = index + direction
    if (targetIdx < 0 || targetIdx >= group.exercises.length) return
    const next = [...group.exercises]
    const temp = next[index]
    next[index] = next[targetIdx]
    next[targetIdx] = temp
    try {
      await persistExercises(group.id, group.kind as TargetKind, next)
    } catch (err) {
      console.error(err)
      toast.error('Erro ao reordenar exercícios.')
    }
  }

  const handleQuickAddExercise = async (sourceKey: string, exercise: Omit<Exercise, 'id' | 'orderIndex'>) => {
    if (!addExerciseTarget) return
    const group = allManageableGroups.find((g) => g.id === addExerciseTarget.id)
    if (!group) return

    setAddingId(sourceKey)
    try {
      const next: Exercise[] = [
        ...group.exercises,
        {
          ...exercise,
          id: crypto.randomUUID(),
          orderIndex: group.exercises.length,
        },
      ]
      await persistExercises(addExerciseTarget.id, addExerciseTarget.kind, next)
      toast.success(`"${exercise.name}" adicionado ao grupo "${group.name}"!`)
    } catch (err) {
      console.error(err)
      toast.error('Erro ao adicionar exercício.')
    } finally {
      setAddingId(null)
    }
  }

  const equipById = useMemo(() => {
    const map: Record<string, Equipment> = {}
    equipmentList.forEach((eq) => { map[eq.id] = eq })
    return map
  }, [equipmentList])

  const filteredEquipmentExercises = useMemo(() => {
    const q = addSearch.trim().toLowerCase()
    if (!q) return equipmentExercises
    return equipmentExercises.filter((ex) => {
      const eq = equipById[ex.equipmentId]
      return (
        ex.name.toLowerCase().includes(q) ||
        (ex.equipmentName || '').toLowerCase().includes(q) ||
        (eq?.name || '').toLowerCase().includes(q) ||
        (eq?.musclesWorked || []).some((m) => m.toLowerCase().includes(q))
      )
    })
  }, [equipmentExercises, equipById, addSearch])

  const filteredLibraryExercises = useMemo(() => {
    const q = addSearch.trim().toLowerCase()
    if (!q) return libraryExercises
    return libraryExercises.filter(
      (ex) =>
        ex.name.toLowerCase().includes(q) ||
        (ex.equipment || '').toLowerCase().includes(q) ||
        (ex.muscleGroups || []).some((m) => m.toLowerCase().includes(q)),
    )
  }, [libraryExercises, addSearch])

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Dumbbell className="w-6 h-6 text-primary" />
            Meus Treinos
          </h1>
          <p className="text-muted-foreground mt-1">
            Crie grupos, veja seus exercícios e altere, reordene ou exclua quando quiser.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/equipment')}>
            <Monitor className="w-4 h-4 mr-1.5" />
            Aparelhos (Foto IA)
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openAi('Analise meus treinos atuais e sugira melhorias ou ajustes.')}
          >
            <Bot className="w-4 h-4 mr-1.5 text-primary" />
            Ajustar com IA
          </Button>
          <Button size="sm" onClick={() => setShowCreateForm((v) => !v)}>
            <Plus className="w-4 h-4 mr-1.5" />
            Novo Grupo
          </Button>
        </div>
      </div>

      {/* Formulário para criar novo grupo */}
      {showCreateForm && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-base">Criar novo grupo de treino</CardTitle>
            <CardDescription>
              Depois de criar, você poderá adicionar exercícios dos aparelhos, da biblioteca ou manualmente.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="new-group-name">Nome do grupo *</Label>
                  <Input
                    id="new-group-name"
                    placeholder="Ex: Grupo A - Peito e Tríceps"
                    value={createForm.name}
                    onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new-group-muscle">Foco muscular</Label>
                  <Input
                    id="new-group-muscle"
                    placeholder="Ex: Peito, Ombro, Tríceps"
                    value={createForm.muscleTarget}
                    onChange={(e) => setCreateForm({ ...createForm, muscleTarget: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-group-desc">Descrição (opcional)</Label>
                <Textarea
                  id="new-group-desc"
                  rows={2}
                  placeholder="Objetivo ou observações do treino..."
                  value={createForm.description}
                  onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label>Cor identificadora</Label>
                <div className="flex flex-wrap gap-2">
                  {GROUP_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`w-7 h-7 rounded-lg border-2 transition-all ${
                        createForm.colorHex === color ? 'border-foreground scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: color }}
                      onClick={() => setCreateForm({ ...createForm, colorHex: color })}
                    />
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={creatingGroup}>
                  {creatingGroup && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                  Criar Grupo
                </Button>
                <Button type="button" variant="outline" onClick={() => setShowCreateForm(false)}>
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Lista de grupos com exercícios expansíveis */}
      {allManageableGroups.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center text-muted-foreground space-y-3">
            <Dumbbell className="w-12 h-12 mx-auto opacity-30" />
            <p className="font-medium">Você ainda não possui grupos de treino.</p>
            <p className="text-sm">
              Clique em <strong>Novo Grupo</strong> acima, envie fotos dos seus aparelhos em{' '}
              <strong>Aparelhos</strong> ou peça ao <strong>Robô Ed (IA)</strong> montar para você!
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {allManageableGroups.map((group) => {
            const isExpanded = expandedGroupId === group.id
            const isEditingMeta = editingGroupId === group.id

            return (
              <Card
                key={`${group.kind}-${group.id}`}
                className={`border transition-colors ${
                  group.kind === 'personal_group' ? 'border-primary/40' : 'border-border'
                }`}
              >
                <CardHeader className="pb-3">
                  {isEditingMeta ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs">Nome do grupo</Label>
                          <Input
                            value={editGroupForm.name}
                            onChange={(e) => setEditGroupForm({ ...editGroupForm, name: e.target.value })}
                          />
                        </div>
                        {group.kind === 'personal_group' && (
                          <div className="space-y-1">
                            <Label className="text-xs">Foco muscular</Label>
                            <Input
                              value={editGroupForm.muscleTarget}
                              onChange={(e) => setEditGroupForm({ ...editGroupForm, muscleTarget: e.target.value })}
                            />
                          </div>
                        )}
                      </div>
                      {group.kind === 'personal_group' && (
                        <>
                          <div className="space-y-1">
                            <Label className="text-xs">Descrição</Label>
                            <Textarea
                              rows={2}
                              value={editGroupForm.description}
                              onChange={(e) => setEditGroupForm({ ...editGroupForm, description: e.target.value })}
                            />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {GROUP_COLORS.map((color) => (
                              <button
                                key={color}
                                type="button"
                                className={`w-6 h-6 rounded-md border-2 ${
                                  editGroupForm.colorHex === color ? 'border-foreground scale-110' : 'border-transparent'
                                }`}
                                style={{ backgroundColor: color }}
                                onClick={() => setEditGroupForm({ ...editGroupForm, colorHex: color })}
                              />
                            ))}
                          </div>
                        </>
                      )}
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => handleSaveGroupMeta(group)} disabled={savingGroupMeta}>
                          {savingGroupMeta ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />}
                          Salvar
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setEditingGroupId(null)}>
                          <X className="w-3.5 h-3.5 mr-1" />
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedGroupId(isExpanded ? null : group.id)}
                        className="flex items-start gap-3 text-left flex-1 min-w-0"
                      >
                        <span
                          className="w-4 h-4 rounded-md shrink-0 mt-1"
                          style={{ backgroundColor: group.colorHex }}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-lg">{group.name}</CardTitle>
                            <Badge variant="secondary" className="text-[11px]">
                              {group.kind === 'personal_group'
                                ? 'Meu Grupo'
                                : group.kind === 'personal_workout'
                                  ? 'Personalizado'
                                  : 'Padrão'}
                            </Badge>
                            <Badge variant="outline" className="text-[11px]">
                              {group.exercises.length} exercício{group.exercises.length === 1 ? '' : 's'}
                            </Badge>
                          </div>
                          {group.muscleTarget && (
                            <CardDescription className="text-xs mt-1">
                              🎯 {group.muscleTarget}
                            </CardDescription>
                          )}
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedGroupToStart(group.id)
                            setRegistrationOpen(true)
                          }}
                        >
                          <Play className="w-3.5 h-3.5 mr-1" />
                          Iniciar
                        </Button>

                        {group.editable ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="Editar grupo"
                            onClick={() => startEditingGroup(group)}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            title="Criar cópia pessoal editável"
                            onClick={() => handleCloneAssignedGroup(group)}
                          >
                            <Copy className="w-3.5 h-3.5 mr-1" />
                            Personalizar cópia
                          </Button>
                        )}

                        {group.kind === 'personal_group' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            title="Excluir grupo"
                            onClick={() => handleDeletePersonalGroup(group.id, group.name)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        )}

                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title={isExpanded ? 'Recolher exercícios' : 'Ver exercícios'}
                          onClick={() => setExpandedGroupId(isExpanded ? null : group.id)}
                        >
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardHeader>

                {isExpanded && (
                  <CardContent className="space-y-4 border-t border-border/50 pt-4">
                    {group.description && (
                      <p className="text-sm text-muted-foreground bg-secondary/40 rounded-lg p-3">
                        {group.description}
                      </p>
                    )}

                    {/* Exercícios do grupo */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          Exercícios do grupo ({group.exercises.length})
                        </p>
                        {group.editable && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setAddExerciseTarget({
                                id: group.id,
                                name: group.name,
                                kind: group.kind as TargetKind,
                              })
                              setAddTab('equipment')
                              setAddSearch('')
                            }}
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" />
                            Adicionar exercício
                          </Button>
                        )}
                      </div>

                      {group.exercises.length === 0 ? (
                        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                          Nenhum exercício neste grupo ainda.
                          {group.editable && ' Clique em "Adicionar exercício" para montar seu treino.'}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {group.exercises.map((ex, index) => {
                            const exKey = getExerciseKey(ex, group.id, index)
                            return (
                              <div
                                key={`${exKey}-${index}`}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg border border-border/60 bg-secondary/20"
                              >
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <div className="w-6 h-6 rounded-md bg-primary/15 text-primary text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                                    {index + 1}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="font-medium text-sm">{ex.name}</p>
                                      <Badge variant="outline" className="text-xs">
                                        {ex.sets}x{ex.reps}
                                      </Badge>
                                    </div>
                                    <p className="text-xs text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2">
                                      <span>{ex.equipmentName || (ex as any).equipment || 'Equipamento livre'}</span>
                                      {ex.restSeconds ? (
                                        <span className="inline-flex items-center gap-1">
                                          • <Clock className="w-3 h-3" /> {ex.restSeconds}s
                                        </span>
                                      ) : null}
                                    </p>
                                    {ex.description && (
                                      <p className="text-xs text-muted-foreground/80 mt-1">
                                        {ex.description}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                                  <a
                                    href={getYouTubeSearchUrl(ex.videoSearchQuery || ex.name)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-1.5 text-primary hover:text-primary/80"
                                    title="Ver vídeo no YouTube"
                                  >
                                    <ExternalLink className="w-4 h-4" />
                                  </a>

                                  {group.editable && (
                                    <>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        disabled={index === 0}
                                        title="Mover para cima"
                                        onClick={() => handleMoveExercise(group, index, -1)}
                                      >
                                        <ArrowUp className="w-3.5 h-3.5" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        disabled={index === group.exercises.length - 1}
                                        title="Mover para baixo"
                                        onClick={() => handleMoveExercise(group, index, 1)}
                                      >
                                        <ArrowDown className="w-3.5 h-3.5" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        title="Editar exercício"
                                        onClick={() =>
                                          setExerciseEditorState({
                                            open: true,
                                            targetId: group.id,
                                            targetKind: group.kind as TargetKind,
                                            exercise: { ...ex, id: exKey },
                                            exerciseIndex: index,
                                          })
                                        }
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                        title="Excluir exercício"
                                        onClick={() => handleDeleteExercise(group, index, ex.name)}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {!group.editable && (
                      <p className="text-xs text-muted-foreground">
                        Este é um grupo padrão atribuído. Para alterar ou excluir exercícios, clique em{' '}
                        <strong>Personalizar cópia</strong> acima.
                      </p>
                    )}
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {/* Modal para adicionar exercício de Aparelhos / Biblioteca / Manual */}
      <Dialog
        open={!!addExerciseTarget}
        onOpenChange={(open) => {
          if (!open) setAddExerciseTarget(null)
        }}
      >
        <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>Adicionar exercício — {addExerciseTarget?.name}</DialogTitle>
            <DialogDescription>
              Escolha exercícios dos seus aparelhos, da biblioteca ou cadastre manualmente.
            </DialogDescription>
          </DialogHeader>

          {/* Abas de origem */}
          <div className="flex gap-2 border-b border-border pb-3">
            <Button
              type="button"
              size="sm"
              variant={addTab === 'equipment' ? 'default' : 'outline'}
              onClick={() => setAddTab('equipment')}
            >
              <Monitor className="w-3.5 h-3.5 mr-1.5" />
              Aparelhos ({equipmentExercises.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={addTab === 'library' ? 'default' : 'outline'}
              onClick={() => setAddTab('library')}
            >
              <BookOpen className="w-3.5 h-3.5 mr-1.5" />
              Biblioteca ({libraryExercises.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={addTab === 'manual' ? 'default' : 'outline'}
              onClick={() => {
                if (!addExerciseTarget) return
                const target = addExerciseTarget
                setAddExerciseTarget(null)
                setExerciseEditorState({
                  open: true,
                  targetId: target.id,
                  targetKind: target.kind,
                  exercise: null,
                  exerciseIndex: null,
                })
              }}
            >
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Criar manual
            </Button>
          </div>

          {addTab !== 'manual' && (
            <>
              <div className="relative">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={addSearch}
                  onChange={(e) => setAddSearch(e.target.value)}
                  placeholder="Buscar por exercício, aparelho ou músculo..."
                  className="pl-9"
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {addTab === 'equipment' && (
                  filteredEquipmentExercises.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground space-y-2">
                      <p>Nenhum exercício de aparelho encontrado.</p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAddExerciseTarget(null)
                          navigate('/equipment')
                        }}
                      >
                        <Monitor className="w-3.5 h-3.5 mr-1.5" />
                        Cadastrar aparelho por foto com IA
                      </Button>
                    </div>
                  ) : (
                    filteredEquipmentExercises.map((ex) => {
                      const eq = equipById[ex.equipmentId]
                      const key = `eq-${ex.id}`
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:border-primary/40"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{ex.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {eq?.name || ex.equipmentName} • {ex.sets}x{ex.reps} • {ex.restSeconds}s
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={addingId === key}
                            onClick={() =>
                              handleQuickAddExercise(key, {
                                name: ex.name,
                                equipmentId: ex.equipmentId || '',
                                equipmentName: eq?.name || ex.equipmentName || 'Aparelho',
                                description: ex.description || '',
                                sets: String(ex.sets || '3'),
                                reps: String(ex.reps || '10-12'),
                                restSeconds: Number(ex.restSeconds ?? 60) || 60,
                                videoSearchQuery: ex.videoSearchQuery || ex.name,
                                ...(eq?.imageUrl ? { imageUrl: eq.imageUrl } : {}),
                              })
                            }
                          >
                            {addingId === key ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5 mr-1" />
                                Adicionar
                              </>
                            )}
                          </Button>
                        </div>
                      )
                    })
                  )
                )}

                {addTab === 'library' && (
                  filteredLibraryExercises.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground space-y-2">
                      <p>Nenhum exercício encontrado na biblioteca.</p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAddExerciseTarget(null)
                          navigate('/library')
                        }}
                      >
                        <BookOpen className="w-3.5 h-3.5 mr-1.5" />
                        Ir para a Biblioteca
                      </Button>
                    </div>
                  ) : (
                    filteredLibraryExercises.map((ex) => {
                      const key = `lib-${ex.id}`
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:border-primary/40"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{ex.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {ex.equipment} • {ex.sets}x{ex.reps}
                              {ex.muscleGroups?.length ? ` • ${ex.muscleGroups.join(', ')}` : ''}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={addingId === key}
                            onClick={() =>
                              handleQuickAddExercise(key, {
                                name: ex.name,
                                equipmentId: '',
                                equipmentName: ex.equipment || 'Equipamento livre',
                                description: ex.description || '',
                                sets: String(ex.sets || '3'),
                                reps: String(ex.reps || '10-12'),
                                restSeconds: Number(ex.restSeconds ?? 60) || 60,
                                videoSearchQuery: ex.videoSearchQuery || ex.name,
                              })
                            }
                          >
                            {addingId === key ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5 mr-1" />
                                Adicionar
                              </>
                            )}
                          </Button>
                        </div>
                      )
                    })
                  )
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de edição / criação manual de exercício */}
      <ExerciseEditorDialog
        open={exerciseEditorState.open}
        onOpenChange={(open) => setExerciseEditorState((prev) => ({ ...prev, open }))}
        exercise={exerciseEditorState.exercise}
        onSave={handleSaveExercise}
      />

      {/* Modal de iniciar treino */}
      <WorkoutRegistrationDialog
        groups={dialogGroups}
        personalWorkout={personalWorkout}
        defaultGroupId={selectedGroupToStart}
        open={registrationOpen}
        onOpenChange={setRegistrationOpen}
        onRegistered={loadWorkouts}
      />
    </div>
  )
}
