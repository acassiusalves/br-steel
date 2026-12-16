import { requireWebContext } from '@/server/operations/context';
import { requireWebPage, requireOperation } from '@/server/operations/common';
import { streamOrders } from '@/server/operations/order-updates';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {
    const ctx = await requireWebContext(request);
    requireWebPage(ctx, '/vendas');
    requireOperation(ctx, 'vendas:read');
    return streamOrders(request.signal);
  } catch {
    return new Response(null, { status: 403 });
  }
}
