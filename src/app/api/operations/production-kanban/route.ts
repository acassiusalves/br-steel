import { z } from 'zod';
import type { AccessContext } from '@/server/access/types';
import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { createServerTimer } from '@/server/operations/server-timing';
import { productionKanban as k } from '@/server/operations/production-kanban';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * O Kanban faz várias consultas em sequência ao PostgreSQL, que fica em São Paulo (sa-east-1). Rodar a função na
 * mesma região corta a viagem de cada consulta (chamado nº 6). A sessão ainda vem do Firestore nos EUA, numa leitura só.
 */
export const preferredRegion = 'gru1';

const body = z.object({ action: z.enum(['move', 'start', 'finish', 'pause', 'close', 'priority']), data: z.unknown() }).strict();
type Action = z.infer<typeof body>['action'];

function run(ctx: AccessContext, action: Action, data: unknown) {
  switch (action) {
    case 'move': return k.move(ctx, data);
    case 'start': return k.start(ctx, data);
    case 'finish': return k.finish(ctx, data);
    case 'pause': return k.pause(ctx, data);
    case 'close': return k.close(ctx, data);
    case 'priority': return k.priority(ctx, data);
  }
}

/** Uma linha por requisição, sem dados pessoais, para comparar o tempo antes e depois das correções do chamado nº 6. */
function logTiming(action: string, response: Response) {
  console.info(`[kanban] ${action} ${response.status} ${response.headers.get('server-timing') ?? ''}`);
}

export async function GET(request: Request) {
  const timer = createServerTimer();
  const response = await operationJson(async () => {
    const ctx = await timer.measure('auth', () => requireWebContext(request));
    return timer.measure('op', () => k.board(ctx));
  }, timer);
  logTiming('board', response);
  return response;
}

export async function POST(request: Request) {
  const timer = createServerTimer();
  let action = 'invalid';
  const response = await operationJson(async () => {
    const ctx = await timer.measure('auth', () => requireWebContext(request));
    const input = body.parse(await readOperationBody(request));
    action = input.action;
    return timer.measure('op', () => run(ctx, input.action, input.data));
  }, timer);
  logTiming(action, response);
  return response;
}
