
// src/lib/permissions.ts

export const availableRoles = [
    { key: 'Administrador', name: 'Administrador' },
    { key: 'Vendedor', name: 'Vendedor' },
    { key: 'Operador', name: 'Operador' },
    { key: 'Produção', name: 'Produção' },
];

/**
 * Papel do chão de fábrica (líderes que entram pelo crachá no terminal da operação): só o quadro de OPs,
 * o perfil e os próprios reportes. O acesso é fixo, não muda pela tela de configurações, para que uma
 * conta de crachá nunca abra atendimento, anúncios, estoque ou insumos.
 */
export const PRODUCTION_ROLE = 'Produção';
export const FIXED_ACCESS_ROLES: readonly string[] = [PRODUCTION_ROLE];
export const pagePermissions: Record<string, string[]> = {
    '/vendas': ['Administrador', 'Vendedor'],
    '/producao': ['Administrador', 'Operador'],
    '/producao/kanban': ['Administrador', 'Operador'],
    '/producao/engenharia': ['Administrador'],
    '/producao/ops': ['Administrador', 'Operador'],
    '/producao/quadro': ['Administrador', 'Operador', 'Produção'],
    '/insumos': ['Administrador', 'Operador'],
    '/financeiro/conciliacao': ['Administrador'],
    '/financeiro/planilhas': ['Administrador'],
    '/produtos': ['Administrador', 'Operador', 'Vendedor'],
    '/estoque': ['Administrador', 'Operador', 'Vendedor'],
    '/atendimento/chat': ['Administrador', 'Operador', 'Vendedor'],
    '/anuncios-mercado-livre': ['Administrador', 'Operador', 'Vendedor'],
    '/promocoes-mercado-livre': ['Administrador', 'Vendedor'],
    '/analise-ads': ['Administrador', 'Operador', 'Vendedor'],
    '/buscar-mercado-livre': ['Administrador', 'Operador', 'Vendedor'],
    '/configuracoes': ['Administrador'],
    '/api-settings': ['Administrador'],
    '/perfil': ['Administrador', 'Vendedor', 'Operador', 'Produção'],
    '/reportes': ['Administrador'],
    '/meus-reportes': ['Administrador', 'Vendedor', 'Operador', 'Produção'],
};

/**
 * Primeira tela depois do login (chamados nº 3 e 4): a preferida do papel, se ele a abre; senão, a primeira página
 * que ele abre na ordem de `pagePermissions`; senão, o perfil. "Abre" segue `canAccessPage`
 * (`src/server/access/policy.ts`): página conhecida e ativa, e o papel na lista dela, ou Administrador. Os papéis de
 * acesso fixo usam a tabela do código, e não a das configurações.
 */
export function homePath(role: string | undefined, permissions: Record<string, string[]> = pagePermissions,
  inactivePages: readonly string[] = []): string {
  const table = role !== undefined && FIXED_ACCESS_ROLES.includes(role) ? pagePermissions : permissions;
  const opens = (href: string) => {
    const page = href.split('?')[0];
    return Object.hasOwn(pagePermissions, page) && !inactivePages.includes(page)
      && (role === 'Administrador' || (role !== undefined && (table[page]?.includes(role) ?? false)));
  };
  const preferred = role === PRODUCTION_ROLE || role === 'Operador' ? '/producao/quadro' : '/vendas?tab=dashboard';
  if (opens(preferred)) return preferred;
  return Object.keys(pagePermissions).find(page => page !== '/perfil' && opens(page)) ?? '/perfil';
}
