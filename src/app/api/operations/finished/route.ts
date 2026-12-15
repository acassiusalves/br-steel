import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { overview, lookup, move } from '@/server/operations/finished';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(req: Request) {
  return operationJson(async () => {
    const ctx = await requireWebContext(req);
    const params = new URL(req.url).searchParams;
    return params.has('order') ? lookup(ctx, params.get('order')!) : { data: await overview(ctx, params) };
  });
}
export async function POST(req: Request) {
  return operationJson(async () => move(await requireWebContext(req), await readOperationBody(req)));
}
