import { useEffect, useMemo, useState } from 'react'
import { format } from 'date-fns'
import { Check, Copy, Download, MessageCircle, Share2, Trophy } from 'lucide-react'
import { toast } from 'sonner'

import { useWorkoutAiStore } from '@/stores/workoutAiStore'
import {
  buildReceiptShareText,
  canvasToPngFile,
  renderReceiptToCanvas,
} from '@/lib/workoutReceipt'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function WorkoutReceiptDialog() {
  const { receiptSession, receiptAthleteName, closeReceipt } = useWorkoutAiStore()
  const [showBodyWeight, setShowBodyWeight] = useState(false)
  const [showNotes, setShowNotes] = useState(true)
  const [previewUrl, setPreviewUrl] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const [sharing, setSharing] = useState(false)

  const open = Boolean(receiptSession)

  useEffect(() => {
    if (!receiptSession) {
      setPreviewUrl('')
      return
    }
    setShowBodyWeight(false)
    setShowNotes(Boolean(receiptSession.notes?.trim()))
  }, [receiptSession])

  const options = useMemo(
    () => ({ showBodyWeight, showNotes }),
    [showBodyWeight, showNotes],
  )

  useEffect(() => {
    if (!receiptSession) return
    try {
      const canvas = renderReceiptToCanvas(receiptSession, receiptAthleteName, options)
      setPreviewUrl(canvas.toDataURL('image/png'))
    } catch (err) {
      console.error('[Receipt] Erro ao renderizar comprovante:', err)
    }
  }, [receiptSession, receiptAthleteName, options])

  if (!receiptSession) return null

  const sessionDate =
    receiptSession.date && typeof receiptSession.date.toDate === 'function'
      ? receiptSession.date.toDate()
      : new Date()
  const fileName = `comprovante-treino-edgym-${format(sessionDate, 'yyyy-MM-dd')}.png`
  const shareText = buildReceiptShareText(receiptSession, receiptAthleteName, options)

  const handleDownload = () => {
    try {
      const canvas = renderReceiptToCanvas(receiptSession, receiptAthleteName, options)
      const link = document.createElement('a')
      link.download = fileName
      link.href = canvas.toDataURL('image/png')
      link.click()
      toast.success('Comprovante salvo como imagem PNG!')
    } catch (err) {
      console.error(err)
      toast.error('Não foi possível baixar o comprovante.')
    }
  }

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText)
      setCopied(true)
      toast.success('Resumo do treino copiado!')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Não foi possível copiar o texto.')
    }
  }

  const handleWhatsApp = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(shareText)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleNativeShare = async () => {
    setSharing(true)
    try {
      const canvas = renderReceiptToCanvas(receiptSession, receiptAthleteName, options)
      const file = await canvasToPngFile(canvas, fileName)

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `Comprovante de treino — ${receiptSession.groupName}`,
          text: shareText,
          files: [file],
        })
        toast.success('Comprovante compartilhado! 💪')
        return
      }

      if (navigator.share) {
        await navigator.share({
          title: `Comprovante de treino — ${receiptSession.groupName}`,
          text: shareText,
        })
        return
      }

      // Fallback em desktop: baixa a imagem e copia o resumo
      handleDownload()
      await navigator.clipboard.writeText(shareText).catch(() => {})
      toast.success('Imagem baixada e resumo copiado! Agora é só enviar para seus amigos.')
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error(err)
        handleDownload()
      }
    } finally {
      setSharing(false)
    }
  }

  const hasBodyWeight = receiptSession.bodyWeightKg > 0
  const hasNotes = Boolean(receiptSession.notes?.trim())

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) closeReceipt() }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] w-[calc(100%-2rem)] max-w-lg gap-4 overflow-y-auto p-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Trophy className="size-5 text-emerald-500" />
            Comprovante de Treino
          </DialogTitle>
          <DialogDescription>
            Compartilhe seu treino concluído com amigos no WhatsApp, Instagram ou baixe a imagem.
          </DialogDescription>
        </DialogHeader>

        {/* Preview da imagem PNG gerada */}
        <div className="overflow-hidden rounded-xl border border-border/60 bg-slate-950 shadow-lg">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={`Comprovante do treino ${receiptSession.groupName}`}
              className="w-full h-auto block"
            />
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
              Gerando comprovante...
            </div>
          )}
        </div>

        {/* Opções de privacidade / personalização */}
        {(hasBodyWeight || hasNotes) && (
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border/60 bg-secondary/20 px-3 py-2.5 text-xs">
            {hasBodyWeight && (
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Checkbox
                  checked={showBodyWeight}
                  onCheckedChange={(v) => setShowBodyWeight(v === true)}
                />
                <span>Mostrar peso corporal</span>
              </label>
            )}
            {hasNotes && (
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Checkbox
                  checked={showNotes}
                  onCheckedChange={(v) => setShowNotes(v === true)}
                />
                <span>Incluir observações</span>
              </label>
            )}
          </div>
        )}

        {/* Botões de compartilhamento */}
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={handleNativeShare} disabled={sharing} className="col-span-2 font-semibold">
            <Share2 className="size-4 mr-2" />
            {sharing ? 'Preparando...' : 'Compartilhar comprovante'}
          </Button>
          <Button variant="outline" onClick={handleDownload}>
            <Download className="size-4 mr-2" />
            Baixar PNG
          </Button>
          <Button variant="outline" onClick={handleWhatsApp}>
            <MessageCircle className="size-4 mr-2 text-emerald-500" />
            WhatsApp (texto)
          </Button>
          <Button variant="secondary" onClick={handleCopyText} className="col-span-2">
            {copied ? (
              <>
                <Check className="size-4 mr-2 text-emerald-500" />
                Resumo copiado!
              </>
            ) : (
              <>
                <Copy className="size-4 mr-2" />
                Copiar resumo em texto
              </>
            )}
          </Button>
        </div>

        <DialogFooter className="sm:justify-end">
          <Button variant="ghost" onClick={closeReceipt}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
