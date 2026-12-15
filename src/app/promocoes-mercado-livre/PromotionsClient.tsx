'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, BadgePercent, CalendarClock, Layers3, Loader2, RefreshCw, Search, Tag, TrendingUp } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { pricing, promotionTypeLabel, rankOpportunity, type Campaign, type Opportunity, type PromotionAccount, type PromotionsResult } from '@/lib/ml-promotions';
import PromotionPreviewDialog from './PromotionPreviewDialog';
import { PromotionStatusLookup } from './PromotionStatus';
import { campaignKey, count, dateTime, errorText, itemKey, money, normalizeSearch, percent, requestPromotion, statusLabel } from './promotion-display';
import { usePromotionFeed } from './usePromotionFeed';

const ALL = '__all__';
const VISIBLE_ROWS = 25;

type Accounts = Extract<PromotionsResult, { action: 'accounts' }>;
type Row = { campaign: Campaign; item: Opportunity; rank: ReturnType<typeof rankOpportunity> };

export default function PromotionsClient() {
  const { isAuthenticated, user } = useAuth();
  return (
    <DashboardLayout>
      {isAuthenticated && <PromotionAccounts key={user?.id} />}
    </DashboardLayout>
  );
}

function PromotionAccounts() {
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void requestPromotion<'accounts'>({ action: 'accounts' }, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setAccounts(value); })
      .catch((failure) => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [revision]);

  const account = accounts?.accounts.find((entry) => entry.accountId === selected && entry.connected);
  const loading = !accounts && !error;

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-5 px-4 py-6 md:px-8">
      <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-300 text-amber-950"><Tag aria-hidden="true" className="h-5 w-5" /></span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Promoções Mercado Livre</h1>
            <p className="mt-1 text-sm text-muted-foreground">Consulte campanhas e gerencie a participação de cada anúncio.</p>
          </div>
        </div>
        <div className="min-w-0 shrink-0 space-y-1.5 sm:w-64">
          <Label htmlFor="promotion-account">Conta Mercado Livre</Label>
          <Select value={selected} onValueChange={setSelected} disabled={!accounts?.accounts.some((entry) => entry.connected)}>
            <SelectTrigger id="promotion-account" className="bg-background">
              <SelectValue placeholder={loading ? 'Carregando contas…' : 'Selecione uma conta'} />
            </SelectTrigger>
            <SelectContent>
              {accounts?.accounts.map((entry) => (
                <SelectItem key={entry.accountId} value={entry.accountId} disabled={!entry.connected}>
                  {entry.name}{entry.connected ? '' : ' (desconectada)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </header>

      {loading && <Loading label="Consultando contas conectadas…" />}
      {error && <LoadError title="Não foi possível carregar as contas" detail={error} retry={() => { setError(null); setRevision((value) => value + 1); }} />}
      {account && <AccountPromotions key={account.accountId} account={account} canWrite={accounts?.canWrite === true} canCheckStatus={accounts?.canCheckStatus === true} />}
      {accounts && !account && (
        <EmptyState
          graphic="account"
          title={accounts.accounts.some((entry) => entry.connected) ? 'Escolha uma conta' : 'Nenhuma conta conectada disponível'}
          description={accounts.accounts.some((entry) => entry.connected)
            ? 'Selecione a conta para consultar suas campanhas e os anúncios de cada oferta.'
            : 'Conecte uma conta do Mercado Livre ou verifique se você tem acesso a ela.'}
        />
      )}
      {accounts?.canCheckStatus && <PromotionStatusLookup />}
    </div>
  );
}

function AccountPromotions({ account, canWrite, canCheckStatus }: { account: PromotionAccount; canWrite: boolean; canCheckStatus: boolean }) {
  const feed = usePromotionFeed(account.accountId);
  const [campaignFilter, setCampaignFilter] = useState(ALL);
  const [typeFilter, setTypeFilter] = useState(ALL);
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [query, setQuery] = useState('');
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const [visible, setVisible] = useState(VISIBLE_ROWS);
  const [activeRow, setActiveRow] = useState<Row | null>(null);

  const types = Array.from(new Set(feed.campaigns.map(({ type }) => type))).sort((a, b) => promotionTypeLabel(a).localeCompare(promotionTypeLabel(b), 'pt-BR'));
  const selectedType = types.includes(typeFilter) ? typeFilter : ALL;
  const typedCampaigns = feed.campaigns.filter((campaign) => selectedType === ALL || campaign.type === selectedType);
  const selectedCampaign = typedCampaigns.some((campaign) => campaignKey(campaign) === campaignFilter) ? campaignFilter : ALL;
  const scopedCampaigns = typedCampaigns.filter((campaign) => selectedCampaign === ALL || campaignKey(campaign) === selectedCampaign);
  const scopedKeys = new Set(scopedCampaigns.map(campaignKey));
  const rows = useMemo(() => feed.campaigns.flatMap((campaign) => (
    (feed.pages[campaignKey(campaign)]?.items ?? []).map((item) => ({ item, campaign, rank: rankOpportunity(item, campaign) }))
  )).sort((a, b) => b.rank.score - a.rank.score || a.item.itemId.localeCompare(b.item.itemId)), [feed.campaigns, feed.pages]);
  const comparable = useMemo(() => {
    const byItem = new Map<string, Set<string>>();
    for (const row of rows) {
      const entries = byItem.get(row.item.itemId) ?? new Set<string>();
      entries.add(campaignKey(row.campaign));
      byItem.set(row.item.itemId, entries);
    }
    return byItem;
  }, [rows]);
  const statuses = Array.from(new Set([...rows.map(({ item }) => item.status), statusFilter === ALL ? '' : statusFilter].filter(Boolean)))
    .sort((a, b) => statusLabel(a).localeCompare(statusLabel(b), 'pt-BR'));
  const search = normalizeSearch(query);
  const filtered = rows.filter(({ campaign, item }) => (
    scopedKeys.has(campaignKey(campaign)) && (statusFilter === ALL || statusFilter === item.status)
    && (comparisonId ? item.itemId === comparisonId
      : !search || [item.itemId, item.sku, item.title].some((value) => value && normalizeSearch(value).includes(search)))
  ));
  const ranked = filtered.filter(({ rank }) => rank.score > 0).length;
  const campaignCount = search || statusFilter !== ALL
    ? new Set(filtered.map(({ campaign }) => campaignKey(campaign))).size : scopedCampaigns.length;
  const loadedCampaigns = scopedCampaigns.filter((campaign) => {
    const page = feed.pages[campaignKey(campaign)];
    return page && !page.nextCursor && !page.error;
  }).length;
  const failedCampaigns = scopedCampaigns.filter((campaign) => Boolean(feed.pages[campaignKey(campaign)]?.error));
  const hasMore = scopedCampaigns.some((campaign) => {
    const page = feed.pages[campaignKey(campaign)];
    return !page || (page.nextCursor && !page.error);
  });
  const partial = feed.partial || loadedCampaigns < scopedCampaigns.length;
  const chosenCampaign = scopedCampaigns.length === 1 ? scopedCampaigns[0] : null;
  const hasWarnings = scopedCampaigns.some((campaign) => Boolean(feed.pages[campaignKey(campaign)]?.warnings.length));
  const filtersSet = selectedCampaign !== ALL || selectedType !== ALL || statusFilter !== ALL || Boolean(query);

  function compare(itemId: string) {
    setCampaignFilter(ALL);
    setTypeFilter(ALL);
    setStatusFilter(ALL);
    setQuery(itemId);
    setComparisonId(itemId);
    setVisible(VISIBLE_ROWS);
    document.getElementById('promotion-search')?.focus();
  }

  if (feed.loadingCampaigns) return <Loading label="Consultando campanhas da conta…" />;
  if (feed.error) return <LoadError title="Não foi possível carregar as campanhas" detail={feed.error} retry={feed.refresh} />;

  return (
    <section aria-label={`Promoções de ${account.name}`} className="min-w-0 space-y-4">
      {!canWrite && <Alert className="border-amber-200 bg-amber-50 text-amber-950"><AlertCircle aria-hidden="true" className="h-4 w-4" /><AlertDescription>Consulta e prévia disponíveis. A confirmação de alterações está desabilitada.</AlertDescription></Alert>}
      {feed.partial && <LoadError title="A lista de campanhas está parcial" detail="O Mercado Livre ainda não retornou todas as campanhas desta conta." retry={feed.refresh} />}

      {feed.campaigns.length === 0 ? (
        <EmptyState graphic="campaign" title={feed.partial ? 'Nenhuma campanha foi recebida nesta consulta' : 'Nenhuma campanha retornada'} description="Consulte novamente para atualizar as campanhas da conta." />
      ) : (
        <>
          <div className="grid grid-cols-3 divide-x rounded-xl border bg-background">
            <Metric title="Campanhas" value={campaignCount} icon={Layers3} />
            <Metric title="Ofertas carregadas" value={filtered.length} icon={Tag} />
            <Metric title="Prioridades de revisão" value={ranked} icon={TrendingUp} />
          </div>

          <div className="rounded-xl border bg-background p-3 sm:p-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1.2fr_1.2fr_1fr_1.4fr]">
              <div className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
                <Label htmlFor="promotion-campaign">Campanha</Label>
                <Select value={selectedCampaign} onValueChange={(value) => { setCampaignFilter(value); setVisible(VISIBLE_ROWS); }}>
                  <SelectTrigger id="promotion-campaign" className="[&>span]:truncate"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todas as campanhas</SelectItem>
                    {typedCampaigns.map((campaign) => <SelectItem key={campaignKey(campaign)} value={campaignKey(campaign)}>{campaign.name} · {statusLabel(campaign.status)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="promotion-type">Tipo</Label>
                <Select value={selectedType} onValueChange={(value) => { setTypeFilter(value); setCampaignFilter(ALL); setVisible(VISIBLE_ROWS); }}>
                  <SelectTrigger id="promotion-type" className="[&>span]:truncate"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os tipos</SelectItem>
                    {types.map((type) => <SelectItem key={type} value={type}>{promotionTypeLabel(type)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="promotion-status">Situação na promoção</Label>
                <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); setVisible(VISIBLE_ROWS); }}>
                  <SelectTrigger id="promotion-status" className="[&>span]:truncate"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todas as situações</SelectItem>
                    {statuses.map((status) => <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
                <Label htmlFor="promotion-search">Buscar anúncio</Label>
                <div className="relative">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input id="promotion-search" value={query} onChange={(event) => { setQuery(event.target.value); setComparisonId(null); setVisible(VISIBLE_ROWS); }} className="pl-9" placeholder="SKU, código MLB ou título" />
                </div>
              </div>
            </div>
            <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-start gap-2">
                {feed.loadingItems && <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />}
                {feed.loadingItems ? 'Carregando páginas de anúncios. ' : ''}
                {count(loadedCampaigns)} de {count(scopedCampaigns.length)} campanhas consultadas por completo no recorte.{partial && ' Totais parciais.'}
              </span>
              <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2" onClick={feed.refresh} disabled={feed.loadingItems}>
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" /> Atualizar dados
              </Button>
            </div>
          </div>

          {chosenCampaign && <CampaignSummary campaign={chosenCampaign} />}

          {failedCampaigns.length > 0 && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" className="h-4 w-4" />
              <AlertTitle>Parte dos anúncios está indisponível</AlertTitle>
              <AlertDescription>
                <ul className="list-disc space-y-1 pl-4">
                  {failedCampaigns.map((campaign) => <li key={campaignKey(campaign)}><strong>{campaign.name}</strong> · {feed.pages[campaignKey(campaign)].error}</li>)}
                </ul>
                <Button variant="outline" size="sm" className="mt-3" disabled={feed.loadingItems} onClick={() => feed.loadMore(failedCampaigns, true)}>Recarregar campanhas com falha</Button>
              </AlertDescription>
            </Alert>
          )}
          {hasWarnings && (
            <details className="rounded-lg border bg-background px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">Avisos do Mercado Livre</summary>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
                {scopedCampaigns.flatMap((campaign) => (feed.pages[campaignKey(campaign)]?.warnings ?? []).map((warning) => (
                  <li key={`${campaignKey(campaign)}:${warning}`}><strong>{campaign.name}</strong> · {warning}</li>
                )))}
              </ul>
            </details>
          )}

          <section aria-labelledby="promotion-opportunity-heading" className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 id="promotion-opportunity-heading" className="text-lg font-semibold tracking-tight">Oportunidades por anúncio</h2>
                <p className="text-xs text-muted-foreground">Prioridade de revisão considera estoque, desconto, aporte e prazo.</p>
              </div>
              <details className="max-w-lg text-xs text-muted-foreground">
                <summary className="cursor-pointer rounded-md border bg-background px-3 py-2 font-medium text-foreground">Como ler os preços</summary>
                <p className="mt-2 rounded-md border bg-background p-3">O preço de referência é informado pelo Mercado Livre. O promocional é o valor da oferta ou o sugerido para adesão. Aporte e parcela do vendedor são percentuais informados pela plataforma. Confira o valor aplicável na prévia.</p>
              </details>
            </div>

            {filtered.length === 0 ? (
              <EmptyState graphic="search" title={feed.loadingItems ? 'Buscando anúncios…' : 'Nenhuma oferta encontrada'}
                description={partial ? 'A consulta ainda está parcial. Consulte mais páginas ou revise os filtros.'
                  : filtersSet ? 'Altere os filtros ou busque por outro anúncio.' : 'As campanhas consultadas não retornaram anúncios.'} />
            ) : (
              <div className="overflow-hidden rounded-xl border bg-background">
                <div aria-hidden="true" className="hidden gap-3 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground xl:grid xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_auto]">
                  <span>Anúncio</span><span>Campanha</span><span>Preço</span><span>Situação e revisão</span><span className="w-[118px]">Ação</span>
                </div>
                <ul className="divide-y">
                  {filtered.slice(0, visible).map((row) => (
                    <OpportunityRow key={`${campaignKey(row.campaign)}:${itemKey(row.item)}`} row={row} canWrite={canWrite}
                      alternatives={(comparable.get(row.item.itemId)?.size ?? 1) - 1}
                      compare={() => compare(row.item.itemId)} view={() => setActiveRow(row)} />
                  ))}
                </ul>
              </div>
            )}
            {(filtered.length > visible || hasMore) && (
              <div className="flex flex-wrap justify-center gap-2">
                {filtered.length > visible && <Button variant="outline" onClick={() => setVisible((current) => current + VISIBLE_ROWS)}>Mostrar mais dos {count(filtered.length)} resultados</Button>}
                {hasMore && <Button variant="outline" disabled={feed.loadingItems} onClick={() => feed.loadMore(scopedCampaigns, false)}>
                  {feed.loadingItems && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
                  {feed.loadingItems ? 'Carregando páginas…' : 'Carregar mais páginas da conta'}
                </Button>}
              </div>
            )}
          </section>
        </>
      )}

      {activeRow && <PromotionPreviewDialog account={account} campaign={activeRow.campaign} item={activeRow.item} canCheckStatus={canCheckStatus} onClose={(shouldRefresh) => {
        setActiveRow(null);
        if (shouldRefresh) feed.refresh();
      }} />}
    </section>
  );
}

function OpportunityRow({ row, alternatives, compare, view, canWrite }: { row: Row; alternatives: number; compare: () => void; view: () => void; canWrite: boolean }) {
  const { item, campaign, rank } = row;
  const values = pricing(item);
  const deadline = campaign.deadline ?? item.end ?? campaign.end;
  const actionLabel = item.actions.length ? (canWrite ? 'Gerenciar' : 'Simular') : 'Ver condições';
  return (
    <li className="grid min-w-0 gap-3 px-4 py-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_118px]">
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold leading-snug">{item.title || item.itemId}</p>
        <p className="mt-1 break-all text-xs text-muted-foreground">{item.itemId}{item.sku ? ` · SKU ${item.sku}` : ''}</p>
        {alternatives > 0 && <button type="button" className="mt-1.5 text-left text-xs font-medium text-primary underline underline-offset-2" onClick={compare}>Comparar {count(alternatives + 1)} campanhas carregadas</button>}
      </div>
      <div className="min-w-0 text-sm">
        <p className="break-words font-medium leading-snug">{campaign.name}</p>
        <p className="mt-1 text-xs text-muted-foreground">{promotionTypeLabel(campaign.type)} · {statusLabel(campaign.status)}</p>
        {deadline && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><CalendarClock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> {campaign.deadline ? 'Adesão até' : 'Término'} {dateTime(deadline)}</p>}
      </div>
      <div className="text-sm tabular-nums">
        <span className="mb-0.5 block text-xs text-muted-foreground xl:sr-only">Preço promocional</span>
        <p className="font-semibold">{money(values.price)}{values.discount !== null && values.discount > 0 && <span className="ml-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">−{percent(values.discount)}</span>}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Referência {money(item.originalPrice)}</p>
        {item.meliPercentage !== null && <p className="mt-0.5 text-xs text-muted-foreground">Aporte ML {percent(item.meliPercentage)}</p>}
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="font-medium">{statusLabel(item.status)}</Badge>
          {item.listingStatus === 'paused' && <Badge variant="outline" className="font-medium">Anúncio pausado</Badge>}
          {rank.score > 0 && <Badge variant="secondary" className="border-amber-200 bg-amber-50 font-medium text-amber-950">Prioridade {rank.score}</Badge>}
        </div>
        <p className="break-words text-xs text-muted-foreground">{rank.reasons.join(' · ')}</p>
        {item.blockedReason && !rank.reasons.includes(item.blockedReason) && <p className="break-words text-xs font-medium text-destructive">{item.blockedReason}</p>}
      </div>
      <Button size="sm" variant={item.actions.length ? 'default' : 'outline'} className="h-8 w-full gap-1 self-start sm:w-fit xl:w-full" onClick={view}
        aria-label={`${item.actions.length ? actionLabel : 'Ver condições de'} ${item.itemId} em ${campaign.name}`}>
        {actionLabel} <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
      </Button>
    </li>
  );
}

function CampaignSummary({ campaign }: { campaign: Campaign }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-4 py-3">
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold">{campaign.name}</p>
        <p className="text-xs text-muted-foreground">{promotionTypeLabel(campaign.type)} · {statusLabel(campaign.status)}</p>
      </div>
      <div className="text-xs text-muted-foreground">
        {(campaign.start || campaign.end) && <p>Vigência {dateTime(campaign.start)} a {dateTime(campaign.end)}</p>}
        {campaign.deadline && <p>Prazo de adesão {dateTime(campaign.deadline)}</p>}
      </div>
    </div>
  );
}

function Metric({ title, value, icon: Icon }: { title: string; value: number; icon: typeof Tag }) {
  return <div className="min-w-0 space-y-1 px-3 py-3 sm:px-4"><p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon aria-hidden="true" className="hidden h-4 w-4 shrink-0 text-primary sm:block" />{title}</p><p className="text-xl font-semibold tabular-nums sm:text-2xl">{count(value)}</p></div>;
}

function Loading({ label }: { label: string }) {
  return <p role="status" className="flex items-center gap-2 rounded-xl border bg-background px-4 py-6 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />{label}</p>;
}

function LoadError({ title, detail, retry }: { title: string; detail: string; retry: () => void }) {
  return (
    <Alert variant="destructive"><AlertCircle aria-hidden="true" className="h-4 w-4" /><AlertTitle>{title}</AlertTitle><AlertDescription>
      <p>{detail}</p><Button variant="outline" size="sm" className="mt-3" onClick={retry}>Tentar novamente</Button>
    </AlertDescription></Alert>
  );
}

function EmptyState({ title, description, graphic }: { title: string; description: string; graphic: 'search' | 'account' | 'campaign' }) {
  const Icon = graphic === 'search' ? Search : graphic === 'account' ? Tag : BadgePercent;
  return (
    <div className="rounded-xl border border-dashed bg-background px-4 py-9 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon aria-hidden="true" className="h-5 w-5" /></div>
      <p className="text-sm font-semibold">{title}</p><p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}
