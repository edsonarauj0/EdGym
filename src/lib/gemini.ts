import {
  GoogleGenerativeAI,
  FunctionDeclaration,
  ObjectSchema,
  SchemaType,
  Content,
  GenerativeModel,
} from '@google/generative-ai'
import { addDoc, collection, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { normalizeExerciseName } from '@/lib/sessions'
import type { Exercise, TemporarySubstitution } from '@/types'

const API_KEY = import.meta.env.VITE_GEMINI_API_KEY

let genAI: GoogleGenerativeAI | null = null

function getGenAI() {
  if (!genAI && API_KEY) {
    genAI = new GoogleGenerativeAI(API_KEY)
  }
  return genAI
}

// ─── Modelo primário e fallback quando a cota estoura ───────────────────────
// Ajuste os IDs abaixo caso o AI Studio mostre nomes diferentes para sua conta.
const MODEL_PRIMARY = 'gemini-3.6-flash'
const MODEL_FALLBACK = 'gemini-3.5-flash-lite'

const GROUP_COLORS = ['#22c55e', '#3b82f6', '#a855f7', '#f59e0b', '#06b6d4', '#ec4899']

function isTransientGeminiError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : err
  const msg = String(message ?? '').toLowerCase()
  return (
    msg.includes('429') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('high demand') ||
    msg.includes('temporarily unavailable')
  )
}

const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

async function retryTransientGeminiRequest<T>(request: () => Promise<T>): Promise<T> {
  const retryDelays = [750, 1_500]

  for (let attempt = 0; ; attempt++) {
    try {
      return await request()
    } catch (err) {
      if (!isTransientGeminiError(err) || attempt === retryDelays.length) throw err

      await wait(retryDelays[attempt])
    }
  }
}

// ─── Análise de imagem de aparelho ──────────────────────────────────────────

export async function analyzeEquipmentImage(base64Image: string, mimeType = 'image/jpeg'): Promise<{
  equipmentName: string
  musclesWorked: string[]
  tips: string[]
  exercises: {
    name: string
    sets: number
    reps: string
    description: string
    restSeconds: number
    videoSearchQuery: string
  }[]
}> {
  const ai = getGenAI()
  if (!ai) throw new Error('Gemini API key não configurada')

  const parts = [
    {
      inlineData: {
        data: base64Image,
        mimeType,
      },
    },
    `Analise esta imagem de aparelho de academia e retorne APENAS um JSON válido (sem markdown, sem \`\`\`), com exatamente esta estrutura:
{
  "equipmentName": "nome do aparelho em português",
  "musclesWorked": ["músculo1", "músculo2"],
  "tips": ["dica de uso 1", "dica de segurança 2", "dica de postura 3"],
  "exercises": [
    {
      "name": "Nome do exercício",
      "sets": 3,
      "reps": "10-12",
      "description": "Como executar corretamente em uma frase",
      "restSeconds": 60,
      "videoSearchQuery": "nome exercício aparelho tutorial"
    }
  ]
}

Inclua de 3 a 5 exercícios. Responda somente com o JSON, sem nenhum texto antes ou depois.`,
  ]

  let result
  try {
    result = await retryTransientGeminiRequest(() =>
      ai.getGenerativeModel({ model: MODEL_PRIMARY }).generateContent(parts)
    )
  } catch (err) {
    if (!isTransientGeminiError(err)) throw err
    console.warn(`[Gemini] ${MODEL_PRIMARY} indisponível, tentando ${MODEL_FALLBACK}...`)
    result = await retryTransientGeminiRequest(() =>
      ai.getGenerativeModel({ model: MODEL_FALLBACK }).generateContent(parts)
    )
  }

  const text = result.response.text().trim()
  const json = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
  return JSON.parse(json)
}

export async function generatePersonalWorkout(
  studentName: string,
  goal: string,
): Promise<{ name: string; exercises: Array<Pick<Exercise, 'name' | 'equipmentName' | 'description' | 'sets' | 'reps' | 'restSeconds' | 'videoSearchQuery'>> }> {
  const ai = getGenAI()
  if (!ai) throw new Error('Gemini API key não configurada')

  const prompt = `Crie um treino personalizado de musculação para ${studentName}. Objetivo e contexto: ${goal || 'condicionamento físico geral'}.
Retorne APENAS JSON válido, sem markdown, neste formato:
{"name":"nome do treino","exercises":[{"name":"exercício","equipmentName":"aparelho ou equipamento","description":"orientação breve","sets":"3","reps":"10-12","restSeconds":60,"videoSearchQuery":"termo de busca"}]}
Inclua de 4 a 8 exercícios seguros e práticos em português brasileiro.`

  let result
  try {
    result = await retryTransientGeminiRequest(() => ai.getGenerativeModel({ model: MODEL_PRIMARY }).generateContent(prompt))
  } catch (err) {
    if (!isTransientGeminiError(err)) throw err
    result = await retryTransientGeminiRequest(() => ai.getGenerativeModel({ model: MODEL_FALLBACK }).generateContent(prompt))
  }

  const json = result.response.text().trim().replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
  return JSON.parse(json)
}

// ─── Geração de exercícios para a Biblioteca Global ─────────────────────────

export interface GeneratedLibraryExercise {
  name: string
  description: string
  muscleGroups: string[]
  equipment: string
  sets: string
  reps: string
  restSeconds: number
  difficulty: 'Iniciante' | 'Intermediário' | 'Avançado'
  category: 'Força' | 'Funcional' | 'Cardio' | 'Mobilidade' | 'Isométrico'
  videoSearchQuery: string
}

export async function generateLibraryExercises(
  prompt: string,
): Promise<GeneratedLibraryExercise[]> {
  const ai = getGenAI()
  if (!ai) throw new Error('Gemini API key não configurada')

  const fullPrompt = `Você é um personal trainer especialista. O usuário pediu: "${prompt}".
Gere de 3 a 6 exercícios para a Biblioteca de Exercícios da academia EdGym.
Retorne APENAS JSON válido (sem markdown), com exatamente esta estrutura:
[
  {
    "name": "Nome do exercício em português",
    "description": "Instruções claras de execução em 1-2 frases",
    "muscleGroups": ["Músculo1", "Músculo2"],
    "equipment": "Equipamento necessário (ou 'Sem equipamento')",
    "sets": "3",
    "reps": "10-12",
    "restSeconds": 60,
    "difficulty": "Iniciante",
    "category": "Força",
    "videoSearchQuery": "nome exercício tutorial execução"
  }
]
difficulty deve ser exatamente um de: "Iniciante", "Intermediário", "Avançado".
category deve ser exatamente um de: "Força", "Funcional", "Cardio", "Mobilidade", "Isométrico".
Responda somente com o array JSON, sem nenhum texto antes ou depois.`

  let result
  try {
    result = await retryTransientGeminiRequest(() =>
      ai.getGenerativeModel({ model: MODEL_PRIMARY }).generateContent(fullPrompt),
    )
  } catch (err) {
    if (!isTransientGeminiError(err)) throw err
    result = await retryTransientGeminiRequest(() =>
      ai.getGenerativeModel({ model: MODEL_FALLBACK }).generateContent(fullPrompt),
    )
  }

  const text = result.response.text().trim().replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
  return JSON.parse(text) as GeneratedLibraryExercise[]
}

// ─── Contexto e tipos do chat Robô Ed ───────────────────────────────────────

export interface WorkoutContextSummary {
  id: string
  name: string
  muscleTarget?: string
  source: 'personal_group' | 'personal_workout' | 'assigned_group'
  exercises: Array<{
    id: string
    name: string
    sets: string
    reps: string
    equipmentName?: string
    restSeconds?: number
  }>
}

export interface ActiveWorkoutSummary {
  groupId: string
  groupName: string
  muscleTarget?: string
  exercises: Array<{
    id: string
    name: string
    sets: string
    reps: string
    completed: boolean
    substitutedBy?: string
  }>
}

export interface EdGymContext {
  equipmentList: string[]
  workoutGroups: string[]
  userWorkoutGroups?: { id: string; name: string }[]
  userWorkouts?: WorkoutContextSummary[]
  recentWeightsSummary?: string[]
  activeWorkout?: ActiveWorkoutSummary | null
  totalUsers: number
  userName?: string
  userGoal?: string
  userLevel?: string
  isAdmin?: boolean
  userId?: string
}

export interface AiActionEvent {
  type: 'created_group' | 'updated_workout' | 'cloned_group' | 'temp_substitution'
  title: string
  detail: string
  groupId?: string
  substitution?: TemporarySubstitution
}

// ─── Normalização de exercícios salvos pela IA ──────────────────────────────

function normalizeAiExercises(
  rawExercises: any[],
  existingExercises: Exercise[] = [],
): Exercise[] {
  const existingById = new Map<string, Exercise>()
  const existingByName = new Map<string, Exercise>()

  for (const ex of existingExercises) {
    if (ex.id) existingById.set(ex.id, ex)
    if (ex.name) existingByName.set(normalizeExerciseName(ex.name), ex)
  }

  return (rawExercises ?? []).map((item, orderIndex) => {
    const matched =
      (item.id && existingById.get(item.id)) ||
      (item.name && existingByName.get(normalizeExerciseName(String(item.name))))

    return {
      id: matched?.id || item.id || crypto.randomUUID(),
      name: String(item.name || '').trim(),
      equipmentId: matched?.equipmentId || '',
      equipmentName: String(item.equipmentName || item.equipment || matched?.equipmentName || 'Equipamento da academia'),
      description: String(item.description || matched?.description || ''),
      sets: String(item.sets ?? matched?.sets ?? '3'),
      reps: String(item.reps ?? matched?.reps ?? '10-12'),
      restSeconds: Number(item.restSeconds ?? matched?.restSeconds ?? 60) || 60,
      videoSearchQuery: String(item.videoSearchQuery || matched?.videoSearchQuery || `${item.name} execução tutorial`),
      ...(matched?.imageUrl ? { imageUrl: matched.imageUrl } : {}),
      orderIndex,
    }
  })
}

const exerciseItemSchema: ObjectSchema = {
  type: SchemaType.OBJECT,
  properties: {
    id: { type: SchemaType.STRING, description: 'ID existente do exercício se ele já fazia parte do treino (para manter histórico de cargas)' },
    name: { type: SchemaType.STRING, description: 'Nome do exercício em português' },
    sets: { type: SchemaType.STRING, description: 'Número de séries, ex: "3" ou "4"' },
    reps: { type: SchemaType.STRING, description: 'Faixa de repetições, ex: "8-10" ou "12"' },
    equipmentName: { type: SchemaType.STRING, description: 'Aparelho ou equipamento utilizado' },
    description: { type: SchemaType.STRING, description: 'Breve dica técnica de execução' },
    restSeconds: { type: SchemaType.NUMBER, description: 'Descanso em segundos, ex: 60' },
    videoSearchQuery: { type: SchemaType.STRING, description: 'Termo de busca no YouTube para tutorial' },
  },
  required: ['name', 'sets', 'reps', 'videoSearchQuery'],
}

// ─── Function calling: ferramentas que a IA pode executar no sistema ───────

const createWorkoutGroupDeclaration: FunctionDeclaration = {
  name: 'createWorkoutGroup',
  description:
    'Cria um grupo de treino real no sistema da academia, com seus exercícios. Use esta função sempre que o administrador pedir para criar, cadastrar ou montar grupos de treino.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      name: { type: SchemaType.STRING, description: 'Nome do grupo, ex: "Grupo A - Empurrar (Peito, Ombro, Tríceps)"' },
      focus: { type: SchemaType.STRING, description: 'Foco muscular do grupo, ex: "Peito, Ombros e Tríceps"' },
      description: { type: SchemaType.STRING, description: 'Descrição resumida do objetivo do grupo' },
      durationMinutes: { type: SchemaType.NUMBER, description: 'Duração estimada do treino em minutos' },
      frequency: { type: SchemaType.STRING, description: 'Frequência semanal recomendada' },
      exercises: {
        type: SchemaType.ARRAY,
        description: 'Lista de exercícios do grupo',
        items: exerciseItemSchema,
      },
    },
    required: ['name', 'focus', 'exercises'],
  },
}

const createPersonalWorkoutGroupDeclaration: FunctionDeclaration = {
  name: 'createPersonalWorkoutGroup',
  description:
    'Cria um novo grupo de treino pessoal exclusivo para o aluno (salvo em "Meus Treinos"). Use quando o aluno pedir para CRIAR ou MONTAR um novo treino/grupo.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      name: { type: SchemaType.STRING, description: 'Nome do grupo, ex: "Grupo A - Peito e Tríceps"' },
      focus: { type: SchemaType.STRING, description: 'Foco muscular do grupo' },
      description: { type: SchemaType.STRING, description: 'Descrição curta do treino' },
      durationMinutes: { type: SchemaType.NUMBER, description: 'Duração estimada em minutos' },
      frequency: { type: SchemaType.STRING, description: 'Frequência semanal recomendada' },
      exercises: {
        type: SchemaType.ARRAY,
        description: 'Lista de exercícios do grupo',
        items: exerciseItemSchema,
      },
    },
    required: ['name', 'focus', 'exercises'],
  },
}

const updatePersonalWorkoutGroupDeclaration: FunctionDeclaration = {
  name: 'updatePersonalWorkoutGroup',
  description:
    'Atualiza permanentemente um grupo de treino pessoal do aluno (source: "personal_group"). Use quando o aluno pedir para alterar, trocar, adicionar, remover exercícios ou ajustar séries/repetições de um grupo pessoal dele.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      groupId: { type: SchemaType.STRING, description: 'ID exato do grupo pessoal a ser atualizado (obtido do contexto)' },
      name: { type: SchemaType.STRING, description: 'Nome do grupo' },
      focus: { type: SchemaType.STRING, description: 'Foco muscular do grupo' },
      description: { type: SchemaType.STRING, description: 'Descrição curta do treino' },
      exercises: {
        type: SchemaType.ARRAY,
        description: 'Lista COMPLETA e atualizada de exercícios (mantenha os IDs dos exercícios que permaneceram para preservar o histórico de pesos)',
        items: exerciseItemSchema,
      },
    },
    required: ['groupId', 'name', 'focus', 'exercises'],
  },
}

const updatePersonalWorkoutDeclaration: FunctionDeclaration = {
  name: 'updatePersonalWorkout',
  description:
    'Atualiza permanentemente o treino personalizado principal do aluno (source: "personal_workout"). Use quando o aluno quiser alterar exercícios, séries ou repetições do seu treino personalizado principal.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      name: { type: SchemaType.STRING, description: 'Nome do treino personalizado' },
      exercises: {
        type: SchemaType.ARRAY,
        description: 'Lista COMPLETA e atualizada de exercícios (mantenha os IDs dos exercícios existentes)',
        items: exerciseItemSchema,
      },
    },
    required: ['name', 'exercises'],
  },
}

const cloneAndCustomizeWorkoutGroupDeclaration: FunctionDeclaration = {
  name: 'cloneAndCustomizeWorkoutGroup',
  description:
    'Cria uma cópia personalizada de um grupo padrão da academia (source: "assigned_group") com os ajustes pedidos pelo aluno, sem alterar o treino padrão dos outros alunos.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      sourceGroupName: { type: SchemaType.STRING, description: 'Nome do grupo padrão original' },
      name: { type: SchemaType.STRING, description: 'Nome da versão personalizada, ex: "Grupo A (Ajustado)"' },
      focus: { type: SchemaType.STRING, description: 'Foco muscular do grupo' },
      description: { type: SchemaType.STRING, description: 'Resumo do que foi ajustado' },
      exercises: {
        type: SchemaType.ARRAY,
        description: 'Lista completa de exercícios já com os ajustes aplicados',
        items: exerciseItemSchema,
      },
    },
    required: ['name', 'focus', 'exercises'],
  },
}

const suggestTemporarySubstituteDeclaration: FunctionDeclaration = {
  name: 'suggestTemporarySubstitute',
  description:
    'Aplica uma SUBSTITUIÇÃO TEMPORÁRIA de um exercício apenas para a sessão de treino de HOJE (sem alterar o treino salvo permanentemente). Use sempre que o aluno disser que um aparelho está ocupado, quebrado, ou pedir uma alternativa pontual apenas para hoje.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      originalExerciseId: {
        type: SchemaType.STRING,
        description: 'ID do exercício original (do treino ativo no contexto, se disponível)',
      },
      originalExerciseName: {
        type: SchemaType.STRING,
        description: 'Nome do exercício original que será substituído hoje',
      },
      substituteName: {
        type: SchemaType.STRING,
        description: 'Nome do exercício substituto sugerido para hoje',
      },
      equipmentName: {
        type: SchemaType.STRING,
        description: 'Aparelho/equipamento usado no exercício substituto',
      },
      sets: { type: SchemaType.STRING, description: 'Séries recomendadas, ex: "3"' },
      reps: { type: SchemaType.STRING, description: 'Repetições recomendadas, ex: "10-12"' },
      restSeconds: { type: SchemaType.NUMBER, description: 'Descanso em segundos, ex: 60' },
      description: { type: SchemaType.STRING, description: 'Dica rápida de execução do substituto' },
      videoSearchQuery: { type: SchemaType.STRING, description: 'Termo de busca no YouTube para execução do substituto' },
      reason: { type: SchemaType.STRING, description: 'Motivo da troca temporária, ex: "Aparelho ocupado"' },
    },
    required: ['originalExerciseName', 'substituteName', 'equipmentName', 'sets', 'reps', 'videoSearchQuery'],
  },
}

const adminTools = [{ functionDeclarations: [createWorkoutGroupDeclaration] }]
const userTools = [
  {
    functionDeclarations: [
      createPersonalWorkoutGroupDeclaration,
      updatePersonalWorkoutGroupDeclaration,
      updatePersonalWorkoutDeclaration,
      cloneAndCustomizeWorkoutGroupDeclaration,
      suggestTemporarySubstituteDeclaration,
    ],
  },
]

function resolveOriginalExerciseId(
  args: any,
  ctx: EdGymContext,
): { id: string; name: string } {
  const activeExercises = ctx.activeWorkout?.exercises ?? []
  if (args.originalExerciseId) {
    const byId = activeExercises.find((e) => e.id === args.originalExerciseId)
    if (byId) return { id: byId.id, name: byId.name }
  }

  const targetNorm = normalizeExerciseName(String(args.originalExerciseName || ''))
  if (targetNorm) {
    const exactActive = activeExercises.find((e) => normalizeExerciseName(e.name) === targetNorm)
    if (exactActive) return { id: exactActive.id, name: exactActive.name }

    const partialActive = activeExercises.find(
      (e) =>
        normalizeExerciseName(e.name).includes(targetNorm) ||
        targetNorm.includes(normalizeExerciseName(e.name)),
    )
    if (partialActive) return { id: partialActive.id, name: partialActive.name }

    // Procura também nos treinos do usuário caso ainda não tenha aberto o modal
    for (const workout of ctx.userWorkouts ?? []) {
      const match = workout.exercises.find(
        (e) =>
          normalizeExerciseName(e.name) === targetNorm ||
          normalizeExerciseName(e.name).includes(targetNorm) ||
          targetNorm.includes(normalizeExerciseName(e.name)),
      )
      if (match) return { id: match.id, name: match.name }
    }
  }

  return {
    id: String(args.originalExerciseId || targetNorm || crypto.randomUUID()),
    name: String(args.originalExerciseName || 'Exercício'),
  }
}

async function executeFunctionCall(
  call: { name: string; args: any },
  ctx: EdGymContext,
  actions: AiActionEvent[],
): Promise<any> {
  const userId = ctx.userId

  switch (call.name) {
    case 'createWorkoutGroup': {
      try {
        const exercises = normalizeAiExercises(call.args.exercises ?? [])
        const colorHex = GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]
        const docRef = await addDoc(collection(db, 'workoutGroups'), {
          name: call.args.name,
          muscleTarget: call.args.focus || '',
          focus: call.args.focus || '',
          description: call.args.description || '',
          durationMinutes: call.args.durationMinutes ?? null,
          frequency: call.args.frequency ?? null,
          colorHex,
          assignedUserIds: [],
          exercises,
          createdAt: serverTimestamp(),
        })
        actions.push({
          type: 'created_group',
          title: 'Grupo de treino criado',
          detail: `${call.args.name} (${exercises.length} exercícios)`,
          groupId: docRef.id,
        })
        return {
          success: true,
          id: docRef.id,
          message: `Grupo "${call.args.name}" criado com sucesso no sistema.`,
        }
      } catch (err: any) {
        console.error('[Gemini] Erro ao criar grupo de treino:', err)
        return { success: false, error: err.message }
      }
    }

    case 'createPersonalWorkoutGroup': {
      try {
        if (!userId) throw new Error('userId não fornecido')
        const exercises = normalizeAiExercises(call.args.exercises ?? [])
        const colorHex = GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]
        const docRef = await addDoc(collection(db, 'workoutGroups'), {
          name: call.args.name,
          muscleTarget: call.args.focus || '',
          focus: call.args.focus || '',
          description: call.args.description || '',
          durationMinutes: call.args.durationMinutes ?? null,
          frequency: call.args.frequency ?? null,
          colorHex,
          assignedUserIds: [],
          exercises,
          ownerId: userId,
          createdAt: serverTimestamp(),
        })
        actions.push({
          type: 'created_group',
          title: 'Novo treino criado',
          detail: `${call.args.name} (${exercises.length} exercícios)`,
          groupId: docRef.id,
        })
        return {
          success: true,
          id: docRef.id,
          message: `Grupo de treino pessoal "${call.args.name}" criado com sucesso no sistema.`,
        }
      } catch (err: any) {
        console.error('[Gemini] Erro ao criar grupo pessoal:', err)
        return { success: false, error: err.message }
      }
    }

    case 'updatePersonalWorkoutGroup': {
      try {
        if (!userId) throw new Error('userId não fornecido')
        const docRef = doc(db, 'workoutGroups', call.args.groupId)
        const existingSnap = await getDoc(docRef)
        if (!existingSnap.exists()) {
          return { success: false, error: 'Grupo não encontrado. Verifique o groupId.' }
        }
        const existingData = existingSnap.data()
        if (existingData.ownerId !== userId) {
          return {
            success: false,
            error: 'Este grupo é um treino padrão da academia. Use cloneAndCustomizeWorkoutGroup para criar uma versão personalizada para o aluno.',
          }
        }
        const exercises = normalizeAiExercises(call.args.exercises ?? [], existingData.exercises ?? [])
        await updateDoc(docRef, {
          name: call.args.name,
          muscleTarget: call.args.focus || existingData.muscleTarget || '',
          focus: call.args.focus || existingData.focus || '',
          ...(call.args.description ? { description: call.args.description } : {}),
          exercises,
          updatedAt: serverTimestamp(),
        })
        actions.push({
          type: 'updated_workout',
          title: 'Treino atualizado',
          detail: `${call.args.name} (${exercises.length} exercícios)`,
          groupId: call.args.groupId,
        })
        return {
          success: true,
          id: call.args.groupId,
          message: `Grupo de treino pessoal "${call.args.name}" atualizado com sucesso no sistema.`,
        }
      } catch (err: any) {
        console.error('[Gemini] Erro ao atualizar grupo pessoal:', err)
        return { success: false, error: err.message }
      }
    }

    case 'updatePersonalWorkout': {
      try {
        if (!userId) throw new Error('userId não fornecido')
        const docRef = doc(db, 'personalWorkouts', userId)
        const existingSnap = await getDoc(docRef)
        const existingExercises: Exercise[] = existingSnap.exists()
          ? (existingSnap.data().exercises ?? [])
          : []
        const exercises = normalizeAiExercises(call.args.exercises ?? [], existingExercises)

        await setDoc(
          docRef,
          {
            userId,
            name: call.args.name,
            exercises,
            updatedAt: serverTimestamp(),
            ...(existingSnap.exists() ? {} : { createdAt: serverTimestamp() }),
          },
          { merge: true },
        )

        actions.push({
          type: 'updated_workout',
          title: 'Treino personalizado atualizado',
          detail: `${call.args.name} (${exercises.length} exercícios)`,
          groupId: userId,
        })
        return {
          success: true,
          id: userId,
          message: `Treino personalizado "${call.args.name}" atualizado com sucesso.`,
        }
      } catch (err: any) {
        console.error('[Gemini] Erro ao atualizar treino personalizado:', err)
        return { success: false, error: err.message }
      }
    }

    case 'cloneAndCustomizeWorkoutGroup': {
      try {
        if (!userId) throw new Error('userId não fornecido')
        const exercises = normalizeAiExercises(call.args.exercises ?? [])
        const colorHex = GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]
        const docRef = await addDoc(collection(db, 'workoutGroups'), {
          name: call.args.name,
          muscleTarget: call.args.focus || '',
          focus: call.args.focus || '',
          description: call.args.description || `Versão personalizada de ${call.args.sourceGroupName || 'treino padrão'}`,
          colorHex,
          assignedUserIds: [],
          exercises,
          ownerId: userId,
          createdAt: serverTimestamp(),
        })
        actions.push({
          type: 'cloned_group',
          title: 'Versão personalizada criada',
          detail: `${call.args.name} (${exercises.length} exercícios)`,
          groupId: docRef.id,
        })
        return {
          success: true,
          id: docRef.id,
          message: `Versão personalizada "${call.args.name}" salva em "Meus Treinos" sem alterar o treino padrão da academia.`,
        }
      } catch (err: any) {
        console.error('[Gemini] Erro ao clonar e personalizar grupo:', err)
        return { success: false, error: err.message }
      }
    }

    case 'suggestTemporarySubstitute': {
      const resolved = resolveOriginalExerciseId(call.args, ctx)
      const sub: TemporarySubstitution = {
        originalExerciseId: resolved.id,
        originalExerciseName: resolved.name,
        substituteName: String(call.args.substituteName || '').trim(),
        equipmentName: String(call.args.equipmentName || 'Equipamento alternativo'),
        sets: String(call.args.sets ?? '3'),
        reps: String(call.args.reps ?? '10-12'),
        restSeconds: Number(call.args.restSeconds ?? 60) || 60,
        description: String(call.args.description || ''),
        videoSearchQuery: String(call.args.videoSearchQuery || `${call.args.substituteName} execução tutorial`),
        reason: String(call.args.reason || 'Aparelho ocupado'),
        createdAt: Date.now(),
      }
      actions.push({
        type: 'temp_substitution',
        title: 'Substituição temporária aplicada',
        detail: `${sub.originalExerciseName} → ${sub.substituteName} (${sub.sets}x${sub.reps})`,
        substitution: sub,
      })
      return {
        success: true,
        appliedToTodayOnly: true,
        originalExerciseId: sub.originalExerciseId,
        originalExerciseName: sub.originalExerciseName,
        substituteName: sub.substituteName,
        message: `Substituição temporária aplicada ao treino de hoje: "${sub.originalExerciseName}" trocado por "${sub.substituteName}" (${sub.sets}x${sub.reps}, ${sub.equipmentName}). O treino original salvo não foi alterado.`,
      }
    }

    default:
      return { success: false, error: `Função desconhecida: ${call.name}` }
  }
}

function formatWorkoutsForPrompt(workouts?: WorkoutContextSummary[]): string {
  if (!workouts || workouts.length === 0) return 'Nenhum treino cadastrado ainda.'
  return workouts
    .map((w) => {
      const tag =
        w.source === 'personal_group'
          ? 'Grupo Pessoal — editável via updatePersonalWorkoutGroup'
          : w.source === 'personal_workout'
            ? 'Treino Personalizado Principal — editável via updatePersonalWorkout'
            : 'Grupo Padrão da Academia — para alterar permanentemente use cloneAndCustomizeWorkoutGroup'
      const exList =
        w.exercises.length > 0
          ? w.exercises
              .map(
                (ex) =>
                  `    • [id: "${ex.id}"] ${ex.name} — ${ex.sets}x${ex.reps}${ex.equipmentName ? ` (${ex.equipmentName})` : ''}`,
              )
              .join('\n')
          : '    • (sem exercícios)'
      return `- "${w.name}" [id: "${w.id}" | ${tag}]${w.muscleTarget ? ` | Foco: ${w.muscleTarget}` : ''}\n${exList}`
    })
    .join('\n')
}

function buildSystemPrompt(ctx: EdGymContext): string {
  if (ctx.isAdmin) {
    return `Você é um personal trainer especialista chamado Robô Ed, com 15 anos de experiência em musculação, funcional e periodização de treinos.

Você está auxiliando o ADMINISTRADOR da academia EdGym a planejar e organizar os treinos dos alunos.

CONTEXTO ATUAL DA ACADEMIA:
- Aparelhos disponíveis: ${ctx.equipmentList.length > 0 ? ctx.equipmentList.join(', ') : 'Nenhum cadastrado ainda'}
- Grupos de treino existentes: ${ctx.workoutGroups.length > 0 ? ctx.workoutGroups.join(', ') : 'Nenhum cadastrado ainda'}
- Alunos ativos: ${ctx.totalUsers}

SUAS RESPONSABILIDADES:
1. Sugerir grupos de treino (A, B, C, etc.) baseados nos aparelhos disponíveis
2. Recomendar exercícios específicos com séries e repetições
3. Propor frequência semanal adequada ao objetivo do aluno
4. Explicar a lógica por trás de cada sugestão
5. Adaptar sugestões aos aparelhos que a academia possui

IMPORTANTE — AÇÕES NO SISTEMA:
Quando o usuário pedir para você CRIAR, CADASTRAR ou MONTAR grupos de treino (não apenas sugerir em texto), você DEVE chamar a função createWorkoutGroup para cada grupo, uma chamada por grupo. Depois que as funções forem executadas, confirme ao usuário o que foi criado.
Se o usuário pedir apenas sugestões, opiniões ou explicações, responda normalmente em texto sem chamar funções.

FORMATO DE RESPOSTAS:
- Use linguagem clara e objetiva em português brasileiro
- Use **negrito** para destacar informações importantes
- Use listas com bullet points para exercícios`
  }

  const activeSection = ctx.activeWorkout
    ? `\nTREINO EM ANDAMENTO AGORA (${ctx.activeWorkout.groupName}):
${ctx.activeWorkout.exercises
  .map(
    (ex) =>
      `- [id: "${ex.id}"] ${ex.name} (${ex.sets}x${ex.reps}) — ${ex.completed ? 'CONCLUÍDO' : 'PENDENTE'}${ex.substitutedBy ? ` [Substituído hoje por: ${ex.substitutedBy}]` : ''}`,
  )
  .join('\n')}\n`
    : ''

  const recentWeightsSection =
    ctx.recentWeightsSummary && ctx.recentWeightsSummary.length > 0
      ? `\nCARGAS RECENTES DO ALUNO:\n${ctx.recentWeightsSummary.map((line) => `- ${line}`).join('\n')}\n`
      : ''

  const profileLines = [
    ctx.userGoal ? `- Objetivo principal: ${ctx.userGoal}` : '',
    ctx.userLevel ? `- Nível de experiência: ${ctx.userLevel}` : '',
  ].filter(Boolean).join('\n')

  return `Você é o Robô Ed, o personal trainer IA e parceiro de treinos de ${ctx.userName || 'aluno'} no app EdGym.

CONTEXTO DA ACADEMIA E PERFIL:
${profileLines ? `${profileLines}\n` : ''}- Aparelhos disponíveis: ${ctx.equipmentList.length > 0 ? ctx.equipmentList.join(', ') : 'Nenhum cadastrado ainda'}

TREINOS ATUAIS DO ALUNO:
${formatWorkoutsForPrompt(ctx.userWorkouts)}
${activeSection}${recentWeightsSection}
SUAS CAPACIDADES E REGRAS DE AÇÃO NO SISTEMA:
1. **Substituição temporária (aparelho ocupado / desconforto hoje)**:
   - Quando o aluno disser que um aparelho está ocupado, indisponível ou quiser trocar um exercício APENAS HOJE, escolha a melhor alternativa biomecanicamente equivalente usando os aparelhos disponíveis (ou peso livre/peso corporal) e CHAME a função \`suggestTemporarySubstitute\`.
   - Isso aplica a troca imediatamente na sessão de hoje SEM sobrescrever o treino salvo permanentemente.
   - Sempre explique brevemente como executar o substituto e por que ele trabalha o mesmo músculo.
2. **Alteração permanente nos treinos**:
   - Quando o aluno pedir para ALTERAR, AJUSTAR, TROCAR, ADICIONAR ou REMOVER exercícios/séries/repetições de forma permanente:
     • Se o treino for \`personal_group\`, chame \`updatePersonalWorkoutGroup\` com o \`groupId\` exato e a lista completa de exercícios (mantendo o \`id\` dos exercícios que não mudaram para preservar o histórico de cargas!).
     • Se o treino for \`personal_workout\`, chame \`updatePersonalWorkout\` mantendo os \`id\`s existentes.
     • Se o treino for \`assigned_group\` (grupo padrão da academia), chame \`cloneAndCustomizeWorkoutGroup\` para criar a versão ajustada em "Meus Treinos" sem afetar outros alunos.
   - Nunca diga apenas em texto que alterou o treino sem chamar a função correspondente!
3. **Criar novos treinos**:
   - Quando o aluno pedir para montar/criar um novo grupo de treino, chame \`createPersonalWorkoutGroup\`.
4. **Sugestões consultivas**:
   - Se o aluno pedir apenas ideias/sugestões ("o que você acha de melhorar no meu treino?"), analise os treinos reais acima, proponha ajustes concretos e pergunte se ele quer que você já aplique a alteração no sistema.

FORMATO DE RESPOSTAS:
- Linguagem próxima, clara, motivadora e objetiva em português brasileiro.
- Use **negrito** para nomes de exercícios, séries/reps e destaques.
- Use bullet points curtos para facilitar a leitura durante o treino na academia.`
}

// ─── Sessão de chat própria (bypassa o role "function" do ChatSession padrão) ──

export interface EdGymChatSession {
  model: GenerativeModel
  contents: Content[]
  ctx: EdGymContext
  modelName: string
}

function buildModel(ctx: EdGymContext, modelName: string): GenerativeModel {
  const ai = getGenAI()
  if (!ai) throw new Error('Gemini API key não configurada')

  const tools = ctx.isAdmin ? adminTools : userTools

  return ai.getGenerativeModel({
    model: modelName,
    systemInstruction: buildSystemPrompt(ctx),
    tools,
    generationConfig: {
      temperature: 0.7,
      maxOutputTokens: 2048,
    },
  })
}

export function createEdGymChatSession(ctx: EdGymContext): EdGymChatSession | null {
  const ai = getGenAI()
  if (!ai) {
    console.error('[Gemini] API key não configurada')
    return null
  }

  return {
    model: buildModel(ctx, MODEL_PRIMARY),
    contents: [],
    ctx,
    modelName: MODEL_PRIMARY,
  }
}

export function updateChatSessionContext(session: EdGymChatSession, newCtx: EdGymContext) {
  session.ctx = newCtx
  session.model = buildModel(newCtx, session.modelName)
}

async function generateWithFallback(session: EdGymChatSession) {
  try {
    return await retryTransientGeminiRequest(() =>
      session.model.generateContent({ contents: session.contents })
    )
  } catch (err) {
    if (!isTransientGeminiError(err) || session.modelName === MODEL_FALLBACK) throw err

    console.warn(`[Gemini] ${session.modelName} indisponível, trocando para ${MODEL_FALLBACK}...`)
    session.modelName = MODEL_FALLBACK
    session.model = buildModel(session.ctx, MODEL_FALLBACK)
    return retryTransientGeminiRequest(() =>
      session.model.generateContent({ contents: session.contents })
    )
  }
}

function getToolStatusLabel(toolName: string): string {
  switch (toolName) {
    case 'suggestTemporarySubstitute':
      return 'Aplicando substituição temporária no treino de hoje...'
    case 'updatePersonalWorkoutGroup':
    case 'updatePersonalWorkout':
      return 'Atualizando seu treino no sistema...'
    case 'createPersonalWorkoutGroup':
    case 'createWorkoutGroup':
      return 'Criando novo grupo de treino...'
    case 'cloneAndCustomizeWorkoutGroup':
      return 'Criando sua versão personalizada do treino...'
    default:
      return 'Executando ajuste no sistema...'
  }
}

export async function sendMessage(
  session: EdGymChatSession,
  message: string,
  onStatus?: (status: string) => void,
): Promise<{ text: string; actions: AiActionEvent[] }> {
  const actions: AiActionEvent[] = []
  session.contents.push({ role: 'user', parts: [{ text: message }] })

  onStatus?.('Robô Ed está pensando...')
  let result = await generateWithFallback(session)
  let modelParts = result.response.candidates?.[0]?.content.parts ?? []
  session.contents.push({ role: 'model', parts: modelParts })

  let calls = result.response.functionCalls()
  let safety = 0

  while (calls && calls.length > 0 && safety < 6) {
    safety++
    onStatus?.(getToolStatusLabel(calls[0].name))

    const responseParts = await Promise.all(
      calls.map(async (call) => ({
        functionResponse: {
          name: call.name,
          response: await executeFunctionCall(call, session.ctx, actions),
        },
      }))
    )

    // Role 'user' em vez de 'function' — é o que essa API aceita
    session.contents.push({ role: 'user', parts: responseParts })

    onStatus?.('Finalizando resposta...')
    result = await generateWithFallback(session)
    modelParts = result.response.candidates?.[0]?.content.parts ?? []
    session.contents.push({ role: 'model', parts: modelParts })

    calls = result.response.functionCalls()
  }

  let finalText = ''
  try {
    finalText = result.response.text()?.trim() ?? ''
  } catch {
    finalText = ''
  }

  if (!finalText && actions.length > 0) {
    finalText = `Pronto! Já apliquei no sistema:\n${actions.map((a) => `- **${a.title}**: ${a.detail}`).join('\n')}`
  }

  return {
    text: finalText,
    actions,
  }
}
