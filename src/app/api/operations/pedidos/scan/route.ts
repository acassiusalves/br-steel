import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { scanOrders } from '@/server/operations/order-scan';
import { z } from 'zod';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  return operationJson(async () => {
    const ctx = await requireWebContext(request);
    const { reference } = z
      .object({ reference: z.string().max(1024) })
      .strict()
      .parse(await readOperationBody(request));
    return scanOrders(ctx, reference);
  });
}
