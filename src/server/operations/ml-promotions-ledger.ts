import 'server-only';

import { createHash } from 'node:crypto';
import { adminDb } from '@/lib/firebase-admin';
import { promotionsSchemas, type PreviewInput, type PromotionsResult } from '@/lib/ml-promotions';
import type { Actor } from '@/server/access/types';
import { OperationError } from './common';

type Confirmation = Extract<PromotionsResult, { action: 'confirm' }>;
export type PromotionDispatch = { priorOfferIds: (string | null)[]; finalPrice: number | null; referenceId: string | null };
export type PromotionProviderEvidence = { offerId: string | null; status: number | null };
type LedgerEntry = {
  state?: string;
  message?: string;
  actor?: { userId?: string; source?: string; clientId?: string | null };
  sellerId?: string;
  input?: unknown;
  dispatch?: PromotionDispatch;
  provider?: PromotionProviderEvidence;
  dispatchedAt?: string;
  at?: string;
};
const preflightTimeout = 90_000;

function expiredPreflight(record: LedgerEntry) {
  return record.state === 'running' && !record.dispatch && record.at !== undefined
    && Date.now() - Date.parse(record.at) > preflightTimeout;
}

function result(reference: string, outcome: Confirmation['outcome'], message: string): Confirmation {
  return { action: 'confirm', outcome, message, reference };
}

function existingResult(reference: string, record: LedgerEntry): Confirmation {
  if (record.state === 'verified' || record.state === 'rejected') {
    return result(reference, record.state, record.message ?? 'Operação já registrada.');
  }
  return result(reference, 'pending', record.message ?? 'Operação já registrada. Confira a referência e atualize a oferta.');
}

function auditReference(reference: string) {
  return adminDb.collection('mlPromotionOperations').doc(reference);
}

export async function readPromotionAudit(actor: Actor, reference: string) {
  const data = (await auditReference(reference).get()).data() as LedgerEntry | undefined;
  if (!data || data.actor?.userId !== actor.userId || data.actor.source !== actor.source ||
      data.actor.clientId !== (actor.clientId ?? null)) {
    throw new OperationError('ML_OPERATION_NOT_FOUND', 'Operação não encontrada para este acesso.', 404);
  }

  const input = promotionsSchemas.preview.safeParse(data.input);
  return {
    current: existingResult(reference, data),
    input: input.success ? input.data : null,
    sellerId: data.sellerId,
    dispatch: data.dispatch,
    provider: data.provider,
    running: data.state === 'running' && !expiredPreflight(data) &&
      (!data.dispatchedAt || Date.now() - Date.parse(data.dispatchedAt) < 45_000),
    expiredPreflight: expiredPreflight(data),
  };
}

export function promotionLedger(actor: Actor, sellerId: string, input: PreviewInput, reference: string) {
  const operation = auditReference(reference);
  const lockKey = createHash('sha256').update(JSON.stringify([
    sellerId, input.type, input.type === 'LIGHTNING' ? null : input.promotionId, input.itemId,
  ])).digest('hex');
  const lock = adminDb.collection('mlPromotionLocks').doc(lockKey);

  return {
    async begin(): Promise<Confirmation | null> {
      return adminDb.runTransaction(async tx => {
        const [previous, held] = await Promise.all([tx.get(operation), tx.get(lock)]);
        if (previous.exists) return existingResult(reference, previous.data() as LedgerEntry);
        if (held.exists) {
          throw new OperationError('ML_OFFER_LOCKED', 'Já existe uma operação em andamento ou em conferência para este anúncio nesta campanha.', 409);
        }

        const now = new Date().toISOString();
        const auditInput = { ...input };
        delete auditInput.unitCost;
        tx.create(lock, { reference, at: now });
        tx.create(operation, {
          reference, at: now, state: 'running',
          actor: { userId: actor.userId, source: actor.source, clientId: actor.clientId ?? null },
          sellerId, input: auditInput,
        });
        return null;
      });
    },
    async dispatched(dispatch: PromotionDispatch) {
      await adminDb.runTransaction(async tx => {
        const [held, previous] = await Promise.all([tx.get(lock), tx.get(operation)]);
        const record = previous.data() as LedgerEntry | undefined;
        if (!held.exists || held.get('reference') !== reference || record?.state !== 'running' ||
            record.dispatch || expiredPreflight(record)) {
          throw new OperationError('ML_PREFLIGHT_EXPIRED', 'A conferência da oferta expirou antes do envio. Gere uma nova prévia.', 409);
        }
        tx.update(operation, { dispatch, dispatchedAt: new Date().toISOString() });
      });
    },
    async cancelExpiredPreflight() {
      return adminDb.runTransaction(async tx => {
        const [held, previous] = await Promise.all([tx.get(lock), tx.get(operation)]);
        const record = previous.data() as LedgerEntry | undefined;
        if (!record) throw new OperationError('ML_OPERATION_NOT_FOUND', 'Operação não encontrada para este acesso.', 404);
        if (!held.exists || held.get('reference') !== reference || !expiredPreflight(record)) {
          return existingResult(reference, record);
        }
        const message = 'A conferência da oferta expirou antes do envio. Gere uma nova prévia.';
        tx.update(operation, { state: 'rejected', message, updatedAt: new Date().toISOString() });
        tx.delete(lock);
        return result(reference, 'rejected', message);
      });
    },
    async received(provider: PromotionProviderEvidence) {
      await operation.update({ provider, receivedAt: new Date().toISOString() });
    },
    async finish(outcome: Confirmation['outcome'], message: string): Promise<Confirmation> {
      return adminDb.runTransaction(async tx => {
        const [held, previous] = await Promise.all([tx.get(lock), tx.get(operation)]);
        const record = previous.data() as LedgerEntry | undefined;
        if (record?.state === 'verified' || record?.state === 'rejected') return existingResult(reference, record);
        if (!held.exists || held.get('reference') !== reference || !record) {
          throw new OperationError('ML_AUDIT_LOCK_LOST', 'Não foi possível concluir o registro da operação.', 500);
        }
        tx.update(operation, { state: outcome, message, updatedAt: new Date().toISOString() });
        // Uma resposta inconclusiva mantém o bloqueio até a leitura confirmar a alteração.
        if (outcome !== 'pending') tx.delete(lock);
        return result(reference, outcome, message);
      });
    },
  };
}
