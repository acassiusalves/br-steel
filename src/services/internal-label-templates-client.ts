import type { InternalLabelTemplate, InternalLabelTemplateInput } from '@/lib/internal-label-templates';

const ENDPOINT = '/api/operations/finished/labels';

export class InternalLabelTemplateRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function read<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    throw new InternalLabelTemplateRequestError(typeof body?.error === 'string' ? body.error : fallback, response.status);
  }
  return body as T;
}

export async function loadInternalLabelTemplates(options?: { includeArchived?: boolean; signal?: AbortSignal }) {
  const response = await fetch(ENDPOINT + (options?.includeArchived ? '?includeArchived=1' : ''), {
    cache: 'no-store', signal: options?.signal,
  });
  return (await read<{ items: InternalLabelTemplate[] }>(response, 'Não foi possível carregar os modelos. Tente novamente.')).items;
}

type TemplateRevision = Pick<InternalLabelTemplate, 'id' | 'revision'>;
export type InternalLabelTemplateChange = TemplateRevision & (
  | { action: 'update'; template: InternalLabelTemplateInput }
  | { action: 'archive' | 'default' }
);

export async function saveInternalLabelTemplate(input: InternalLabelTemplateInput, original?: TemplateRevision) {
  if (original) return changeInternalLabelTemplate({ action: 'update', id: original.id, revision: original.revision, template: input });
  const response = await fetch(ENDPOINT, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  return (await read<{ item: InternalLabelTemplate }>(response, 'Não foi possível criar o modelo. Tente novamente.')).item;
}

export async function changeInternalLabelTemplate(change: InternalLabelTemplateChange) {
  const response = await fetch(ENDPOINT, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  });
  return (await read<{ item: InternalLabelTemplate }>(response, 'Não foi possível alterar o modelo. Tente novamente.')).item;
}
