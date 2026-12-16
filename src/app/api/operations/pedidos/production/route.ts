import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { createDemandOrder } from '@/server/operations/orders';
import { notifyOrderUpdates } from '@/server/operations/order-updates';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  return operationJson(async () => {
    const result = await createDemandOrder(
      await requireWebContext(request),
      await readOperationBody(request),
    );
    notifyOrderUpdates();
    return result;
  });
}
