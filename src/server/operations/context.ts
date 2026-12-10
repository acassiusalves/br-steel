import 'server-only';
import { cookies } from 'next/headers';
import { AUTH_COOKIE_NAME, getSessionFromToken, loadAppAccessSettings, sessionTokenFromRequest, verifySessionToken } from '@/lib/server-auth';
import { mcpCapabilities } from '@/lib/mcp-capabilities';
import type { AccessContext } from '@/server/access/types';
import { OperationError } from './common';
export async function requireWebContext(request?: Request): Promise<AccessContext> {
  const token = request ? sessionTokenFromRequest(request) : (await cookies()).get(AUTH_COOKIE_NAME)?.value ?? null;
  // A assinatura é conferida antes de qualquer leitura: pedido sem sessão válida não custa leitura no Firestore.
  if (!verifySessionToken(token)) throw new OperationError('UNAUTHORIZED', 'Sessão expirada. Faça login novamente.', 401);
  // Sessão e configurações de acesso moram no Firestore, nos EUA: as duas leituras saem juntas (chamado nº 6).
  const [session, settings] = await Promise.all([getSessionFromToken(token), loadAppAccessSettings()]);
  if (!session) throw new OperationError('UNAUTHORIZED', 'Sessão expirada. Faça login novamente.', 401);
  if (session.user.mustChangePassword) throw new OperationError('PASSWORD_CHANGE_REQUIRED', 'Cadastre uma senha pessoal para continuar.', 403);
  return { ...settings, actor: { userId: session.user.id, role: session.user.role, source: 'web', name: session.user.name, email: session.user.email },
    active: session.user.active !== false, mustChangePassword: session.user.mustChangePassword, capabilities: mcpCapabilities.map(item => item.key) };
}
