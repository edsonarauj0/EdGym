import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { formatDuration } from '@/lib/utils'
import { formatWeightValue } from '@/lib/sessions'
import type { CompletedExerciseSnapshot, WorkoutSession } from '@/types'

export interface ReceiptRenderOptions {
  showBodyWeight: boolean
  showNotes: boolean
}

function getSessionDate(session: WorkoutSession): Date {
  if (session.date && typeof session.date.toDate === 'function') {
    return session.date.toDate()
  }
  return new Date()
}

function getCompletedList(session: WorkoutSession): CompletedExerciseSnapshot[] {
  if (session.completedExercises && session.completedExercises.length > 0) {
    return session.completedExercises
  }
  return []
}

function computeTotalWeightLiftedHint(exercises: CompletedExerciseSnapshot[]): {
  label: string
  value: string
} {
  const weighted = exercises.filter((ex) => ex.weightKg != null && ex.weightKg > 0)
  if (weighted.length === 0) {
    return { label: 'STATUS', value: '100% PAGO' }
  }
  const maxWeight = Math.max(...weighted.map((ex) => ex.weightKg ?? 0))
  return { label: 'MAIOR CARGA', value: `${formatWeightValue(maxWeight)} kg` }
}

export function buildReceiptShareText(
  session: WorkoutSession,
  athleteName: string,
  options: ReceiptRenderOptions,
): string {
  const date = getSessionDate(session)
  const dateStr = format(date, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
  const completedList = getCompletedList(session)
  const completedCount = completedList.length || session.completedExerciseIds?.length || 0
  const totalExercises = session.totalExercises || completedCount

  const lines: string[] = [
    '✅ *COMPROVANTE DE TREINO — EdGym*',
    `🏋️ *${session.groupName}*`,
  ]

  if (session.muscleTarget) {
    lines.push(`🎯 ${session.muscleTarget}`)
  }

  const metaParts = [
    `📅 ${dateStr}`,
    `⏱️ ${formatDuration(session.durationMinutes)}`,
    `✔️ ${completedCount}${totalExercises > completedCount ? `/${totalExercises}` : ''} exercícios`,
  ]

  if (options.showBodyWeight && session.bodyWeightKg > 0) {
    metaParts.push(`⚖️ ${formatWeightValue(session.bodyWeightKg)} kg`)
  }

  if (athleteName) {
    lines.push(`👤 ${athleteName}`)
  }
  lines.push(metaParts.join(' • '))

  if (completedList.length > 0) {
    lines.push('', '*Exercícios realizados:*')
    for (const ex of completedList) {
      const weightText = ex.weightKg != null && ex.weightKg > 0 ? ` — *${formatWeightValue(ex.weightKg)} kg*` : ''
      const swapText = ex.substitutedFrom ? ' _(troca de hoje)_' : ''
      lines.push(`• ${ex.name} (${ex.sets}x${ex.reps})${weightText}${swapText}`)
    }
  }

  if (options.showNotes && session.notes?.trim()) {
    lines.push('', `📝 _"${session.notes.trim()}"_`)
  }

  lines.push('', '💪 Tá pago! Registrado no *EdGym*')
  return lines.join('\n')
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + width - radius, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius)
  ctx.lineTo(x + width, y + height - radius)
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height)
  ctx.lineTo(x + radius, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''

  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (ctx.measureText(test).width <= maxWidth) {
      current = test
    } else {
      if (current) lines.push(current)
      current = word
      if (lines.length === maxLines - 1) break
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current)
  }

  if (lines.length === maxLines) {
    let last = lines[maxLines - 1]
    while (ctx.measureText(last + '…').width > maxWidth && last.length > 4) {
      last = last.slice(0, -1)
    }
    const joined = lines.join(' ')
    if (joined.length < text.length) {
      lines[maxLines - 1] = `${last.trimEnd()}…`
    }
  }

  return lines
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let trimmed = text
  while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  return `${trimmed.trimEnd()}…`
}

export function renderReceiptToCanvas(
  session: WorkoutSession,
  athleteName: string,
  options: ReceiptRenderOptions,
): HTMLCanvasElement {
  const W = 1080
  const PAD = 72
  const CONTENT_W = W - PAD * 2

  const completedList = getCompletedList(session)
  const completedCount = completedList.length || session.completedExerciseIds?.length || 0
  const totalExercises = session.totalExercises || completedCount
  const date = getSessionDate(session)
  const dateLabel = format(date, "dd 'de' MMMM 'de' yyyy 'às' HH:mm", { locale: ptBR })

  const maxRenderedExercises = Math.min(completedList.length, 14)
  const extraExercisesCount = Math.max(0, completedList.length - maxRenderedExercises)
  const hasNotes = Boolean(options.showNotes && session.notes?.trim())

  // Calcula altura dinâmica para caber todos os exercícios com respiro elegante
  const headerBlockH = 380
  const statsBlockH = 175
  const exercisesBlockH =
    completedList.length > 0
      ? 110 + maxRenderedExercises * 74 + (extraExercisesCount > 0 ? 48 : 0)
      : 130
  const notesBlockH = hasNotes ? 150 : 0
  const footerBlockH = 155
  const H = Math.max(1180, headerBlockH + statsBlockH + exercisesBlockH + notesBlockH + footerBlockH + 80)

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!

  // Fundo escuro moderno em gradiente
  const bgGrad = ctx.createLinearGradient(0, 0, W, H)
  bgGrad.addColorStop(0, '#070b14')
  bgGrad.addColorStop(0.5, '#0b1220')
  bgGrad.addColorStop(1, '#071318')
  ctx.fillStyle = bgGrad
  ctx.fillRect(0, 0, W, H)

  // Brilhos radiais sutis
  const topGlow = ctx.createRadialGradient(W * 0.85, 120, 20, W * 0.85, 120, 460)
  topGlow.addColorStop(0, 'rgba(34, 197, 94, 0.22)')
  topGlow.addColorStop(1, 'rgba(34, 197, 94, 0)')
  ctx.fillStyle = topGlow
  ctx.fillRect(0, 0, W, H)

  const bottomGlow = ctx.createRadialGradient(W * 0.15, H - 140, 20, W * 0.15, H - 140, 420)
  bottomGlow.addColorStop(0, 'rgba(59, 130, 246, 0.16)')
  bottomGlow.addColorStop(1, 'rgba(59, 130, 246, 0)')
  ctx.fillStyle = bottomGlow
  ctx.fillRect(0, 0, W, H)

  // Moldura externa do cartão
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 36)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'
  ctx.fill()
  ctx.lineWidth = 2.5
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.32)'
  ctx.stroke()

  let y = 96

  // ── Cabeçalho: Logo EdGym + Badge CONCLUÍDO ──
  drawRoundedRect(ctx, PAD, y, 64, 64, 18)
  const logoGrad = ctx.createLinearGradient(PAD, y, PAD + 64, y + 64)
  logoGrad.addColorStop(0, '#22c55e')
  logoGrad.addColorStop(1, '#10b981')
  ctx.fillStyle = logoGrad
  ctx.fill()

  ctx.fillStyle = '#052e16'
  ctx.font = '800 32px Inter, system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('E', PAD + 32, y + 34)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f8fafc'
  ctx.font = '800 34px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText('EdGym', PAD + 84, y + 32)
  ctx.fillStyle = '#94a3b8'
  ctx.font = '600 18px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText('COMPROVANTE DE TREINO', PAD + 84, y + 58)

  // Pill "TREINO PAGO ✓"
  const pillW = 248
  const pillX = W - PAD - pillW
  drawRoundedRect(ctx, pillX, y + 8, pillW, 48, 24)
  ctx.fillStyle = 'rgba(34, 197, 94, 0.16)'
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)'
  ctx.stroke()

  ctx.fillStyle = '#4ade80'
  ctx.font = '700 20px Inter, system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('✓  TREINO CONCLUÍDO', pillX + pillW / 2, y + 33)

  y += 116

  // ── Título do treino + Atleta + Data ──
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 46px Inter, system-ui, -apple-system, sans-serif'
  const titleLines = wrapText(ctx, session.groupName || 'Treino concluído', CONTENT_W, 2)
  for (const line of titleLines) {
    ctx.fillText(line, PAD, y)
    y += 56
  }

  if (session.muscleTarget) {
    ctx.fillStyle = '#4ade80'
    ctx.font = '600 24px Inter, system-ui, -apple-system, sans-serif'
    ctx.fillText(truncateText(ctx, `Foco: ${session.muscleTarget}`, CONTENT_W), PAD, y)
    y += 38
  }

  ctx.fillStyle = '#94a3b8'
  ctx.font = '500 22px Inter, system-ui, -apple-system, sans-serif'
  const athleteMeta = athleteName ? `${athleteName}  •  ${dateLabel}` : dateLabel
  ctx.fillText(truncateText(ctx, athleteMeta, CONTENT_W), PAD, y + 4)

  y += 48

  // ── Grade de 3 Métricas ──
  const gap = 20
  const cardW = (CONTENT_W - gap * 2) / 3
  const cardH = 136

  const thirdMetric =
    options.showBodyWeight && session.bodyWeightKg > 0
      ? { label: 'PESO CORPORAL', value: `${formatWeightValue(session.bodyWeightKg)} kg`, color: '#a78bfa' }
      : { ...computeTotalWeightLiftedHint(completedList), color: '#60a5fa' }

  const metrics = [
    { label: 'DURAÇÃO', value: formatDuration(session.durationMinutes), color: '#4ade80' },
    {
      label: 'EXERCÍCIOS',
      value: totalExercises > completedCount ? `${completedCount}/${totalExercises}` : `${completedCount}`,
      color: '#f8fafc',
    },
    thirdMetric,
  ]

  metrics.forEach((metric, idx) => {
    const mx = PAD + idx * (cardW + gap)
    drawRoundedRect(ctx, mx, y, cardW, cardH, 22)
    ctx.fillStyle = 'rgba(30, 41, 59, 0.72)'
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)'
    ctx.stroke()

    ctx.fillStyle = '#94a3b8'
    ctx.font = '700 17px Inter, system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(metric.label, mx + 24, y + 42)

    ctx.fillStyle = metric.color
    ctx.font = '800 36px Inter, system-ui, -apple-system, sans-serif'
    ctx.fillText(truncateText(ctx, metric.value, cardW - 44), mx + 24, y + 100)
  })

  y += cardH + 34

  // ── Lista de Exercícios Realizados ──
  const listCardH =
    completedList.length > 0
      ? 90 + maxRenderedExercises * 74 + (extraExercisesCount > 0 ? 44 : 0)
      : 118

  drawRoundedRect(ctx, PAD, y, CONTENT_W, listCardH, 24)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)'
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)'
  ctx.stroke()

  ctx.fillStyle = '#cbd5e1'
  ctx.font = '700 20px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText('EXERCÍCIOS REALIZADOS', PAD + 28, y + 44)

  // Linha divisória sutil
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(PAD + 28, y + 64)
  ctx.lineTo(W - PAD - 28, y + 64)
  ctx.stroke()

  if (completedList.length === 0) {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '500 22px Inter, system-ui, -apple-system, sans-serif'
    ctx.fillText(
      `${completedCount} exercício${completedCount === 1 ? '' : 's'} concluído${completedCount === 1 ? '' : 's'} nesta sessão.`,
      PAD + 28,
      y + 100,
    )
  } else {
    let rowY = y + 108
    for (let i = 0; i < maxRenderedExercises; i++) {
      const ex = completedList[i]

      // Bolinha verde de check
      ctx.beginPath()
      ctx.arc(PAD + 38, rowY - 8, 7, 0, Math.PI * 2)
      ctx.fillStyle = '#22c55e'
      ctx.fill()

      // Pill de peso à direita (se houver)
      let rightEdge = W - PAD - 28
      if (ex.weightKg != null && ex.weightKg > 0) {
        const weightLabel = `${formatWeightValue(ex.weightKg)} kg`
        ctx.font = '700 21px Inter, system-ui, -apple-system, sans-serif'
        const badgeW = Math.max(96, ctx.measureText(weightLabel).width + 32)
        const badgeX = rightEdge - badgeW
        drawRoundedRect(ctx, badgeX, rowY - 30, badgeW, 38, 12)
        ctx.fillStyle = 'rgba(34, 197, 94, 0.16)'
        ctx.fill()
        ctx.fillStyle = '#4ade80'
        ctx.textAlign = 'center'
        ctx.fillText(weightLabel, badgeX + badgeW / 2, rowY - 4)
        rightEdge = badgeX - 16
      }

      // Séries x reps
      const setsReps = `${ex.sets}x${ex.reps}`
      ctx.font = '600 21px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillStyle = '#94a3b8'
      ctx.textAlign = 'right'
      ctx.fillText(setsReps, rightEdge, rowY - 4)
      const setsW = ctx.measureText(setsReps).width

      // Nome do exercício
      const nameMaxW = Math.max(200, rightEdge - setsW - 24 - (PAD + 62))
      ctx.textAlign = 'left'
      ctx.fillStyle = '#f8fafc'
      ctx.font = '600 24px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillText(truncateText(ctx, ex.name, nameMaxW), PAD + 62, rowY - 4)

      if (ex.substitutedFrom) {
        ctx.fillStyle = '#fbbf24'
        ctx.font = '500 16px Inter, system-ui, -apple-system, sans-serif'
        ctx.fillText(
          truncateText(ctx, `Troca temporária (original: ${ex.substitutedFrom})`, nameMaxW),
          PAD + 62,
          rowY + 20,
        )
      }

      if (i < maxRenderedExercises - 1) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)'
        ctx.beginPath()
        ctx.moveTo(PAD + 28, rowY + 30)
        ctx.lineTo(W - PAD - 28, rowY + 30)
        ctx.stroke()
      }

      rowY += 74
    }

    if (extraExercisesCount > 0) {
      ctx.textAlign = 'left'
      ctx.fillStyle = '#94a3b8'
      ctx.font = '600 20px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillText(`+ ${extraExercisesCount} exercício${extraExercisesCount > 1 ? 's' : ''} concluído${extraExercisesCount > 1 ? 's' : ''}`, PAD + 62, rowY - 8)
    }
  }

  y += listCardH + 28

  // ── Observações (opcional) ──
  if (hasNotes) {
    const notesH = 122
    drawRoundedRect(ctx, PAD, y, CONTENT_W, notesH, 20)
    ctx.fillStyle = 'rgba(30, 41, 59, 0.55)'
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
    ctx.stroke()

    ctx.textAlign = 'left'
    ctx.fillStyle = '#94a3b8'
    ctx.font = '700 16px Inter, system-ui, -apple-system, sans-serif'
    ctx.fillText('OBSERVAÇÕES', PAD + 24, y + 34)

    ctx.fillStyle = '#e2e8f0'
    ctx.font = 'italic 21px Inter, system-ui, -apple-system, sans-serif'
    const noteLines = wrapText(ctx, `"${session.notes.trim()}"`, CONTENT_W - 48, 2)
    noteLines.forEach((line, idx) => {
      ctx.fillText(line, PAD + 24, y + 68 + idx * 30)
    })

    y += notesH + 28
  }

  // ── Linha pontilhada estilo comprovante + Rodapé ──
  const footerY = H - 148
  ctx.save()
  ctx.setLineDash([10, 10])
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(PAD, footerY)
  ctx.lineTo(W - PAD, footerY)
  ctx.stroke()
  ctx.restore()

  ctx.textAlign = 'left'
  ctx.fillStyle = '#4ade80'
  ctx.font = '700 22px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText('✓ Comprovante oficial EdGym', PAD, footerY + 52)
  ctx.fillStyle = '#64748b'
  ctx.font = '500 18px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText('Seu progresso, sua evolução', PAD, footerY + 82)

  ctx.textAlign = 'right'
  ctx.fillStyle = '#94a3b8'
  ctx.font = '600 20px Inter, system-ui, -apple-system, sans-serif'
  ctx.fillText(format(date, 'dd/MM/yyyy', { locale: ptBR }), W - PAD, footerY + 64)

  return canvas
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b)
      else reject(new Error('Falha ao gerar imagem PNG'))
    }, 'image/png')
  })
  return new File([blob], filename, { type: 'image/png' })
}
