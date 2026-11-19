import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function getYouTubeSearchUrl(query: string) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
}

export function formatDate(date: Date) {
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function formatDuration(minutes: number) {
  if (!minutes || minutes <= 0) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}min`
  if (m === 0) return `${h}h`
  return `${h}h${m}min`
}

export function toLocalDateInputValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseLocalDateInput(value: string, referenceDate?: Date) {
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) {
    return referenceDate ? new Date(referenceDate.getTime()) : new Date()
  }
  const hours = referenceDate ? referenceDate.getHours() : 12
  const minutes = referenceDate ? referenceDate.getMinutes() : 0
  const seconds = referenceDate ? referenceDate.getSeconds() : 0
  return new Date(year, month - 1, day, hours, minutes, seconds)
}

export function getSessionTimestampMs(session: {
  date?: { toMillis?: () => number }
  createdAt?: { toMillis?: () => number }
}) {
  return session.date?.toMillis?.() ?? session.createdAt?.toMillis?.() ?? 0
}
