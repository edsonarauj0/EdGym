import type { AppUser } from '@/types'

/**
 * Controla o escopo individual de imagens de aparelhos e exercícios:
 * - Itens com `ownerId` pertencem exclusivamente àquele usuário (e são visíveis ao admin).
 * - Itens legados (sem `ownerId`) continuam acessíveis para usuários já cadastrados
 *   antes da separação de escopo (`!appUser.isolatedScope`), garantindo zero perda de dados.
 * - Novos usuários (`isolatedScope: true`) começam com escopo limpo e isolado.
 */
export function canAccessScopedItem(
  item: { ownerId?: string },
  appUser: AppUser | null,
  isAdmin: boolean,
): boolean {
  if (isAdmin) return true
  if (!appUser) return false
  if (item.ownerId) {
    return item.ownerId === appUser.uid
  }
  return !appUser.isolatedScope
}

export function canManageScopedItem(
  item: { ownerId?: string },
  appUser: AppUser | null,
  isAdmin: boolean,
): boolean {
  if (isAdmin) return true
  if (!appUser) return false
  return Boolean(item.ownerId && item.ownerId === appUser.uid)
}
