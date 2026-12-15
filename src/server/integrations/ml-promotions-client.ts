import 'server-only';

import { adminDb } from '@/lib/firebase-admin';
import type { PromotionAccount } from '@/lib/ml-promotions';
import { OperationError } from '@/server/operations/common';

const API_BASE = 'https://api.mercadolibre.com';
const ACCOUNTS = 'mercadoLivreAccounts';
const accountIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;

type Query = Record<string, string | number | undefined>;
type Credentials = FirebaseFirestore.DocumentData;
type MutationRequest = {
  method: 'POST' | 'PUT' | 'DELETE';
  query?: Query;
  body?: Record<string, string | number>;
};

export type PromotionSeller = {
  accountId: string;
  sellerId: string;
  get: (path: string, query?: Query, timeout?: number) => Promise<unknown>;
  mutate: (path: string, request: MutationRequest) => Promise<{ status: number; body: unknown }>;
};

export class PromotionProviderError extends Error {
  constructor(public readonly status: number | null) {
    super(status ? `Mercado Livre retornou HTTP ${status}.` : 'Mercado Livre não respondeu.');
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function sellerId(value: unknown) {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : asString(value);
  return id && /^[1-9][0-9]{0,19}$/.test(id) ? id : null;
}

function expectedSeller(accountId: string, data: Credentials) {
  const stored = [data.userId, data.sellerId]
    .filter(value => value !== undefined && value !== null && value !== '');
  const ids = [...new Set([sellerId(accountId), ...stored.map(sellerId),
    ...(!stored.length && !sellerId(accountId) ? [sellerId(data.id_conta_autenticada)] : [])].filter(Boolean))];
  return ids.length === 1 && stored.every(value => sellerId(value)) ? ids[0] : null;
}

function canRefresh(data: Credentials) {
  return Boolean(asString(data.refreshToken) && (asString(data.appId) || asString(data.clientId)) && asString(data.clientSecret));
}

function isConnected(data: Credentials) {
  return data.apiStatus !== 'invalid' && (Boolean(asString(data.accessToken)) || canRefresh(data));
}

export async function listPromotionAccounts(): Promise<PromotionAccount[]> {
  const accounts = await adminDb.collection(ACCOUNTS)
    .select('accountName', 'nickname', 'apiStatus', 'sellerId', 'userId', 'id_conta_autenticada',
      'accessToken', 'refreshToken', 'appId', 'clientId', 'clientSecret')
    .get();
  return accounts.docs.filter(doc => accountIdPattern.test(doc.id)).map(doc => {
    const data = doc.data();
    return {
      accountId: doc.id,
      name: asString(data.accountName) || asString(data.nickname) || doc.id,
      connected: Boolean(expectedSeller(doc.id, data)) && isConnected(data),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.accountId.localeCompare(b.accountId));
}

async function apiResponse(path: string, query: Query, request: RequestInit, timeout = 12_000) {
  const url = new URL(path, API_BASE);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  let response: Response;
  try {
    response = await fetch(url, {
      ...request, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new PromotionProviderError(null);
  }
  if (!response.ok) throw new PromotionProviderError(response.status);
  if (response.status === 204) return { status: response.status, body: null };

  try {
    const raw = await response.text();
    return { status: response.status, body: raw.trim() ? JSON.parse(raw) as unknown : null };
  } catch {
    throw new PromotionProviderError(null);
  }
}

async function api(path: string, query: Query, request: RequestInit, timeout?: number) {
  return (await apiResponse(path, query, request, timeout)).body;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json' };
}

function usableToken(data: Credentials) {
  const expires = asNumber(data.expiresAt);
  return expires !== null && expires > Date.now() + 60_000 ? asString(data.accessToken) : null;
}

const refreshes = new Map<string, Promise<string>>();

async function rotateToken(
  account: FirebaseFirestore.DocumentReference,
  credentials: Credentials,
  expectedId: string,
) {
  const refresh = asString(credentials.refreshToken);
  const appId = asString(credentials.appId) || asString(credentials.clientId);
  const secret = asString(credentials.clientSecret);
  if (!refresh || !appId || !secret) {
    throw new OperationError('ML_ACCOUNT_DISCONNECTED', 'Reconecte esta conta do Mercado Livre.', 409);
  }

  let oauth: Record<string, unknown>;
  try {
    oauth = asRecord(await api('/oauth/token', {}, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token', client_id: appId, client_secret: secret, refresh_token: refresh,
      }),
    }));
  } catch (cause) {
    const current = (await account.get()).data();
    const otherToken = current && expectedSeller(account.id, current) === expectedId && usableToken(current);
    if (otherToken && otherToken !== credentials.accessToken) return otherToken;
    throw cause;
  }

  const accessToken = asString(oauth.access_token);
  const refreshToken = asString(oauth.refresh_token);
  const expiresIn = asNumber(oauth.expires_in);
  if (!accessToken || !refreshToken || !expiresIn || expiresIn <= 0 || sellerId(oauth.user_id) !== expectedId) {
    throw new OperationError('ML_ACCOUNT_MISMATCH', 'A renovação não confirmou o vendedor cadastrado.', 409);
  }

  return adminDb.runTransaction(async transaction => {
    const current = (await transaction.get(account)).data();
    if (!current || !isConnected(current) || expectedSeller(account.id, current) !== expectedId) {
      throw new OperationError('ML_ACCOUNT_MISMATCH', 'A conta do Mercado Livre mudou. Reconecte esta conta.', 409);
    }
    if (current.refreshToken !== refresh) {
      const otherToken = usableToken(current);
      if (otherToken) return otherToken;
      throw new OperationError('ML_ACCOUNT_CHANGED', 'As credenciais mudaram durante a renovação. Tente novamente.', 409);
    }

    const now = Date.now();
    transaction.update(account, { accessToken, refreshToken, expiresAt: now + expiresIn * 1000, lastRefreshedAt: now });
    return accessToken;
  });
}

function refreshToken(
  account: FirebaseFirestore.DocumentReference,
  credentials: Credentials,
  expectedId: string,
) {
  const pending = refreshes.get(account.id);
  if (pending) return pending;
  const refresh = rotateToken(account, credentials, expectedId).finally(() => refreshes.delete(account.id));
  refreshes.set(account.id, refresh);
  return refresh;
}

export async function openPromotionSeller(accountId: string): Promise<PromotionSeller> {
  if (!accountIdPattern.test(accountId)) {
    throw new OperationError('ML_ACCOUNT_NOT_FOUND', 'Conta do Mercado Livre não encontrada.', 404);
  }
  const account = adminDb.collection(ACCOUNTS).doc(accountId);
  const credentials = (await account.get()).data();
  if (!credentials) throw new OperationError('ML_ACCOUNT_NOT_FOUND', 'Conta do Mercado Livre não encontrada.', 404);
  const expectedId = expectedSeller(accountId, credentials);
  if (!expectedId || !isConnected(credentials)) {
    throw new OperationError('ML_ACCOUNT_DISCONNECTED', 'Reconecte esta conta do Mercado Livre e confira o vendedor cadastrado.', 409);
  }

  let token = usableToken(credentials);
  let renewed = false;
  if (!token) {
    if (canRefresh(credentials)) {
      token = await refreshToken(account, credentials, expectedId);
      renewed = true;
    } else if (credentials.expiresAt == null) {
      token = asString(credentials.accessToken);
    }
  }
  if (!token) throw new OperationError('ML_ACCOUNT_DISCONNECTED', 'Reconecte esta conta do Mercado Livre.', 409);

  let profile: Record<string, unknown>;
  try {
    profile = asRecord(await api('/users/me', {}, { headers: authHeaders(token) }));
  } catch (error) {
    if (!(error instanceof PromotionProviderError) || error.status !== 401 || renewed || !canRefresh(credentials)) throw error;
    token = await refreshToken(account, credentials, expectedId);
    profile = asRecord(await api('/users/me', {}, { headers: authHeaders(token) }));
  }
  if (sellerId(profile.id) !== expectedId || profile.site_id !== 'MLB') {
    throw new OperationError('ML_ACCOUNT_MISMATCH', 'A conta autenticada não corresponde ao vendedor cadastrado no Mercado Livre Brasil.', 409);
  }

  const headers = authHeaders(token);
  return {
    accountId,
    sellerId: expectedId,
    get: (path, query = {}, timeout) => api(path, query, { headers }, timeout),
    mutate: (path, { method, query = {}, body }) =>
      apiResponse(path, query, {
        method,
        headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
  };
}
