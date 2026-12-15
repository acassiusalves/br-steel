'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronRight, RefreshCw, Store } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { rankOpportunity, type PromotionAccount, type PromotionsResult } from '@/lib/ml-promotions';
import { canAccessPage } from '@/server/access/policy';
import PromotionPreviewDialog from './PromotionPreviewDialog';
import { PromotionStatusLookup } from './PromotionStatus';
import { CampaignList, PromotionCalendar, Recommendations, Summary } from './PromotionOverview';
import { CostDialog, PromotionFilters } from './PromotionFilters';
import ListingOffers from './ListingOffers';
import { campaignKey, count, errorText, requestPromotion } from './promotion-display';
import { freshFilters, groupRows, isCoupon, selectGroups, type Filters, type OfferRow, type View } from './promotion-view';
import { usePromotionFeed } from './usePromotionFeed';
import styles from './central.module.css';

const views = { quick: 'Visualização rápida', campaigns: 'Promoções', coupons: 'Cupons' } as const;
const batch = 25;
type Accounts = Extract<PromotionsResult, { action: 'accounts' }>;

export default function PromotionsClient() {
  const { isAuthenticated, user, permissions, inactivePages } = useAuth();
  return (
    <DashboardLayout>
      {isAuthenticated && user && <PromotionAccounts key={user.id}
        showListings={canAccessPage(user, { permissions, inactivePages }, '/anuncios-mercado-livre')} />}
    </DashboardLayout>
  );
}

function PromotionAccounts({ showListings }: { showListings: boolean }) {
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void requestPromotion<'accounts'>({ action: 'accounts' }, controller.signal)
      .then(value => { if (!controller.signal.aborted) setAccounts(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [revision]);

  const account = accounts?.accounts.find(entry => entry.accountId === selected && entry.connected);
  const connected = accounts?.accounts.some(entry => entry.connected);

  return <div className={styles.central}>
    <header>
      <div className={styles.width}>
        <div className={styles.top}>
          <h1>Anúncios</h1>
          {account && <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger className="h-9 w-full min-w-0 gap-2 rounded-md bg-card sm:w-64 [&>span]:truncate" aria-label="Conta Mercado Livre">
              <Store size={16} className="shrink-0" /><SelectValue />
            </SelectTrigger>
            <SelectContent>
              {accounts?.accounts.map(entry => (
                <SelectItem key={entry.accountId} value={entry.accountId} disabled={!entry.connected}>
                  {entry.name}{entry.connected ? '' : ' (desconectada)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>}
        </div>
        <nav aria-label="Anúncios do Mercado Livre">
          {showListings && <Link href="/anuncios-mercado-livre">Gestão de anúncios</Link>}
          <span aria-current="page">Central de promoções</span>
        </nav>
      </div>
    </header>
    <div className={styles.width}>
      {error ? <div className={styles.notice} role="alert">{error}
        <button className={styles.link} onClick={() => { setError(''); setRevision(n => n + 1); }}>Tentar novamente</button></div>
        : !accounts ? <Loading label="Consultando contas conectadas…" />
        : !account ? <section className={styles.accounts}>
          <h2>{connected ? 'Escolha uma conta do Mercado Livre' : 'Nenhuma conta conectada'}</h2>
          <p>{connected ? 'Consulte as campanhas e compare as ofertas de uma loja por vez.' : 'Conecte uma conta do Mercado Livre para consultar promoções.'}</p>
          {accounts.accounts.map(entry => <button key={entry.accountId} disabled={!entry.connected} onClick={() => setSelected(entry.accountId)}>
            <Store size={20} /><span>{entry.name}<small>{entry.connected ? 'Conta ' + entry.accountId : 'Desconectada'}</small></span>
            {entry.connected && <ChevronRight size={18} />}
          </button>)}
        </section> : <AccountPromotions key={account.accountId} account={account} canWrite={accounts.canWrite} canCheckStatus={accounts.canCheckStatus} />}
      {accounts?.canCheckStatus && account && <PromotionStatusLookup />}
    </div>
  </div>;
}

function Loading({ label }: { label: string }) {
  return <div className={styles.loading} role="status"><span>{label}</span><div /><div /></div>;
}

function AccountPromotions({ account, canWrite, canCheckStatus }: {
  account: PromotionAccount; canWrite: boolean; canCheckStatus: boolean;
}) {
  const feed = usePromotionFeed(account.accountId);
  const [view, setView] = useState<View>('quick');
  const [filters, setFilters] = useState(freshFilters);
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState('');
  const [visible, setVisible] = useState(batch);
  const [active, setActive] = useState<{ row: OfferRow; button: HTMLButtonElement } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const campaigns = useMemo(() => feed.campaigns.filter(c =>
    view === 'quick' || isCoupon(c) === (view === 'coupons')), [feed.campaigns, view]);
  const rows = useMemo(() => campaigns.flatMap(campaign =>
    (feed.pages[campaignKey(campaign)]?.items ?? []).map(item => ({ campaign, item, rank: rankOpportunity(item, campaign, now) }))),
  [campaigns, feed.pages, now]);
  const groups = useMemo(() => groupRows(rows, costs), [rows, costs]);
  const results = useMemo(() => selectGroups(groups, filters, now), [groups, filters, now]);
  const costGroup = editing && results.find(g => g.itemId === editing);
  const selected = campaigns.filter(c => (!filters.type || filters.type === c.type) && (!filters.campaign || filters.campaign === campaignKey(c)));
  const failed = selected.filter(c => feed.pages[campaignKey(c)]?.error);
  const pending = selected.filter(c => {
    const page = feed.pages[campaignKey(c)];
    return !page || (page.nextCursor && !page.error);
  });
  const partial = !!(feed.partial || pending.length || failed.length);
  const warnings = selected.flatMap(c => (feed.pages[campaignKey(c)]?.warnings ?? []).map(w => c.name + ' · ' + w));
  const incomplete = campaigns.some(c => !feed.pages[campaignKey(c)] || feed.pages[campaignKey(c)].nextCursor || feed.pages[campaignKey(c)].error);
  const update = (changes: Partial<Filters>) => {
    setFilters(previous => ({ ...previous, ...changes }));
    setVisible(batch);
  };
  const choose = (campaign: string) => update({ ...freshFilters, campaign, sort: filters.sort });
  const more = <button className={styles.link} disabled={feed.loadingItems} onClick={() => feed.loadMore(selected, false)}>Carregar mais páginas</button>;

  if (feed.loadingCampaigns) return <Loading label="Consultando campanhas da conta…" />;
  if (feed.error) return <div className={styles.notice} role="alert">{feed.error}
    <button className={styles.link} onClick={feed.refresh}>Tentar novamente</button></div>;

  return <section aria-label={'Promoções de ' + account.name}>
    <div className={styles.toolbar}>
      <div role="group" aria-label="Visualização" className={styles.segment}>
        {(Object.keys(views) as View[]).map(key => <button key={key} aria-pressed={view === key}
          onClick={() => { if (view !== key) { setView(key); update(freshFilters); } }}>{views[key]}</button>)}
      </div>
      <div className={styles.actions}>
        {!canWrite && <span>Somente consulta e simulação</span>}
        <button className={styles.link} onClick={feed.refresh} disabled={feed.loadingItems}>
          <RefreshCw size={15} className={feed.loadingItems ? 'animate-spin motion-reduce:animate-none' : ''} />Atualizar
        </button>
        <a href="https://vendedores.mercadolivre.com.br/anuncios/lista/promos" target="_blank" rel="noopener noreferrer">
          Abrir no Mercado Livre <ArrowUpRight size={16} />
        </a>
      </div>
    </div>

    {feed.partial && <div className={styles.notice} role="alert">O Mercado Livre retornou uma lista parcial de campanhas.
      <button className={styles.link} disabled={feed.loadingItems} onClick={feed.refresh}>Consultar de novo</button></div>}
    {view === 'quick' ? <>
      <Summary groups={results} partial={partial} />
      <div className={styles.overview}>
        <Recommendations groups={groups} now={now} selected={filters.task}
          choose={task => update({ ...freshFilters, task, sort: filters.sort })} />
        <PromotionCalendar campaigns={campaigns} now={now} selected={filters.campaign} choose={choose} />
      </div>
    </> : <CampaignList campaigns={campaigns} groups={groups} selected={filters.campaign} choose={choose} coupons={view === 'coupons'} />}

    {campaigns.length > 0 && <>
      <PromotionFilters campaigns={campaigns} filters={filters} update={update} groups={groups} total={results.length} partial={partial} />
      {(feed.loadingItems || pending.length > 0 || failed.length > 0 || (incomplete && !partial)) && <div role="status" className={styles.progress}>
        {feed.loadingItems ? 'Carregando ofertas… ' : ''}
        {partial ? 'Totais parciais. ' + count(selected.length - pending.length - failed.length) + ' de ' + count(selected.length) + ' campanhas completas nos filtros.'
          : 'Há campanhas em outros filtros com páginas pendentes.'}
        {!feed.loadingItems && pending.length > 0 && more}
        {!feed.loadingItems && incomplete && !partial && <button className={styles.link} onClick={() => update(freshFilters)}>Ver todas</button>}
      </div>}
      {failed.length > 0 && <div className={styles.notice} role="alert">
        <ul>{failed.map(c => <li key={campaignKey(c)}>{c.name} · {feed.pages[campaignKey(c)].error}</li>)}</ul>
        <button className={styles.link} disabled={feed.loadingItems} onClick={() => feed.loadMore(failed, true)}>Recarregar campanhas com falha</button>
      </div>}
      {warnings.length > 0 && <details className={styles.notice}><summary>Avisos do Mercado Livre ({warnings.length})</summary>
        {warnings.map((text, i) => <p key={i}>{text}</p>)}</details>}
      {results.length ? <ListingOffers groups={results.slice(0, visible)} comparing={filters.task === 'compare'} canWrite={canWrite} onCost={g => setEditing(g.itemId)}
        onView={(row, button) => setActive({ row, button })} />
        : feed.loadingItems ? <Loading label="Buscando anúncios…" /> : <div className={styles.empty}>
          <h2>{partial ? 'Ainda não há anúncios neste recorte' : 'Nenhum anúncio encontrado'}</h2>
          <p>{partial ? 'A consulta está incompleta. Carregue as outras páginas ou reveja os filtros.' : 'Revise os filtros ou consulte outra campanha.'}</p>
        </div>}
      <div className={styles.pager}>
        {visible < results.length && <button className={styles.link} onClick={() => setVisible(v => v + batch)}>Mostrar mais anúncios ({count(results.length - visible)})</button>}
        {pending.length > 0 && results.length > batch && more}
      </div>
    </>}
    {view === 'quick' && campaigns.length === 0 && <p className={styles.empty}>Nenhuma campanha recebida nesta conta.</p>}
    {costGroup && <CostDialog group={costGroup} close={() => setEditing('')} save={amount => {
      const next = { ...costs };
      if (amount === undefined) delete next[costGroup.itemId];
      else next[costGroup.itemId] = amount;
      setCosts(next);
      setEditing('');
    }} />}
    {active && <PromotionPreviewDialog account={account} campaign={active.row.campaign} item={active.row.item}
      initialCost={costs[active.row.item.itemId]} canCheckStatus={canCheckStatus} returnFocusTo={active.button}
      fallbackFocusId="promotion-search" onClose={refresh => { setActive(null); if (refresh) feed.refresh(); }} />}
  </section>;
}
