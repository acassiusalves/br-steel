'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PromotionsResult } from '@/lib/ml-promotions';
import { errorText, requestPromotion } from './promotion-display';

export type PromotionStatusResult = Extract<PromotionsResult, { action: 'confirm' | 'status' }>;

export function PromotionResultAlert({ result }: { result: PromotionStatusResult }) {
  const Icon = result.outcome === 'verified' ? CheckCircle2 : AlertCircle;
  const title = result.outcome === 'verified' ? 'Alteração verificada no Mercado Livre'
    : result.outcome === 'pending' ? 'Aguardando verificação no Mercado Livre' : 'Operação recusada';

  return (
    <Alert variant={result.outcome === 'rejected' ? 'destructive' : 'default'}>
      <Icon aria-hidden="true" className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{result.message}<span className="mt-1 block break-all text-xs">Referência {result.reference}</span></AlertDescription>
    </Alert>
  );
}

export function PromotionStatusLookup() {
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState<PromotionStatusResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reference.trim() || request.current) return;
    const read = new AbortController();
    request.current = read;
    setLoading(true);
    setError(null);
    try {
      const result = await requestPromotion<'status'>({ action: 'status', reference: reference.trim() }, read.signal);
      if (!read.signal.aborted) setStatus(result);
    } catch (failure) {
      if (!read.signal.aborted) setError(errorText(failure));
    } finally {
      request.current = null;
      if (!read.signal.aborted) setLoading(false);
    }
  }

  return (
    <details className="rounded-lg border bg-background px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Consultar operação por referência</summary>
      <form className="mt-3 flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(event) => void lookup(event)}>
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="promotion-reference">Referência da confirmação</Label>
          <Input id="promotion-reference" placeholder="Cole a referência completa" value={reference} disabled={loading} onChange={(event) => {
            setReference(event.target.value);
            setStatus(null);
            setError(null);
          }} />
        </div>
        <Button type="submit" variant="outline" disabled={loading || !reference.trim()}>
          {loading && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? 'Consultando…' : 'Conferir resultado'}
        </Button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {status && <div className="mt-3"><PromotionResultAlert result={status} /></div>}
    </details>
  );
}
