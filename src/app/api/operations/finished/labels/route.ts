import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { listTemplates, saveTemplate } from '@/server/operations/label-templates';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  return operationJson(async () =>
    listTemplates(
      await requireWebContext(request),
      new URL(request.url).searchParams.get('includeArchived') === '1',
    ),
  );
}
export async function POST(request: Request) {
  return operationJson(async () =>
    saveTemplate(await requireWebContext(request), await readOperationBody(request), true),
  );
}
export async function PATCH(request: Request) {
  return operationJson(async () =>
    saveTemplate(await requireWebContext(request), await readOperationBody(request), false),
  );
}
