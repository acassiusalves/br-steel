import 'server-only';
import type { AccessContext } from '@/server/access/types';
import { productionCosts } from '@/server/persistence/postgres-production-costs';
import { dateRangeSchema, OperationError, requireOperation, requireWebPage, result } from './common';
import { ORDERS_PAGE } from './production-orders';

export async function readProductionCosts(ctx: AccessContext, params: URLSearchParams) {
  requireWebPage(ctx, ORDERS_PAGE);
  requireOperation(ctx, 'producao:read', ORDERS_PAGE);
  if (ctx.actor.role !== 'Administrador') {
    throw new OperationError('FORBIDDEN', 'Somente administradores podem consultar os custos de produção.', 403);
  }
  const range = dateRangeSchema.parse({ from: params.get('from'), to: params.get('to') });
  return result(await productionCosts.completed(range.from, range.to), 'postgres');
}
