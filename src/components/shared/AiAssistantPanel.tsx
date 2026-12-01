import { useState, useEffect, useRef, useCallback } from 'react'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import {
  AiActionEvent,
  createEdGymChatSession,
  EdGymChatSession,
  EdGymContext,
  sendMessage,
  updateChatSessionContext,
  WorkoutContextSummary,
} from '@/lib/gemini'
import { fetchUserSessions, formatWeightValue, getExerciseKey } from '@/lib/sessions'
import { canAccessScopedItem } from '@/lib/scope'
import { useWorkoutAiStore } from '@/stores/workoutAiStore'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  X,
  Send,
  Bot,
  User,
  Loader2,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  ArrowLeft,
  Undo2,
  Dumbbell,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from 'sonner'
import type { Exercise, PersonalWorkout, WorkoutGroup } from '@/types'

interface Message {
  role: 'user' | 'assistant'
  content: string
  timestamp: Date
  actions?: AiActionEvent[]
}

const ADMIN_QUICK_PROMPTS = [
  { emoji: '💪', label: 'Programa para iniciantes', prompt: 'Sugira um programa completo de treino para iniciantes com os aparelhos que temos disponíveis. Inclua grupos A e B com frequência 3x por semana.' },
  { emoji: '🏋️', label: 'Grupos A/B/C hipertrofia', prompt: 'Crie grupos de treino A, B e C focados em hipertrofia muscular, usando os aparelhos disponíveis na academia. Explique a divisão muscular de cada grupo.' },
  { emoji: '📅', label: 'Frequência ideal', prompt: 'Qual a frequência de treino ideal para cada objetivo: emagrecimento, hipertrofia e condicionamento? Como devo distribuir os grupos de treino na semana?' },
  { emoji: '🔄', label: 'Exercícios alternativos', prompt: 'Com base nos aparelhos que temos, quais exercícios posso usar como alternativa para treinar peito, costas, pernas e ombros?' },
  { emoji: '⚡', label: 'Treino rápido 45min', prompt: 'Monte um treino completo que possa ser feito em 45 minutos usando os aparelhos disponíveis. Ideal para alunos com pouco tempo.' },
]

const USER_QUICK_PROMPTS = [
  { emoji: '🔄', label: 'Aparelho ocupado', prompt: 'Um aparelho do meu treino está ocupado agora. Quais substituições temporárias você sugere usando os outros aparelhos disponíveis?' },
  { emoji: '✨', label: 'Ajustar meu treino', prompt: 'Analise meus treinos atuais e sugira ajustes de exercícios, séries ou repetições. Se eu aprovar, você pode atualizar direto no meu treino.' },
  { emoji: '📈', label: 'Progressão de carga', prompt: 'Com base nos meus treinos e cargas recentes, como posso evoluir os pesos com segurança?' },
  { emoji: '⚡', label: 'Treino rápido 40min', prompt: 'Como posso adaptar meu treino de hoje para terminar em 40 minutos mantendo boa intensidade?' },
  { emoji: '💪', label: 'Criar novo treino', prompt: 'Quero montar um novo grupo de treino personalizado com os aparelhos disponíveis na academia. Pode me ajudar?' },
]

interface AiAssistantPanelProps {
  isOpen: boolean
  onClose: () => void
}

export function AiAssistantPanel({ isOpen, onClose }: AiAssistantPanelProps) {
  const { appUser, isAdmin } = useAuth()
  const {
    activeWorkout,
    tempSubstitutions,
    applyTempSubstitution,
    removeTempSubstitution,
    bumpWorkoutsVersion,
    pendingPrompt,
    consumePendingPrompt,
    requestResumeWorkout,
  } = useWorkoutAiStore()

  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState('Robô Ed está pensando...')
  const [isLoadingContext, setIsLoadingContext] = useState(true)
  const [session, setSession] = useState<EdGymChatSession | null>(null)
  const [edGymContext, setEdGymContext] = useState<EdGymContext | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sessionRef = useRef<EdGymChatSession | null>(null)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  const buildLiveContext = useCallback(async (): Promise<EdGymContext> => {
    const [equipSnap, groupsSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, 'equipment')),
      getDocs(collection(db, 'workoutGroups')),
      getDocs(collection(db, 'users')),
    ])

    const equipmentList = equipSnap.docs
      .filter((d) => canAccessScopedItem({ ownerId: d.data().ownerId }, appUser, isAdmin))
      .map((d) => {
        const data = d.data()
        const name = data.name as string
        const muscles = Array.isArray(data.musclesWorked) && data.musclesWorked.length > 0
          ? ` (${data.musclesWorked.join(', ')})`
          : ''
        return name ? `${name}${muscles}` : ''
      })
      .filter(Boolean)

    const allGroups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkoutGroup))
    const globalGroupNames = allGroups.filter((g) => !g.ownerId).map((g) => g.name).filter(Boolean)

    const userWorkouts: WorkoutContextSummary[] = []
    let recentWeightsSummary: string[] = []

    if (!isAdmin && appUser) {
      // 1. Treino personalizado principal (admin)
      const pwSnap = await getDoc(doc(db, 'personalWorkouts', appUser.uid))
      if (pwSnap.exists()) {
        const pw = { id: pwSnap.id, ...pwSnap.data() } as PersonalWorkout
        userWorkouts.push({
          id: pw.id,
          name: pw.name,
          muscleTarget: 'Treino personalizado',
          source: 'personal_workout',
          exercises: (pw.exercises ?? []).map((ex: Exercise, idx: number) => ({
            id: getExerciseKey(ex, pw.id, idx),
            name: ex.name,
            sets: String(ex.sets),
            reps: String(ex.reps),
            equipmentName: ex.equipmentName,
            restSeconds: ex.restSeconds,
          })),
        })
      }

      // 2. Grupos pessoais do aluno (ownerId === uid)
      const personalGroups = allGroups.filter((g) => g.ownerId === appUser.uid)
      for (const g of personalGroups) {
        userWorkouts.push({
          id: g.id,
          name: g.name,
          muscleTarget: g.muscleTarget || (g as any).focus || '',
          source: 'personal_group',
          exercises: (g.exercises ?? []).map((ex: Exercise, idx: number) => ({
            id: getExerciseKey(ex, g.id, idx),
            name: ex.name,
            sets: String(ex.sets),
            reps: String(ex.reps),
            equipmentName: ex.equipmentName || (ex as any).equipment,
            restSeconds: ex.restSeconds,
          })),
        })
      }

      // 3. Grupos padrão atribuídos ao aluno
      const assignedIds = new Set((appUser.assignedGroupIds ?? []).filter(Boolean))
      for (const g of allGroups) {
        if (!g.ownerId && assignedIds.has(g.id)) {
          userWorkouts.push({
            id: g.id,
            name: g.name,
            muscleTarget: g.muscleTarget || (g as any).focus || '',
            source: 'assigned_group',
            exercises: (g.exercises ?? []).map((ex: Exercise, idx: number) => ({
              id: getExerciseKey(ex, g.id, idx),
              name: ex.name,
              sets: String(ex.sets),
              reps: String(ex.reps),
              equipmentName: ex.equipmentName || (ex as any).equipment,
              restSeconds: ex.restSeconds,
            })),
          })
        }
      }

      // 4. Resumo de cargas recentes
      try {
        const recentSessions = await fetchUserSessions(appUser.uid, 10)
        const latestByExercise = new Map<string, number>()
        for (const s of recentSessions) {
          if (s.completedExercises) {
            for (const ex of s.completedExercises) {
              if (ex.weightKg != null && !latestByExercise.has(ex.name)) {
                latestByExercise.set(ex.name, ex.weightKg)
              }
            }
          } else if (s.exerciseWeightsByName) {
            for (const [name, weight] of Object.entries(s.exerciseWeightsByName)) {
              if (!latestByExercise.has(name)) {
                latestByExercise.set(name, weight)
              }
            }
          }
        }
        recentWeightsSummary = Array.from(latestByExercise.entries())
          .slice(0, 15)
          .map(([name, w]) => `${name}: ${formatWeightValue(w)} kg`)
      } catch {
        recentWeightsSummary = []
      }
    }

    const liveStore = useWorkoutAiStore.getState()
    const liveActive = liveStore.activeWorkout
    const liveSubs = liveStore.tempSubstitutions

    const activeWorkoutCtx = liveActive
      ? {
          groupId: liveActive.groupId,
          groupName: liveActive.groupName,
          muscleTarget: liveActive.muscleTarget,
          exercises: liveActive.exercises.map((ex) => ({
            id: ex.resolvedId,
            name: ex.name,
            sets: String(ex.sets),
            reps: String(ex.reps),
            completed: liveActive.completedIds.includes(ex.resolvedId),
            substitutedBy: liveSubs[ex.resolvedId]?.substituteName,
          })),
        }
      : null

    return {
      equipmentList,
      workoutGroups: globalGroupNames,
      userWorkoutGroups: userWorkouts
        .filter((w) => w.source === 'personal_group')
        .map((w) => ({ id: w.id, name: w.name })),
      userWorkouts,
      recentWeightsSummary,
      activeWorkout: activeWorkoutCtx,
      totalUsers: usersSnap.size,
      userName: appUser?.name,
      userGoal: appUser?.goal,
      userLevel: appUser?.experienceLevel,
      isAdmin,
      userId: appUser?.uid,
    }
  }, [appUser, isAdmin])

  const initSession = useCallback(async (forceReset = false) => {
    setIsLoadingContext(true)
    try {
      const ctx = await buildLiveContext()
      setEdGymContext(ctx)

      const newSession = createEdGymChatSession(ctx)
      setSession(newSession)
      sessionRef.current = newSession

      if (!forceReset && appUser?.uid) {
        const cacheKey = `edgym_chat_${appUser.uid}`
        const cached = localStorage.getItem(cacheKey)
        if (cached) {
          try {
            const parsed = JSON.parse(cached)
            if (parsed.messages && parsed.messages.length > 0) {
              const validMessages = parsed.messages
                .filter((m: any) => (typeof m.content === 'string' && m.content.trim().length > 0) || (Array.isArray(m.actions) && m.actions.length > 0))
                .map((m: any) => ({ ...m, timestamp: new Date(m.timestamp) }))
              if (validMessages.length > 0) {
                setMessages(validMessages)
                if (newSession && parsed.geminiContents) {
                  newSession.contents = parsed.geminiContents
                }
                return
              }
            }
          } catch (e) {
            console.error('[AI] Erro ao ler cache local:', e)
          }
        }
      }

      const workoutCount = ctx.userWorkouts?.length ?? 0
      const welcomeMsg = isAdmin
        ? `Olá! Sou o Robô Ed, o assistente de personal training. 💪\n\nTenho acesso ao contexto atual da academia:\n- **${ctx.equipmentList.length}** aparelhos cadastrados\n- **${ctx.workoutGroups.length}** grupos de treino\n- **${ctx.totalUsers}** alunos\n\nComo posso ajudar você a planejar os treinos da academia hoje?`
        : `Fala ${appUser?.name?.split(' ')[0] || 'campeão'}! Aqui é o Robô Ed, seu personal trainer IA. 💪\n\nJá carreguei seus **${workoutCount} treinos** e os **${ctx.equipmentList.length} aparelhos** da academia.\n\nPosso:\n- **Sugerir e aplicar ajustes** direto nos seus treinos\n- **Trocar um exercício temporariamente** se o aparelho estiver ocupado agora\n- **Montar novos treinos** e ajudar na progressão de cargas\n\nComo posso te ajudar hoje?`

      setMessages([{
        role: 'assistant',
        content: welcomeMsg,
        timestamp: new Date(),
      }])
    } catch (err) {
      console.error('[AI] Erro ao carregar contexto:', err)
    } finally {
      setIsLoadingContext(false)
    }
  }, [appUser, buildLiveContext, isAdmin])

  // Inicializa na primeira abertura ou atualiza o contexto em tempo real quando reabrir
  useEffect(() => {
    if (!isOpen) return
    if (!sessionRef.current) {
      initSession(false)
    } else {
      // Re-sincroniza contexto (ex: treino ativo mudou ou usuário editou algo)
      buildLiveContext()
        .then((freshCtx) => {
          setEdGymContext(freshCtx)
          if (sessionRef.current) {
            updateChatSessionContext(sessionRef.current, freshCtx)
          }
        })
        .catch(() => {})
    }
  }, [isOpen, initSession, buildLiveContext, activeWorkout, tempSubstitutions])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isLoading, loadingStatus])

  useEffect(() => {
    if (isOpen) inputRef.current?.focus()
  }, [isOpen])

  useEffect(() => {
    if (!appUser?.uid || !session || messages.length === 0) return
    const cacheKey = `edgym_chat_${appUser.uid}`
    try {
      localStorage.setItem(
        cacheKey,
        JSON.stringify({
          messages,
          geminiContents: session.contents,
        }),
      )
    } catch { }
  }, [messages, session, appUser?.uid])

  const handleSend = useCallback(async (text?: string) => {
    const activeSession = sessionRef.current
    const messageText = (text ?? input).trim()
    if (!messageText || isLoading || !activeSession) return

    if (!text) setInput('')
    const userMsg: Message = { role: 'user', content: messageText, timestamp: new Date() }
    setMessages((prev) => [...prev, userMsg])
    setLoadingStatus('Buscando seus treinos e aparelhos...')
    setIsLoading(true)

    try {
      // Garante contexto atualizado antes de enviar
      const freshCtx = await buildLiveContext()
      setEdGymContext(freshCtx)
      updateChatSessionContext(activeSession, freshCtx)

      const { text: responseText, actions } = await sendMessage(
        activeSession,
        messageText,
        (status) => setLoadingStatus(status),
      )

      // Processa efeitos colaterais das ações executadas pela IA
      let mutatedWorkouts = false
      for (const action of actions) {
        if (action.type === 'temp_substitution' && action.substitution) {
          applyTempSubstitution(action.substitution)
          toast.success(`Substituição temporária aplicada: ${action.substitution.substituteName}`)
        } else if (
          action.type === 'created_group' ||
          action.type === 'updated_workout' ||
          action.type === 'cloned_group'
        ) {
          mutatedWorkouts = true
          toast.success(`${action.title}: ${action.detail}`)
        }
      }

      if (mutatedWorkouts) {
        setLoadingStatus('Sincronizando seus treinos...')
        bumpWorkoutsVersion()
        // Recarrega contexto com os treinos já atualizados
        const updatedCtx = await buildLiveContext()
        setEdGymContext(updatedCtx)
        updateChatSessionContext(activeSession, updatedCtx)
      }

      const safeContent =
        responseText.trim() ||
        'Desculpe, não consegui gerar uma resposta completa agora. Pode tentar enviar novamente?'

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: safeContent,
          timestamp: new Date(),
          ...(actions.length > 0 ? { actions } : {}),
        },
      ])
    } catch (err: any) {
      const message = String(err?.message ?? '').toLowerCase()
      const isQuotaError = message.includes('429') || message.includes('quota') || message.includes('rate limit')
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: isQuotaError
            ? '❌ O limite de uso da API Gemini foi atingido. Aguarde alguns instantes e tente novamente.'
            : '❌ Não foi possível processar sua pergunta agora. A IA pode estar temporariamente indisponível; tente novamente em alguns instantes.',
          timestamp: new Date(),
        },
      ])
    } finally {
      setIsLoading(false)
    }
  }, [input, isLoading, buildLiveContext, applyTempSubstitution, bumpWorkoutsVersion])

  // Dispara automaticamente um prompt pendente (ex.: clique em "Aparelho ocupado?" no treino)
  useEffect(() => {
    if (!isOpen || isLoadingContext || isLoading || !session || !pendingPrompt) return
    const prompt = consumePendingPrompt()
    if (prompt) {
      handleSend(prompt)
    }
  }, [isOpen, isLoadingContext, isLoading, session, pendingPrompt, consumePendingPrompt, handleSend])

  function handleReset() {
    if (appUser?.uid) {
      localStorage.removeItem(`edgym_chat_${appUser.uid}`)
    }
    setMessages([])
    setSession(null)
    sessionRef.current = null
    initSession(true)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const quickPrompts = isAdmin ? ADMIN_QUICK_PROMPTS : USER_QUICK_PROMPTS
  const activeSubsCount = Object.keys(tempSubstitutions).length

  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/30 backdrop-blur-sm z-[55]"
          onClick={onClose}
        />
      )}

      {/* Panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full sm:w-[440px] bg-card border-l border-border z-[60] flex flex-col shadow-2xl transition-transform duration-300 ease-in-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border bg-gradient-to-r from-primary/10 to-purple-500/10">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-primary to-purple-500 flex items-center justify-center shadow-lg shadow-primary/20">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="font-semibold text-sm">Robô Ed (IA)</p>
              <div className="flex items-center gap-1.5">
                {isLoading || isLoadingContext ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin text-primary" />
                    <p className="text-xs text-primary font-medium truncate max-w-[210px]">
                      {isLoadingContext ? 'Carregando contexto...' : loadingStatus}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="w-1.5 h-1.5 bg-green-400 rounded-lg animate-pulse" />
                    <p className="text-xs text-muted-foreground">Personal Trainer Inteligente</p>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" onClick={handleReset} title="Nova conversa">
              <RefreshCw className="w-4 h-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} title="Fechar">
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Context badges */}
        {edGymContext && (
          <div className="flex gap-2 px-4 py-2 border-b border-border/50 bg-secondary/20 flex-wrap">
            <Badge variant="secondary" className="text-xs">
              🏋️ {edGymContext.equipmentList.length} aparelhos
            </Badge>
            {isAdmin ? (
              <>
                <Badge variant="secondary" className="text-xs">
                  📋 {edGymContext.workoutGroups.length} grupos
                </Badge>
                <Badge variant="secondary" className="text-xs">
                  👥 {edGymContext.totalUsers} alunos
                </Badge>
              </>
            ) : (
              <>
                <Badge variant="secondary" className="text-xs">
                  📋 {edGymContext.userWorkouts?.length ?? 0} seus treinos
                </Badge>
                {activeSubsCount > 0 && (
                  <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-500">
                    🔄 {activeSubsCount} troca{activeSubsCount > 1 ? 's' : ''} hoje
                  </Badge>
                )}
              </>
            )}
          </div>
        )}

        {/* Active workout return bar */}
        {!isAdmin && activeWorkout && (
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-primary/20 bg-primary/10">
            <div className="flex items-center gap-2 min-w-0">
              <Dumbbell className="w-4 h-4 text-primary shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{activeWorkout.groupName}</p>
                <p className="text-[11px] text-muted-foreground">
                  {activeWorkout.completedIds.length}/{activeWorkout.exercises.length} concluídos
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="default"
              className="h-7 px-2.5 text-xs shrink-0"
              onClick={requestResumeWorkout}
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1" />
              Voltar ao treino
            </Button>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {isLoadingContext ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
              <p className="text-sm">Carregando seus treinos e aparelhos...</p>
            </div>
          ) : (
            <>
              {messages.map((msg, i) => (
                <div
                  key={i}
                  className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  {/* Avatar */}
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      msg.role === 'assistant'
                        ? 'bg-gradient-to-br from-primary to-purple-500'
                        : 'bg-secondary'
                    }`}
                  >
                    {msg.role === 'assistant' ? (
                      <Bot className="w-4 h-4 text-white" />
                    ) : (
                      <User className="w-4 h-4" />
                    )}
                  </div>

                  {/* Bubble + Action cards */}
                  <div className="max-w-[85%] space-y-2">
                    <div
                      className={`rounded-lg px-4 py-3 text-sm ${
                        msg.role === 'assistant'
                          ? 'bg-secondary/60 rounded-tl-sm'
                          : 'bg-primary text-primary-foreground rounded-tr-sm'
                      }`}
                    >
                      {msg.role === 'assistant' ? (
                        <div className="prose prose-sm dark:prose-invert max-w-none [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
                          <ReactMarkdown>{msg.content}</ReactMarkdown>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      )}
                    </div>

                    {msg.actions && msg.actions.length > 0 && (
                      <div className="space-y-1.5">
                        {msg.actions.map((action, idx) => {
                          const isTemp = action.type === 'temp_substitution' && action.substitution
                          const stillActive =
                            isTemp &&
                            action.substitution &&
                            Boolean(tempSubstitutions[action.substitution.originalExerciseId])

                          return (
                            <div
                              key={idx}
                              className={`rounded-lg border p-2.5 text-xs ${
                                isTemp
                                  ? 'border-amber-500/40 bg-amber-500/10'
                                  : 'border-emerald-500/40 bg-emerald-500/10'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                {isTemp ? (
                                  <RefreshCw className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                                )}
                                <div className="flex-1 min-w-0">
                                  <p className={`font-semibold ${isTemp ? 'text-amber-500' : 'text-emerald-500'}`}>
                                    {action.title}
                                  </p>
                                  <p className="text-muted-foreground mt-0.5">{action.detail}</p>
                                  {isTemp && action.substitution && (
                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                      {activeWorkout && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          className="h-6 px-2 text-[11px]"
                                          onClick={requestResumeWorkout}
                                        >
                                          <ArrowLeft className="w-3 h-3 mr-1" />
                                          Ir para o treino
                                        </Button>
                                      )}
                                      {stillActive ? (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                                          onClick={() => removeTempSubstitution(action.substitution!.originalExerciseId)}
                                        >
                                          <Undo2 className="w-3 h-3 mr-1" />
                                          Desfazer
                                        </Button>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-6 px-2 text-[11px]"
                                          onClick={() => applyTempSubstitution(action.substitution!)}
                                        >
                                          Reaplicar hoje
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {/* Loading / typing indicator */}
              {isLoading && (
                <div className="flex gap-3 items-start animate-in fade-in duration-200">
                  <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-purple-500 flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4 text-white animate-pulse" />
                  </div>
                  <div className="bg-secondary/70 border border-border/60 rounded-lg rounded-tl-sm px-4 py-3 max-w-[85%]">
                    <div className="flex items-center gap-2.5">
                      <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                      <span className="text-xs font-medium text-foreground/80">
                        {loadingStatus}
                      </span>
                      <div className="flex gap-1 items-center ml-0.5">
                        <span className="w-1.5 h-1.5 bg-primary rounded-full animate-bounce [animation-delay:0ms]" />
                        <span className="w-1.5 h-1.5 bg-primary rounded-full animate-bounce [animation-delay:150ms]" />
                        <span className="w-1.5 h-1.5 bg-primary rounded-full animate-bounce [animation-delay:300ms]" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Quick prompts */}
        {messages.length <= 1 && !isLoadingContext && (
          <div className="px-4 pb-3">
            <p className="text-xs text-muted-foreground mb-2 flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              Sugestões rápidas
            </p>
            <div className="flex flex-wrap gap-2">
              {quickPrompts.map((qp) => (
                <button
                  key={qp.label}
                  onClick={() => handleSend(qp.prompt)}
                  disabled={isLoading || isLoadingContext}
                  className="text-xs px-3 py-1.5 rounded-lg border border-border/60 bg-secondary/40 hover:bg-secondary hover:border-primary/40 transition-all disabled:opacity-50"
                >
                  {qp.emoji} {qp.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Input */}
        <div className="p-4 border-t border-border">
          <div className="flex gap-2 items-end bg-secondary/40 rounded-lg border border-border/60 focus-within:border-primary/50 focus-within:bg-secondary/60 transition-all px-4 py-3">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isAdmin
                  ? 'Pergunte sobre exercícios, grupos, frequência...'
                  : 'Ex: O supino está ocupado, troque hoje / Ajuste meu treino A...'
              }
              className="flex-1 bg-transparent text-sm resize-none outline-none max-h-32 min-h-[20px] placeholder:text-muted-foreground"
              rows={1}
              disabled={isLoading || isLoadingContext}
              style={{ height: 'auto' }}
              onInput={(e) => {
                const t = e.target as HTMLTextAreaElement
                t.style.height = 'auto'
                t.style.height = Math.min(t.scrollHeight, 128) + 'px'
              }}
            />
            <Button
              size="icon"
              className="w-8 h-8 rounded-lg shrink-0"
              onClick={() => handleSend()}
              disabled={!input.trim() || isLoading || isLoadingContext}
              aria-label={isLoading ? 'Aguardando resposta da IA' : 'Enviar mensagem'}
            >
              {isLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground text-center mt-2">
            Enter para enviar · Shift+Enter para nova linha
          </p>
        </div>
      </div>
    </>
  )
}
