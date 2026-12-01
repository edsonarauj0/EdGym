import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Dumbbell,
  LayoutDashboard,
  Calendar,
  TrendingUp,
  LogOut,
  Menu,
  X,
  Bot,
  BookOpen,
  Camera,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { Button } from '@/components/ui/button'
import { AiAssistantPanel } from '@/components/shared/AiAssistantPanel'
import { useWorkoutAiStore } from '@/stores/workoutAiStore'
import { cn } from '@/lib/utils'

const userLinks = [
  { to: '/dashboard', label: 'Início', icon: LayoutDashboard, end: true },
  { to: '/workouts', label: 'Meus Treinos', icon: Dumbbell },
  { to: '/equipment', label: 'Aparelhos (Foto IA)', icon: Camera },
  { to: '/library', label: 'Biblioteca', icon: BookOpen },
  { to: '/calendar', label: 'Calendário', icon: Calendar },
  { to: '/progress', label: 'Progresso', icon: TrendingUp },
]

export function UserLayout() {
  const { appUser, logout, isAdmin } = useAuth()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { aiOpen, openAi, closeAi } = useWorkoutAiStore()

  // Se o appUser carregar e for admin, redireciona para o painel admin
  useEffect(() => {
    if (isAdmin) {
      navigate('/admin', { replace: true })
    }
  }, [isAdmin, navigate])

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }


  return (
    <div className="min-h-screen bg-background flex">
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-20 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 w-64 bg-card border-r border-border flex flex-col transition-transform duration-300 lg:translate-x-0 lg:static lg:z-auto',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="p-6 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-gradient-to-br from-primary to-emerald-400 rounded-lg flex items-center justify-center">
              <Dumbbell className="w-5 h-5 text-primary-foreground" />
            </div>
            <div>
              <p className="font-bold text-sm">EdGym</p>
              <p className="text-xs text-muted-foreground">Meus treinos</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {userLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all',
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-md shadow-primary/20'
                    : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                )
              }
            >
              <link.icon className="w-4 h-4 shrink-0" />
              <span>{link.label}</span>
            </NavLink>
          ))}

          {/* Botão IA Personal Trainer */}
          <button
            onClick={() => { openAi(); setSidebarOpen(false) }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all mt-2 text-muted-foreground hover:text-foreground group relative overflow-hidden border border-dashed border-primary/30 hover:border-primary/60 hover:bg-primary/5"
          >
            <div className="w-4 h-4 shrink-0 relative">
              <Bot className="w-4 h-4 text-primary" />
            </div>
            <span className="flex-1 text-left">Robô Ed (IA)</span>
            <div className="w-1.5 h-1.5 bg-green-400 rounded-lg animate-pulse" />
          </button>
        </nav>

        <div className="p-4 border-t border-border">
          <div className="flex items-center gap-3 px-3 py-2 mb-2">
            <div className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center text-primary font-bold text-sm">
              {appUser?.name?.charAt(0).toUpperCase() || 'U'}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{appUser?.name || 'Usuário'}</p>
              <p className="text-xs text-muted-foreground truncate">{appUser?.email}</p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground hover:text-foreground"
            onClick={handleLogout}
          >
            <LogOut className="w-4 h-4 mr-2" />
            Sair
          </Button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden flex items-center justify-between gap-4 px-4 py-3 border-b border-border bg-card">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(!sidebarOpen)}>
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
            <div className="flex items-center gap-2">
              <Dumbbell className="w-5 h-5 text-primary" />
              <span className="font-bold text-sm">EdGym</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate('/equipment')}
              className="h-8 w-8 text-muted-foreground hover:text-primary"
              title="Meus Aparelhos (Foto IA)"
              aria-label="Meus Aparelhos (Foto IA)"
            >
              <Camera className="w-4 h-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openAi()}
              className="h-8 gap-1.5 border-primary/40 text-xs text-primary"
            >
              <Bot className="w-4 h-4" />
              Robô Ed
            </Button>
          </div>
        </header>

        <main className="flex-1 p-6 overflow-auto">
          <Outlet />
        </main>
      </div>

      <AiAssistantPanel isOpen={aiOpen} onClose={closeAi} />
    </div>
  )
}
