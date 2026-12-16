import { notifyOrderUpdates } from '@/server/operations/order-updates';
import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { listOrders, changeOrders } from '@/server/operations/orders';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  return operationJson(async () => ({
    data: await listOrders(await requireWebContext(req), new URL(req.url).searchParams),
  }));
}
export async function POST(req: Request) {
  return operationJson(async () => {
    const changed = await changeOrders(await requireWebContext(req), await readOperationBody(req));
    notifyOrderUpdates();
    return changed;
  });
}
