import 'server-only';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { adminDb } from '@/lib/firebase-admin';
import { internalLabelTemplateInputSchema, type InternalLabelTemplate } from '@/lib/internal-label-templates';
import type { AccessContext } from '@/server/access/types';
import { OperationError, requireWebPage, requireOperation } from './common';
import { requireCoreWritesEnabled } from './maintenance';

// Configuração compartilhada, separada dos movimentos de saldo.
const templates = () => adminDb.collection('appSettings').doc('inventoryLabels').collection('templates');
function authorize(ctx: AccessContext, manage: boolean) {
  requireWebPage(ctx, '/estoque');
  requireOperation(ctx, 'estoque:read');
  if (ctx.actor.role !== 'Administrador' && (manage || ctx.actor.role !== 'Operador'))
    throw new OperationError('FORBIDDEN', 'Sem permissão para gerenciar modelos de etiquetas.', 403);
}
const revision = { id: z.string().uuid(), revision: z.number().int().positive() };
const changeSchema = z.discriminatedUnion('action', [
  z.object({ ...revision, action: z.literal('update'), template: internalLabelTemplateInputSchema }).strict(),
  z.object({ ...revision, action: z.literal('archive') }).strict(),
  z.object({ ...revision, action: z.literal('default') }).strict(),
]);
export async function listTemplates(ctx: AccessContext, includeArchived: boolean) {
  authorize(ctx, includeArchived);
  const collection = templates();
  const snapshot = await (includeArchived ? collection : collection.where('archivedAt', '==', null)).get();
  const items = snapshot.docs
    .map((d) => d.data() as InternalLabelTemplate)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { items };
}
export async function saveTemplate(ctx: AccessContext, body: unknown, create: boolean) {
  authorize(ctx, true);
  await requireCoreWritesEnabled();
  const collection = templates();
  const change = create ? null : changeSchema.parse(body);
  const draft = create ? internalLabelTemplateInputSchema.parse(body) : null;
  const ref = collection.doc(change?.id ?? randomUUID());
  return adminDb.runTransaction(async (tx) => {
    const now = new Date().toISOString();
    if (draft) {
      const item: InternalLabelTemplate = {
        ...draft,
        id: ref.id,
        updatedAt: now,
        archivedAt: null,
        isDefault: false,
        revision: 1,
      };
      tx.create(ref, item);
      return { item };
    }
    const existing = (await tx.get(ref)).data() as InternalLabelTemplate | undefined;
    if (!existing || existing.archivedAt || !change)
      throw new OperationError('NOT_FOUND', 'Modelo indisponível. Atualize a lista.', 404);
    if (change.revision !== existing.revision)
      throw new OperationError('STALE', 'O modelo mudou. Recarregue antes de editar.', 409);
    const item = { ...existing, revision: existing.revision + 1, updatedAt: now };
    if (change.action === 'update') Object.assign(item, change.template);
    if (change.action === 'archive') {
      item.archivedAt = now;
      item.isDefault = false;
    }
    if (change.action === 'default') {
      // O mesmo documento serializa duas escolhas de padrão simultâneas.
      const anchor = collection.parent!;
      const previous = (await tx.get(anchor)).get('defaultId');
      if (previous && previous !== ref.id) {
        const previousRef = collection.doc(previous);
        const before = await tx.get(previousRef);
        if (before.exists && before.get('isDefault'))
          tx.update(previousRef, { isDefault: false, updatedAt: now, revision: before.get('revision') + 1 });
      }
      tx.set(anchor, { defaultId: ref.id }, { merge: true });
      item.isDefault = true;
    }
    if (change.action === 'archive' && existing.isDefault)
      tx.set(collection.parent!, { defaultId: null }, { merge: true });
    tx.set(ref, item);
    return { item };
  });
}
