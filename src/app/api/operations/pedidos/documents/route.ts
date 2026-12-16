import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { orderDocuments } from '@/server/operations/order-documents';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  return operationJson(async () =>
    orderDocuments(await requireWebContext(request), await readOperationBody(request)),
  );
}
