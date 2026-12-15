'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Calculator, Loader2, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  pricing, promotionTypeLabel, promotionsSchemas, requiresPrice, requiresStock,
  type Campaign, type Opportunity, type PromotionAccount, type PromotionOperation, type PromotionPreview,
} from '@/lib/ml-promotions';
import { PromotionResultAlert, type PromotionStatusResult } from './PromotionStatus';
import { dateTime, errorText, money, operationNames, parseAmount, percent, requestPromotion, statusLabel } from './promotion-display';

export default function PromotionPreviewDialog({ account, campaign, item, canCheckStatus, initialCost, simulationOnly = false, onlyOperation, stockLimit, returnFocusTo, fallbackFocusId, onClose }: {
  account: PromotionAccount;
  campaign: Campaign;
  item: Opportunity;
  canCheckStatus: boolean;
  initialCost?: number;
  simulationOnly?: boolean;
  onlyOperation?: PromotionOperation;
  stockLimit?: number;
  returnFocusTo?: HTMLButtonElement | null;
  fallbackFocusId?: string;
  onClose: (refresh: boolean) => void;
}) {
  const actions = onlyOperation ? item.actions.filter(action => action === onlyOperation) : item.actions;
  const [operation, setOperation] = useState<PromotionOperation | null>(actions[0] ?? null);
  const initialPrice = pricing(item).price;
  const [price, setPrice] = useState(initialPrice === null ? '' : initialPrice.toFixed(2).replace('.', ','));
  const [stock, setStock] = useState('');
  const [cost, setCost] = useState(() => initialCost !== undefined && Number.isFinite(initialCost) && initialCost > 0
    ? initialCost.toFixed(2).replace('.', ',') : '');
  const [preview, setPreview] = useState<PromotionPreview | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PromotionStatusResult | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'confirm' | 'status' | null>(null);
  const [expired, setExpired] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);
  const statusRequest = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previewRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => {
    previewRequest.current?.abort();
    statusRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (!preview) return;
    const timeout = window.setTimeout(() => setExpired(true), Math.max(0, new Date(preview.expiresAt).getTime() - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [preview]);

  useEffect(() => {
    if (result || uncertain) resultRef.current?.focus();
    else if (preview) previewRef.current?.focus();
  }, [preview, result, uncertain]);

  const editPrice = operation !== null && operation !== 'remove' && requiresPrice(campaign.type);
  const editStock = operation === 'join' && requiresStock(campaign.type);
  const maxStock = Math.min(stockLimit ?? 999_999, 999_999);
  const proposedPrice = editPrice ? parseAmount(price) : null;
  const parsedCost = parseAmount(cost);
  const validCost = !cost.trim() || (parsedCost !== null && parsedCost > 0 && parsedCost <= 99_999_999);
  const estimatedPrice = operation === 'remove' ? null : preview ? preview.finalPrice : editPrice ? proposedPrice : undefined;
  const economics = pricing(preview?.item ?? item, estimatedPrice, validCost ? parsedCost : null);
  const completed = result !== null || uncertain;
  const close = () => { if (!submitting.current) onClose(uncertain || result?.outcome === 'verified' || result?.outcome === 'pending'); };

  function invalidate() {
    previewRequest.current?.abort();
    setBusy(null);
    setPreview(null);
    setConfirmation('');
    setExpired(false);
    setError(null);
  }

  async function makePreview() {
    if (!operation || previewRequest.current || completed) return;
    setError(null);
    if (!validCost) {
      setError('Informe um custo total unitário positivo, com até duas casas decimais.');
      return;
    }
    if (editPrice && (proposedPrice === null || proposedPrice <= 0 || proposedPrice > 99_999_999)) {
      setError('Informe um preço promocional positivo, com até duas casas decimais.');
      return;
    }
    if (editStock && (!/^\d+$/.test(stock) || Number(stock) < 1 || Number(stock) > maxStock)) {
      setError('Informe uma quantidade inteira entre 1 e ' + maxStock.toLocaleString('pt-BR') + ' unidades.');
      return;
    }

    const input = promotionsSchemas.preview.safeParse({
      action: 'preview', accountId: account.accountId, promotionId: campaign.promotionId, type: campaign.type,
      itemId: item.itemId, offerId: item.offerId ?? undefined, operation,
      price: editPrice ? proposedPrice ?? undefined : undefined,
      stock: editStock ? Number(stock) : undefined,
      unitCost: parsedCost ?? undefined,
      ...(simulationOnly ? { simulationOnly: true } : {}),
    });
    if (!input.success) {
      setError('Confira a identificação da campanha e os campos de preço, estoque e custo.');
      return;
    }

    invalidate();
    const request = new AbortController();
    previewRequest.current = request;
    setBusy('preview');
    try {
      const fresh = await requestPromotion<'preview'>(input.data, request.signal);
      if (!request.signal.aborted) setPreview(fresh);
    } catch (failure) {
      if (!request.signal.aborted) setError(errorText(failure));
    } finally {
      if (previewRequest.current === request) {
        previewRequest.current = null;
        setBusy(null);
      }
    }
  }

  async function confirm() {
    if (simulationOnly || !preview?.token || expired || !(Date.now() < Date.parse(preview.expiresAt))
      || confirmation !== preview.confirmation || submitting.current || completed) return;

    submitting.current = true;
    setBusy('confirm');
    setError(null);
    try {
      const response = await requestPromotion<'confirm'>({ action: 'confirm', token: preview.token, confirmation });
      setResult(response);
    } catch (failure) {
      setError(errorText(failure));
      setUncertain(true);
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  }

  async function checkStatus() {
    const reference = result?.reference ?? (uncertain ? preview?.reference : null);
    if (!canCheckStatus || !reference || statusRequest.current) return;
    const read = new AbortController();
    statusRequest.current = read;
    setBusy('status');
    setError(null);
    try {
      const response = await requestPromotion<'status'>({ action: 'status', reference }, read.signal);
      if (!read.signal.aborted) {
        setResult(response);
        setUncertain(false);
      }
    } catch (failure) {
      if (!read.signal.aborted) setError(errorText(failure));
    } finally {
      statusRequest.current = null;
      if (!read.signal.aborted) setBusy(null);
    }
  }

  const displayed = preview?.item ?? item;
  const displayedCampaign = preview?.campaign ?? campaign;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto rounded-lg p-4 [--primary:218_72%_50%] [--primary-foreground:0_0%_100%] [--ring:218_72%_50%] sm:p-6 dark:[--primary:216_94%_71%] dark:[--primary-foreground:222_47%_11%] dark:[--ring:216_94%_71%]"
        onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus(); }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const fallback = (fallbackFocusId ? document.getElementById(fallbackFocusId) : null)
            ?? document.getElementById('promotion-search') ?? document.getElementById('promotion-account');
          const target = returnFocusTo?.isConnected && !returnFocusTo.disabled ? returnFocusTo : fallback;
          target?.focus();
        }}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">Condições da promoção</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{account.name} ({account.accountId}) · {displayedCampaign.name} ({displayedCampaign.promotionId}) · {promotionTypeLabel(displayedCampaign.type)}</DialogDescription>
        </DialogHeader>

        {result && <div ref={resultRef} tabIndex={-1} className="outline-none"><PromotionResultAlert result={result} /></div>}

        <div className="rounded-lg border bg-muted/30 p-3">
          {completed && <p className="mb-3 text-sm font-medium text-muted-foreground">Resumo da prévia antes do envio</p>}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words font-semibold leading-snug">{displayed.title || displayed.itemId}</p>
              <p className="mt-1 break-all text-xs text-muted-foreground">{displayed.itemId}{displayed.sku ? ` · SKU ${displayed.sku}` : ''}{displayed.offerId ? ` · Oferta ${displayed.offerId}` : ''}</p>
            </div>
            <div className="flex flex-wrap gap-1">
              <Badge variant="outline">{statusLabel(displayed.status)}</Badge>
              {displayed.listingStatus === 'paused' && <Badge variant="outline">Anúncio pausado</Badge>}
            </div>
          </div>
          <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            <Detail name="Preço de referência" value={money(displayed.originalPrice)} />
            <Detail name={displayed.status === 'candidate' ? 'Preço proposto' : 'Preço da oferta'} value={money(pricing(displayed).price)} />
            {(displayed.minPrice !== null || displayed.maxPrice !== null) && <Detail name="Faixa de preço" value={`${money(displayed.minPrice)} a ${money(displayed.maxPrice)}`} />}
            {(displayed.minStock !== null || displayed.maxStock !== null) && <Detail name="Faixa de estoque da oferta" value={`${displayed.minStock ?? '—'} a ${displayed.maxStock ?? '—'} un.`} />}
            {displayed.stock !== null && <Detail name="Estoque disponível do anúncio" value={`${displayed.stock} un.`} />}
            {displayed.reservedStock != null && <Detail name="Reservado na campanha" value={`${displayed.reservedStock} un.`} />}
            {displayed.remainingStock != null && <Detail name="Saldo na campanha" value={`${displayed.remainingStock} un.`} />}
            <Detail name={displayed.meliFromCampaign ? 'Aporte do ML na campanha' : 'Aporte do ML na oferta'} value={percent(displayed.meliPercentage)} />
            <Detail name={displayed.sellerFromCampaign ? 'Parcela do vendedor na campanha' : 'Parcela do vendedor na oferta'} value={percent(displayed.sellerPercentage)} />
            <Detail name="Início" value={dateTime(displayed.start ?? displayedCampaign.start)} />
            <Detail name="Término" value={dateTime(displayed.end ?? displayedCampaign.end)} />
            {displayedCampaign.deadline && <Detail name="Prazo de adesão" value={dateTime(displayedCampaign.deadline)} />}
            {displayed.boosted && <Detail name="Preço ao comprador com desconto extra do ML" value={money(displayed.boostedPrice ?? null)} />}
          </dl>
        </div>

        {displayed.blockedReason && (
          <Alert><AlertCircle aria-hidden="true" className="h-4 w-4" /><AlertTitle>Restrição da oferta</AlertTitle><AlertDescription>{displayed.blockedReason}</AlertDescription></Alert>
        )}

        {operation === 'remove' && !completed && (
          <Alert><AlertCircle aria-hidden="true" className="h-4 w-4" /><AlertTitle>Retirada da promoção</AlertTitle>
            <AlertDescription>Ao confirmar, esta oferta deixa de participar da campanha. Confira as demais ofertas do anúncio no Mercado Livre para saber quais preços continuam válidos.</AlertDescription>
          </Alert>
        )}

        {actions.length > 0 && !completed && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="promotion-operation">Operação</Label>
              <Select value={operation ?? undefined} disabled={busy !== null} onValueChange={(value: PromotionOperation) => { setOperation(value); invalidate(); }}>
                <SelectTrigger id="promotion-operation"><SelectValue /></SelectTrigger>
                <SelectContent>{actions.map((action) => <SelectItem key={action} value={action}>{operationNames[action]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {editPrice && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-price">Preço promocional (R$)</Label>
                <Input id="promotion-price" inputMode="decimal" placeholder="0,00" value={price} disabled={busy !== null} onChange={(event) => { setPrice(event.target.value); invalidate(); }} />
              </div>
            )}
            {editStock && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-stock">Estoque para a promoção (un.)</Label>
                <Input id="promotion-stock" inputMode="numeric" placeholder="0" value={stock} disabled={busy !== null}
                  aria-describedby={stockLimit !== undefined ? 'promotion-stock-limit' : undefined}
                  onChange={(event) => { setStock(event.target.value); invalidate(); }} />
                {stockLimit !== undefined && <p id="promotion-stock-limit" className="text-xs text-muted-foreground">Simule até {maxStock.toLocaleString('pt-BR')} unidades neste cenário.</p>}
              </div>
            )}
          </div>
        )}

        {operation !== 'remove' && !completed && (
          <section className="rounded-lg border border-blue-200 bg-[#eef4ff] p-3 dark:border-blue-900 dark:bg-[#172840]" aria-labelledby="promotion-simulation-title">
            <h3 id="promotion-simulation-title" className="flex items-center gap-2 text-sm font-semibold"><Calculator aria-hidden="true" className="h-4 w-4 text-primary" /> Simulação por unidade</h3>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="promotion-cost">Custo total unitário (R$)</Label>
                <Input id="promotion-cost" inputMode="decimal" placeholder="Ex. 25,90" value={cost} aria-invalid={!validCost} disabled={busy !== null} onChange={(event) => { setCost(event.target.value); invalidate(); }} />
              </div>
              <dl aria-live="polite" className="grid grid-cols-2 gap-3 sm:items-end">
                <Detail name="Contribuição estimada" value={money(economics.contribution)} />
                <Detail name="Margem estimada" value={percent(economics.margin)} />
              </dl>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Inclua produto, tarifa, frete, tributos e demais despesas. A estimativa considera o preço da oferta sem repasses ou descontos extras do Mercado Livre ao comprador.</p>
            {economics.contribution != null && economics.contribution <= 0 &&
              <p role="status" className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">O preço não supera o custo informado. Revise os valores antes de participar.</p>}
            {!cost.trim() && <p className="mt-1 text-xs text-muted-foreground">Informe o custo total para estimar a margem e a contribuição.</p>}
            {!validCost && <p className="mt-1 text-xs text-destructive">Digite um valor positivo com até duas casas decimais.</p>}
          </section>
        )}

        {preview && !completed && (
          <div className="space-y-3 rounded-lg border border-primary/25 p-3">
            <h3 ref={previewRef} tabIndex={-1} className="flex items-center gap-2 text-sm font-semibold outline-none"><ShieldCheck aria-hidden="true" className="h-4 w-4 text-primary" />Prévia validada</h3>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <Detail name="Operação" value={operationNames[preview.input.operation]} />
              <Detail name="Válida até (Brasília)" value={dateTime(preview.expiresAt)} />
              <Detail name={preview.input.operation === 'remove' ? 'Preço da oferta atual' : 'Preço da prévia'} value={money(preview.input.operation === 'remove' ? pricing(displayed).price : preview.finalPrice)} />
              {preview.input.stock !== undefined && <Detail name="Estoque para a promoção" value={`${preview.input.stock} un.`} />}
            </dl>
            {preview.warnings.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
            {simulationOnly ? <p className="text-sm font-medium">Prévia somente para simulação.</p>
              : !preview.token && <p className="text-sm font-medium">A confirmação está indisponível para esta prévia.</p>}
            {expired && <p role="status" className="text-sm text-destructive">A prévia expirou. Gere outra para continuar.</p>}
            {!simulationOnly && preview.token && !expired && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-confirmation">Para confirmar, digite <strong className="break-all">{preview.confirmation}</strong></Label>
                <Input id="promotion-confirmation" value={confirmation} autoComplete="off" spellCheck={false} disabled={busy !== null} onChange={(event) => setConfirmation(event.target.value)} />
                <p className="text-xs text-muted-foreground">Essa ação será enviada ao Mercado Livre para este anúncio e campanha.</p>
              </div>
            )}
          </div>
        )}

        {error && (
          <Alert ref={uncertain ? resultRef : undefined} tabIndex={uncertain ? -1 : undefined} variant="destructive"><AlertCircle aria-hidden="true" className="h-4 w-4" />
            <AlertTitle>{uncertain || result ? 'Não foi possível verificar a confirmação' : 'Prévia indisponível'}</AlertTitle>
            <AlertDescription>
              {error}{uncertain && (canCheckStatus ? ' Consulte o resultado antes de fazer outra tentativa.' : ' Confira a campanha antes de fazer outra tentativa.')}
              {uncertain && preview?.reference && <span className="mt-1 block break-all text-xs">Referência {preview.reference}</span>}
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={close} disabled={busy === 'confirm'}>Fechar</Button>
          {canCheckStatus && (result?.outcome === 'pending' || (uncertain && preview?.reference)) && <Button onClick={() => void checkStatus()} disabled={busy !== null}>
            {busy === 'status' && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
            {busy === 'status' ? 'Conferindo…' : 'Conferir resultado'}
          </Button>}
          {operation && !completed && (
            <Button variant={!simulationOnly && preview?.token && !expired ? 'outline' : 'default'} onClick={() => void makePreview()} disabled={busy !== null}>
              {busy === 'preview' && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
              {busy === 'preview' ? 'Gerando prévia…' : preview ? 'Gerar nova prévia' : 'Gerar prévia'}
            </Button>
          )}
          {!simulationOnly && preview?.token && !expired && !completed && (
            <Button variant={preview.input.operation === 'remove' ? 'destructive' : 'default'} onClick={() => void confirm()} disabled={busy !== null || confirmation !== preview.confirmation}>
              {busy === 'confirm' && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
              {busy === 'confirm' ? 'Aguardando Mercado Livre…' : 'Confirmar no Mercado Livre'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Detail({ name, value }: { name: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="break-words font-medium tabular-nums">{value}</dd>
    </div>
  );
}
