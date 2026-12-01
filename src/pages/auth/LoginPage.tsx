import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Dumbbell, Eye, EyeOff, Loader2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { parseWeightInput } from '@/lib/sessions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const GOALS = [
  'Hipertrofia',
  'Emagrecimento',
  'Condicionamento',
  'Força',
  'Saúde geral',
]

const EXPERIENCE_LEVELS = ['Iniciante', 'Intermediário', 'Avançado']

function getRegisterErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Este email já está cadastrado. Tente fazer login.'
    case 'auth/invalid-email':
      return 'Informe um email válido.'
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.'
    case 'auth/operation-not-allowed':
      return 'O cadastro com email e senha não está habilitado no Firebase.'
    default:
      return 'Não foi possível criar sua conta agora. Tente novamente.'
  }
}

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Modal de cadastro
  const [signupOpen, setSignupOpen] = useState(false)
  const [signupLoading, setSignupLoading] = useState(false)
  const [signupError, setSignupError] = useState('')
  const [showSignupPassword, setShowSignupPassword] = useState(false)
  const [signupForm, setSignupForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    goal: 'Hipertrofia',
    experienceLevel: 'Iniciante',
    initialWeightKg: '',
  })

  const { login, register, currentUser, appUser, isAdmin, loading: authLoading } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (!authLoading && currentUser && appUser) {
      navigate(isAdmin ? '/admin' : '/dashboard', { replace: true })
    }
  }, [authLoading, currentUser, appUser, isAdmin, navigate])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const profile = await login(email, password)
      navigate(profile?.role === 'admin' ? '/admin' : '/dashboard', { replace: true })
    } catch {
      setError('Email ou senha incorretos. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    setSignupError('')

    if (signupForm.name.trim().length < 2) {
      setSignupError('Informe seu nome completo.')
      return
    }
    if (signupForm.password.length < 6) {
      setSignupError('A senha deve ter pelo menos 6 caracteres.')
      return
    }
    if (signupForm.password !== signupForm.confirmPassword) {
      setSignupError('As senhas não coincidem.')
      return
    }

    const parsedWeight = parseWeightInput(signupForm.initialWeightKg)

    setSignupLoading(true)
    try {
      await register({
        name: signupForm.name.trim(),
        email: signupForm.email.trim(),
        password: signupForm.password,
        goal: signupForm.goal,
        experienceLevel: signupForm.experienceLevel,
        ...(parsedWeight != null && parsedWeight > 0 ? { initialWeightKg: parsedWeight } : {}),
      })
      toast.success(`Bem-vindo(a) ao EdGym, ${signupForm.name.trim().split(' ')[0]}! 💪`)
      setSignupOpen(false)
      navigate('/dashboard', { replace: true })
    } catch (err) {
      console.error('[Signup] Erro ao criar conta:', err)
      setSignupError(getRegisterErrorMessage(err))
    } finally {
      setSignupLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 relative overflow-hidden">
      {/* Animated gradient background */}
      <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-background to-emerald-900/10" />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/5 rounded-lg blur-3xl animate-pulse" />
      <div className="absolute bottom-1/4 right-1/4 w-64 h-64 bg-emerald-500/5 rounded-lg blur-3xl animate-pulse delay-1000" />

      <div className="relative w-full max-w-md">
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 bg-gradient-to-br from-primary to-emerald-400 rounded-lg flex items-center justify-center mb-4 shadow-lg shadow-primary/25">
            <Dumbbell className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-3xl font-bold text-foreground tracking-tight">EdGym</h1>
          <p className="text-muted-foreground mt-1">Seu progresso, sua evolução</p>
        </div>

        <Card className="border-border/50 bg-card/50 backdrop-blur-sm shadow-2xl">
          <CardHeader className="space-y-1">
            <CardTitle className="text-2xl font-bold">Entrar</CardTitle>
            <CardDescription>
              Acesse sua conta para ver e registrar seus treinos
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="seu@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Senha</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <Button
                type="submit"
                className="w-full font-semibold"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Entrando...
                  </>
                ) : (
                  'Entrar'
                )}
              </Button>
            </form>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border/60" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">ou</span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="w-full font-medium"
              onClick={() => {
                setSignupError('')
                setSignupOpen(true)
              }}
            >
              <UserPlus className="w-4 h-4 mr-1.5" />
              Criar minha conta grátis
            </Button>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground mt-6">
          Cadastre-se em segundos e monte seus treinos com apoio da IA.
        </p>
      </div>

      {/* Modal de Inscrição */}
      <Dialog
        open={signupOpen}
        onOpenChange={(open) => {
          if (!signupLoading) setSignupOpen(open)
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto p-6 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
              <UserPlus className="w-5 h-5 text-primary" />
              Criar conta no EdGym
            </DialogTitle>
            <DialogDescription>
              Preencha suas informações para criar seu espaço de treinos e começar agora mesmo.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSignup} className="space-y-4 mt-2">
            <div className="space-y-2">
              <Label htmlFor="signup-name">Nome completo *</Label>
              <Input
                id="signup-name"
                placeholder="Ex: Edson Alves"
                value={signupForm.name}
                onChange={(e) => setSignupForm({ ...signupForm, name: e.target.value })}
                required
                autoComplete="name"
                disabled={signupLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="signup-email">Email *</Label>
              <Input
                id="signup-email"
                type="email"
                placeholder="seu@email.com"
                value={signupForm.email}
                onChange={(e) => setSignupForm({ ...signupForm, email: e.target.value })}
                required
                autoComplete="email"
                disabled={signupLoading}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="signup-password">Senha * (mín. 6)</Label>
                <div className="relative">
                  <Input
                    id="signup-password"
                    type={showSignupPassword ? 'text' : 'password'}
                    placeholder="••••••"
                    value={signupForm.password}
                    onChange={(e) => setSignupForm({ ...signupForm, password: e.target.value })}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="pr-10"
                    disabled={signupLoading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword(!showSignupPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="signup-confirm">Confirmar senha *</Label>
                <Input
                  id="signup-confirm"
                  type={showSignupPassword ? 'text' : 'password'}
                  placeholder="••••••"
                  value={signupForm.confirmPassword}
                  onChange={(e) => setSignupForm({ ...signupForm, confirmPassword: e.target.value })}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  disabled={signupLoading}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Objetivo principal</Label>
              <div className="flex flex-wrap gap-1.5">
                {GOALS.map((goal) => {
                  const active = signupForm.goal === goal
                  return (
                    <button
                      key={goal}
                      type="button"
                      disabled={signupLoading}
                      onClick={() => setSignupForm({ ...signupForm, goal })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground hover:border-primary/40'
                      }`}
                    >
                      {goal}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Nível de experiência</Label>
                <div className="flex flex-wrap gap-1.5">
                  {EXPERIENCE_LEVELS.map((level) => {
                    const active = signupForm.experienceLevel === level
                    return (
                      <button
                        key={level}
                        type="button"
                        disabled={signupLoading}
                        onClick={() => setSignupForm({ ...signupForm, experienceLevel: level })}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground hover:border-primary/40'
                        }`}
                      >
                        {level}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="signup-weight">Peso atual em kg (opcional)</Label>
                <Input
                  id="signup-weight"
                  type="text"
                  inputMode="decimal"
                  placeholder="Ex: 75,5"
                  value={signupForm.initialWeightKg}
                  onChange={(e) =>
                    setSignupForm({
                      ...signupForm,
                      initialWeightKg: e.target.value.replace(/[^0-9.,]/g, ''),
                    })
                  }
                  disabled={signupLoading}
                />
              </div>
            </div>

            {signupError && (
              <div className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">
                {signupError}
              </div>
            )}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSignupOpen(false)}
                disabled={signupLoading}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={signupLoading} className="font-semibold">
                {signupLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                    Criando conta...
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4 mr-1.5" />
                    Criar conta e entrar
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
