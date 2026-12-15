import { promotionsSchema } from '@/lib/ml-promotions';
import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { mlPromotions } from '@/server/operations/ml-promotions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export function POST(request: Request) {
  return operationJson(async () => {
    const input = promotionsSchema.parse(await readOperationBody(request));
    const context = await requireWebContext(request);
    return { data: await mlPromotions({ ...context, refreshForWrite: () => requireWebContext(request) }, input) };
  });
}
