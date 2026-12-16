import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { stockCommitments } from '@/server/operations/material-release';
import { setSupplyControl, supplyCandidates, supplyMirror } from '@/server/operations/supply-mirror';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
  return operationJson(async () => {
    const ctx = await requireWebContext(req);
    if (new URL(req.url).searchParams.get('view') === 'reservations') return stockCommitments(ctx);
    return new URL(req.url).searchParams.get('view') === 'candidates' ? supplyCandidates(ctx) : supplyMirror(ctx);
  });
}

export async function POST(req: Request) {
  return operationJson(async () => setSupplyControl(await requireWebContext(req), await readOperationBody(req)));
}
