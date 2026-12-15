'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
import { canQuotePayout, promotionEconomics } from '@/lib/promotion-payout';
import { PromotionResultAlert, type PromotionStatusResult } from './PromotionStatus';
import { count, dateTime, errorText, money, operationNames, parseAmount, percent, promotionCost, requestPromotion, statusLabel } from './promotion-display';

const confirmLabels = { join: 'Confirmar adesão', update: 'Confirmar alteração', remove: 'Confirmar retirada' };

export default function PromotionPreviewDialog({ account, campaign, item, canCheckStatus, initialCost, simulationOnly = false, onlyOperation, stockLimit, returnFocusTo, fallbackFocusId, receipt, notice, onClose }: {
  account: PromotionAccount;
  campaign: Campaign;
  item: Opportunity;
  canCheckStatus: boolean;
  initialCost?: number;
  receipt?: PromotionStatusResult;
  notice?: string;
  simulationOnly?: boolean;
  onlyOperation?: PromotionOperation;
  stockLimit?: number;
  returnFocusTo?: HTMLButtonElement | null;
  fallbackFocusId?: string;
  onClose: (refresh: boolean) => void;
}) {
  const actions = onlyOperation ? item.actions.filter(action => action === onlyOperation) : item.actions;
  const [operation, setOperation] = useState<PromotionOperation | null>(actions[0] ?? null);
  const { price: initialPrice, discount: initialDiscount } = pricing(item);
  const [price, setPrice] = useState(initialPrice === null ? '' : initialPrice.toFixed(2).replace('.', ','));
  const [discount, setDiscount] = useState<string | null>(null);
  const [stock, setStock] = useState('');
  const [cost, setCost] = useState(() => initialCost !== undefined && Number.isFinite(initialCost) && initialCost > 0
    ? initialCost.toFixed(2).replace('.', ',') : '');
  const [preview, setPreview] = useState<PromotionPreview | null>(null);
  const automatic = !simulationOnly && (initialCost !== undefined || item.blingProductCost !== undefined);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PromotionStatusResult | null>(receipt ?? null);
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
    else if (preview && !automatic) previewRef.current?.focus();
  }, [automatic, preview, result, uncertain]);

  const editPrice = operation !== null && operation !== 'remove' && requiresPrice(campaign.type);
  const editStock = operation === 'join' && requiresStock(campaign.type);
  const maxStock = Math.min(stockLimit ?? 999_999, 999_999);
  const proposedPrice = editPrice ? parseAmount(price) : null;
  const reference = item.originalPrice;
  const calculatedDiscount = pricing(item, proposedPrice).discount;
  const basis = promotionCost(item.blingProductCost, initialCost, cost);
  const validCost = operation === 'remove' || basis.valid;
  const unitCost = operation === 'remove' ? undefined : basis.total ?? undefined;
  const validStock = !editStock || (/^\d+$/.test(stock) && Number(stock) >= 1 && Number(stock) <= maxStock);
  const validPrice = !editPrice || (proposedPrice !== null && proposedPrice > 0 && proposedPrice <= 99_999_999 &&
    (reference === null || proposedPrice < reference) && (item.minPrice === null || proposedPrice >= item.minPrice) &&
    (item.maxPrice === null || proposedPrice <= item.maxPrice));
  const estimatedPrice = operation === 'remove' ? null : preview ? preview.finalPrice : editPrice ? proposedPrice : undefined;
  const economics = promotionEconomics(preview?.item ?? item, basis.estimate, estimatedPrice);
  const payout = economics.receivable === null ? null : (preview?.item ?? item).payout;
  const completed = result !== null || uncertain;
  const close = () => { if (!submitting.current) onClose(uncertain || result?.outcome === 'verified' || result?.outcome === 'pending'); };

  const invalidate = useCallback(() => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setBusy(null);
    setPreview(null);
    setExpired(false);
    setError(null);
  }, []);

  function changeDiscount(value: string) {
    setDiscount(value);
    const rate = parseAmount(value);
    // A porcentagem exibida é arredondada. Voltar a ela deve restaurar os centavos da oferta.
    let nextPrice: number | null = null;
    if (reference && rate !== null && rate > 0 && rate < 100) {
      nextPrice = rate === initialDiscount ? initialPrice
        : Math.round(Math.round(reference * 100) * (10000 - Math.round(rate * 100)) / 10000) / 100;
    }
    setPrice(nextPrice ? nextPrice.toFixed(2).replace('.', ',') : '');
    invalidate();
  }

  const makePreview = useCallback(async () => {
    if (!operation || previewRequest.current || completed) return;
    setError(null);
    if (!validCost) {
      setError('Confira os custos e use até duas casas decimais.');
      return;
    }
    if (!validPrice) {
      setError('Confira a faixa permitida e informe um preço abaixo da referência, com até duas casas decimais.');
      return;
    }
    if (!validStock) {
      setError('Informe uma quantidade inteira entre 1 e ' + maxStock.toLocaleString('pt-BR') + ' unidades.');
      return;
    }

    const input = promotionsSchemas.preview.safeParse({
      action: 'preview', accountId: account.accountId, promotionId: campaign.promotionId, type: campaign.type,
      itemId: item.itemId, offerId: item.offerId ?? undefined, operation,
      price: editPrice ? proposedPrice ?? undefined : undefined,
      stock: editStock ? Number(stock) : undefined,
      unitCost,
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
      if (request.signal.aborted) return;
      if (fresh.item.sku !== item.sku) {
        setError('O SKU mudou. Feche esta janela e atualize os anúncios antes de continuar.');
        return;
      }
      if (editPrice && fresh.item.originalPrice !== reference) {
        setError('O preço de referência mudou. Feche esta janela e atualize os anúncios para recalcular o desconto.');
        return;
      }
      setPreview(fresh);
    } catch (failure) {
      if (!request.signal.aborted) setError(errorText(failure));
    } finally {
      if (previewRequest.current === request) {
        previewRequest.current = null;
        setBusy(null);
      }
    }
  }, [account.accountId, campaign.promotionId, campaign.type, completed, editPrice, editStock, invalidate,
    item.itemId, item.offerId, item.sku, maxStock, operation, proposedPrice, reference, simulationOnly, stock, unitCost, validCost, validPrice, validStock]);

  // Somente a leitura é automática. Alterar qualquer campo invalida a autorização anterior.
  const unchangedPrice = operation === 'update' && proposedPrice === item.price;
  const pendingValidation = automatic && !!operation && !completed && !preview && !error && validCost && validPrice && validStock && !unchangedPrice;
  useEffect(() => {
    if (!pendingValidation || busy) return;
    const timer = window.setTimeout(() => void makePreview(), 450);
    return () => window.clearTimeout(timer);
  }, [pendingValidation, busy, makePreview]);

  async function confirm() {
    if (simulationOnly || !preview?.token || !preview.confirmation || expired || !(Date.now() < Date.parse(preview.expiresAt))
      || submitting.current || completed) return;

    submitting.current = true;
    setBusy('confirm');
    setError(null);
    try {
      const response = await requestPromotion<'confirm'>({ action: 'confirm', token: preview.token, confirmation: preview.confirmation });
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
  const currentSuggestion = pricing(displayed).price;
  const changedSuggestion = preview && operation === 'join' && currentSuggestion !== null && initialPrice !== currentSuggestion;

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
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">{actions.length === 1 ? operationNames[actions[0]] + (actions[0] === 'join' ? ' à promoção' : '') : 'Condições da promoção'}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{account.name} ({account.accountId}) · {displayedCampaign.name} ({displayedCampaign.promotionId}) · {promotionTypeLabel(displayedCampaign.type)}</DialogDescription>
        </DialogHeader>

        {notice && !completed && <p role="alert" className="text-sm font-medium text-amber-900 dark:text-amber-200">{notice}</p>}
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
            <Detail name={displayed.status === 'candidate' ? 'Sugestão do Mercado Livre' : 'Preço da oferta'} value={money(currentSuggestion)} />
            {(displayed.minPrice !== null || displayed.maxPrice !== null) && <Detail name="Faixa de preço" value={`${money(displayed.minPrice)} a ${money(displayed.maxPrice)}`} />}
            {(displayed.minStock !== null || displayed.maxStock !== null) && <Detail name="Faixa de estoque da oferta" value={`${displayed.minStock ?? '—'} a ${displayed.maxStock ?? '—'} un.`} />}
            {displayed.stock !== null && <Detail name="Estoque disponível do anúncio" value={`${displayed.stock} un.`} />}
            {displayed.reservedStock != null && <Detail name="Reservado na campanha" value={`${displayed.reservedStock} un.`} />}
            {displayed.remainingStock != null && <Detail name="Saldo na campanha" value={`${displayed.remainingStock} un.`} />}
            {displayed.meliPercentage !== null && <Detail name={displayed.meliFromCampaign ? 'Aporte do ML na campanha' : 'Aporte do ML na oferta'} value={percent(displayed.meliPercentage)} />}
            {displayed.sellerPercentage !== null && <Detail name={displayed.sellerFromCampaign ? 'Parcela do vendedor na campanha' : 'Parcela do vendedor na oferta'} value={percent(displayed.sellerPercentage)} />}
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

        {(actions.length > 1 || editPrice || editStock) && !completed && (
          <div className="grid gap-3 sm:grid-cols-2">
            {actions.length > 1 && <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="promotion-operation">Operação</Label>
              <Select value={operation ?? undefined} disabled={busy === 'confirm'} onValueChange={(value: PromotionOperation) => { setOperation(value); invalidate(); }}>
                <SelectTrigger id="promotion-operation"><SelectValue /></SelectTrigger>
                <SelectContent>{actions.map((action) => <SelectItem key={action} value={action}>{operationNames[action]}</SelectItem>)}</SelectContent>
              </Select>
            </div>}
            {editPrice && reference !== null && reference > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-discount">Desconto (%)</Label>
                <Input id="promotion-discount" inputMode="decimal" placeholder="0,00"
                  value={discount ?? (calculatedDiscount === null ? '' : String(calculatedDiscount).replace('.', ','))}
                  disabled={busy === 'confirm'} aria-invalid={!validPrice} onChange={event => changeDiscount(event.target.value)} />
              </div>
            )}
            {editPrice && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-price">Preço escolhido (R$)</Label>
                <Input id="promotion-price" inputMode="decimal" placeholder="0,00" value={price} disabled={busy === 'confirm'} aria-invalid={!validPrice}
                  onChange={(event) => { setDiscount(null); setPrice(event.target.value); invalidate(); }} />
                {!validPrice && <p className="text-xs text-destructive">Escolha um preço dentro da faixa da campanha e abaixo da referência.</p>}
                {unchangedPrice && <p className="text-xs text-muted-foreground">Informe o novo preço para conferir as condições.</p>}
              </div>
            )}
            {editStock && (
              <div className="space-y-1.5">
                <Label htmlFor="promotion-stock">Estoque para a promoção (un.)</Label>
                <Input id="promotion-stock" inputMode="numeric" placeholder="0" value={stock} disabled={busy === 'confirm'}
                  aria-describedby={stockLimit !== undefined ? 'promotion-stock-limit' : undefined}
                  onChange={(event) => { setStock(event.target.value); invalidate(); }} />
                {stockLimit !== undefined && <p id="promotion-stock-limit" className="text-xs text-muted-foreground">Simule até {maxStock.toLocaleString('pt-BR')} unidades neste cenário.</p>}
              </div>
            )}
          </div>
        )}

        {operation !== 'remove' && !completed && (
          <section className="space-y-3 border-t pt-3" aria-labelledby="promotion-simulation-title">
            <h3 id="promotion-simulation-title" className="flex items-center gap-2 text-sm font-semibold"><Calculator aria-hidden="true" className="h-4 w-4 text-primary" /> Resultado por unidade</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {item.blingProductCost !== undefined && <div className="space-y-1.5">
                <Label htmlFor="promotion-product-cost">Produto no Bling (R$)</Label>
                <Input id="promotion-product-cost" className="bg-muted" readOnly value={item.blingProductCost.toFixed(2).replace('.', ',')} />
              </div>}
              <div className="space-y-1.5">
                <Label htmlFor="promotion-cost">{basis.label}</Label>
                <Input id="promotion-cost" inputMode="decimal" placeholder="0,00" value={cost} aria-invalid={!validCost} disabled={busy === 'confirm'} onChange={(event) => { setCost(event.target.value); invalidate(); }} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Informe os custos internos sem tarifa e frete do Mercado Livre. O repasse já desconta esses valores.</p>
            <dl aria-live="polite" className="grid grid-cols-2 gap-3 rounded-md bg-[#eef4ff] p-3 text-sm dark:bg-[#172840] sm:grid-cols-3">
              <Detail name="Tarifa do ML" value={money(payout?.saleFee ?? null)} />
              <Detail name="Frete do vendedor" value={money(payout?.shipping ?? null)} />
              <Detail name="A receber (est.)" value={money(economics.receivable)} />
              <Detail name={basis.productOnly ? 'Custo do produto' : 'Custo interno'} value={money(basis.estimate)} />
              <Detail name="Contribuição por unidade" value={money(economics.contribution)} />
              <Detail name="Margem de contribuição" value={percent(economics.margin)} />
            </dl>
            <p className="text-xs text-muted-foreground">{payout
              ? 'Estimativa antes de impostos. A margem é a contribuição dividida pelo preço promocional.'
              : pendingValidation || busy === 'preview' ? 'Consultando o repasse para este preço…'
                : !canQuotePayout(displayed, displayedCampaign) ? 'O repasse desta oferta não pôde ser estimado com segurança.'
                  : !validPrice ? 'Corrija o preço para recalcular o repasse.'
                    : preview ? 'Cotação incompleta. Confira a tarifa e o frete no Mercado Livre antes de confirmar.'
                      : 'Gere a prévia para consultar o repasse do Mercado Livre.'}</p>
            {economics.contribution != null && economics.contribution <= 0 &&
              <p role="status" className="text-sm font-semibold text-red-700 dark:text-red-300">O repasse não supera o custo informado. Revise os valores antes de participar.</p>}
            {!validCost && <p role="alert" className="text-xs text-destructive">Confira o valor e use até duas casas decimais.</p>}
          </section>
        )}

        {preview && !completed && (
          <div className="space-y-1.5 border-t pt-3 text-sm" aria-live="polite">
            {expired ? <p role="status" className="text-destructive">As condições expiraram. Atualize para continuar.</p> : <>
              <h3 ref={previewRef} tabIndex={-1} className="flex items-center gap-2 font-semibold outline-none">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                {preview.input.operation === 'remove' ? 'Retirar a oferta de ' + money(pricing(displayed).price)
                  : (preview.input.operation === 'join' ? 'Aderir por ' : 'Alterar para ') + money(preview.finalPrice)}
                {preview.input.stock !== undefined && ' · ' + count(preview.input.stock) + ' un.'}
              </h3>
              {changedSuggestion && <p role="status" className="font-medium text-amber-900 dark:text-amber-200">
                O Mercado Livre atualizou a sugestão para {money(currentSuggestion)}. Confira o preço de adesão antes de confirmar.
              </p>}
              {preview.token && !simulationOnly && <p className="text-xs text-muted-foreground">Ao confirmar, a alteração será enviada ao Mercado Livre. Condições válidas até {dateTime(preview.expiresAt)} (Brasília).</p>}
              {preview.warnings.map(warning => <p className="text-sm text-muted-foreground" key={warning}>{warning}</p>)}
            </>}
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
          {operation && !completed && (!preview || expired) && (
            <Button type="button" onClick={() => void makePreview()} disabled={busy !== null || pendingValidation || unchangedPrice || !validPrice || !validCost}>
              {(busy === 'preview' || pendingValidation) && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
              {busy === 'preview' || pendingValidation ? 'Conferindo condições…' : expired || error ? 'Atualizar condições' : 'Gerar prévia'}
            </Button>
          )}
          {!simulationOnly && preview?.token && !expired && !completed && (
            <Button type="button" variant={preview.input.operation === 'remove' ? 'destructive' : 'default'} onClick={() => void confirm()} disabled={busy !== null}>
              {busy === 'confirm' && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
              {busy === 'confirm' ? 'Aguardando Mercado Livre…' : confirmLabels[preview.input.operation]}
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
