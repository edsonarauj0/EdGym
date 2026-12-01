import { useEffect, useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import type { Exercise } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface ExerciseEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  exercise: Exercise | null
  title?: string
  onSave: (exercise: Exercise) => Promise<void> | void
}

export function ExerciseEditorDialog({
  open,
  onOpenChange,
  exercise,
  title,
  onSave,
}: ExerciseEditorDialogProps) {
  const [name, setName] = useState('')
  const [equipmentName, setEquipmentName] = useState('')
  const [sets, setSets] = useState('3')
  const [reps, setReps] = useState('10-12')
  const [restSeconds, setRestSeconds] = useState('60')
  const [description, setDescription] = useState('')
  const [videoSearchQuery, setVideoSearchQuery] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (exercise) {
      setName(exercise.name || '')
      setEquipmentName(exercise.equipmentName || '')
      setSets(String(exercise.sets || '3'))
      setReps(String(exercise.reps || '10-12'))
      setRestSeconds(String(exercise.restSeconds ?? 60))
      setDescription(exercise.description || '')
      setVideoSearchQuery(exercise.videoSearchQuery || '')
    } else {
      setName('')
      setEquipmentName('Peso livre')
      setSets('3')
      setReps('10-12')
      setRestSeconds('60')
      setDescription('')
      setVideoSearchQuery('')
    }
  }, [open, exercise])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return

    setSaving(true)
    try {
      const updated: Exercise = {
        id: exercise?.id || crypto.randomUUID(),
        name: name.trim(),
        equipmentId: exercise?.equipmentId || '',
        equipmentName: equipmentName.trim() || 'Exercício livre',
        description: description.trim(),
        sets: sets.trim() || '3',
        reps: reps.trim() || '10-12',
        restSeconds: Math.max(0, Number.parseInt(restSeconds, 10) || 60),
        videoSearchQuery: videoSearchQuery.trim() || `${name.trim()} execução tutorial`,
        ...(exercise?.imageUrl ? { imageUrl: exercise.imageUrl } : {}),
        orderIndex: exercise?.orderIndex ?? 0,
      }
      await onSave(updated)
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title || (exercise ? 'Editar exercício' : 'Novo exercício')}</DialogTitle>
          <DialogDescription>
            Ajuste os detalhes do exercício. O histórico de cargas deste exercício será preservado.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ex-name">Nome do exercício *</Label>
            <Input
              id="ex-name"
              placeholder="Ex: Supino Reto com Halteres"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ex-equipment">Aparelho / Equipamento</Label>
            <Input
              id="ex-equipment"
              placeholder="Ex: Banco Reto + Halteres"
              value={equipmentName}
              onChange={(e) => setEquipmentName(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-2">
              <Label htmlFor="ex-sets">Séries</Label>
              <Input
                id="ex-sets"
                placeholder="3"
                value={sets}
                onChange={(e) => setSets(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ex-reps">Repetições</Label>
              <Input
                id="ex-reps"
                placeholder="10-12"
                value={reps}
                onChange={(e) => setReps(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ex-rest">Descanso (s)</Label>
              <Input
                id="ex-rest"
                type="number"
                min="0"
                step="5"
                placeholder="60"
                value={restSeconds}
                onChange={(e) => setRestSeconds(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ex-desc">Observações / Execução</Label>
            <Textarea
              id="ex-desc"
              rows={2}
              placeholder="Ex: Controlar a descida em 2 segundos..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ex-video">Busca de vídeo no YouTube (opcional)</Label>
            <Input
              id="ex-video"
              placeholder="Deixe vazio para usar o nome do exercício"
              value={videoSearchQuery}
              onChange={(e) => setVideoSearchQuery(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
              Salvar exercício
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
