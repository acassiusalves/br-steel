'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Building2, ChevronRight, RefreshCw, Store } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { rankOpportunity, type PromotionAccount, type PromotionsResult } from '@/lib/ml-promotions';
import PromotionPreviewDialog from './PromotionPreviewDialog';
import { PromotionStatusLookup } from './PromotionStatus';
import { CampaignList, PromotionCalendar, Recommendations, Summary } from './PromotionOverview';
import { CostDialog, PromotionFilters } from './PromotionFilters';
import ListingOffers from './ListingOffers';
import SupplyOpportunities, { defaultSupplyCriteria, type SupplyCriteria } from './SupplyOpportunities';
import { campaignKey, count, errorText, requestPromotion } from './promotion-display';
import { freshFilters, groupRows, selectGroups, type Filters } from './promotion-view';
import { usePromotionPayouts } from './usePromotionPayouts';
import { usePromotionFeed } from './usePromotionFeed';
import { useOfferJoin, type OfferDetails } from './useOfferJoin';
import styles from './central.module.css';

const views = { quick: 'Visão geral', opportunities: 'Oportunidades', campaigns: 'Campanhas' } as const;
type CentralView = keyof typeof views;
const allAccounts = ':all';
const noAccounts: PromotionAccount[] = [];
const batch = 25;
type Accounts = Extract<PromotionsResult, { action: 'accounts' }>;
type OpportunitySelection = { search: string; groupKey: string };

export default function PromotionsClient() {
  const { isAuthenticated, user } = useAuth();
  return (
    <DashboardLayout>
      {isAuthenticated && user && <PromotionAccounts key={user.id} />}
    </DashboardLayout>
  );
}

function PromotionAccounts() {
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<CentralView>('quick');
  const [opportunitySelection, setOpportunitySelection] = useState<OpportunitySelection>();
  const [criteria, setCriteria] = useState(defaultSupplyCriteria);
  const focusView = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void requestPromotion<'accounts'>({ action: 'accounts' }, controller.signal)
      .then(value => { if (!controller.signal.aborted) setAccounts(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (focusView.current) document.getElementById(selected ? 'promotion-view-' + view : 'choose-account')?.focus();
    focusView.current = false;
  }, [view, selected]);

  const connected = useMemo(() => accounts?.accounts.filter(entry => entry.connected) ?? noAccounts, [accounts]);
  const account = connected.find(entry => entry.accountId === selected);
  const opportunities = view === 'opportunities';
  const aggregate = selected === allAccounts;
  const canCompareAccounts = accounts?.canAnalyze && connected.length > 1;
  const scope = useMemo(() => aggregate ? connected : account ? [account] : noAccounts, [aggregate, account, connected]);

  function selectAccount(value: string, selection?: OpportunitySelection) {
    if (!selected) focusView.current = true;
    setSelected(value);
    setOpportunitySelection(selection);
    if (value === allAccounts) setView('opportunities');
  }

  function selectView(value: CentralView) {
    if (value === view) return;
    focusView.current = true;
    setView(value);
    setOpportunitySelection(undefined);
    if (aggregate && value !== 'opportunities') setSelected('');
  }

  const tabs = <div role="group" aria-label="Visualização" className={styles.segment}>
    {(Object.keys(views) as CentralView[]).filter(key => key !== 'opportunities' || accounts?.canAnalyze)
      .map(key => <button key={key} id={'promotion-view-' + key} aria-pressed={view === key}
        onClick={() => selectView(key)}>{views[key]}</button>)}
  </div>;

  return <div className={styles.central}>
    <div className={styles.width}>
      <header className={styles.top}>
        <h1>Central de promoções</h1>
        {selected && <Select value={selected} onValueChange={id => selectAccount(id)}>
          <SelectTrigger id="promotion-account" className="h-9 w-full min-w-0 gap-2 rounded-md bg-card sm:w-64 [&>span]:truncate" aria-label="Conta Mercado Livre">
            <Store size={16} className="shrink-0" aria-hidden="true" /><SelectValue placeholder="Escolha a conta" />
          </SelectTrigger>
          <SelectContent>
            {canCompareAccounts && <SelectItem value={allAccounts}>Todas as contas</SelectItem>}
            {accounts?.accounts.map(entry => (
              <SelectItem key={entry.accountId} value={entry.accountId} disabled={!entry.connected}>
                {entry.name}{entry.connected ? '' : ' (desconectada)'}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>}
      </header>
      {error ? <div className={styles.notice} role="alert">{error}
        <button className={styles.link} onClick={() => { setError(''); setRevision(n => n + 1); }}>Tentar novamente</button></div>
        : !accounts ? <Loading label="Consultando contas conectadas…" />
        : <>
          {opportunities && selected && <div className={styles.toolbar}>{tabs}</div>}
          {scope.length === 0
            ? <section className={styles.accounts}>
              <h2 id="choose-account" tabIndex={-1}>{connected.length ? 'Escolha uma conta do Mercado Livre' : 'Nenhuma conta conectada'}</h2>
              {!connected.length && <p>Conecte uma conta do Mercado Livre para consultar promoções.</p>}
              {canCompareAccounts && <button onClick={() => selectAccount(allAccounts)}>
                <Building2 size={20} aria-hidden="true" /><span>Todas as contas<small>Comparar oportunidades por produto</small></span><ChevronRight size={18} aria-hidden="true" />
              </button>}
              {accounts.accounts.map(entry => <button key={entry.accountId} disabled={!entry.connected} onClick={() => selectAccount(entry.accountId)}>
                <Store size={20} aria-hidden="true" /><span>{entry.name}<small>{entry.connected ? 'Conta ' + entry.accountId : 'Desconectada'}</small></span>
                {entry.connected && <ChevronRight size={18} aria-hidden="true" />}
              </button>)}
            </section> : <AccountCentral key={selected} accounts={scope} account={account} view={view}
              canWrite={accounts.canWrite} canCheckStatus={accounts.canCheckStatus} canReadProduction={accounts.canReadProduction}
              initialSelection={opportunitySelection} criteria={criteria} setCriteria={setCriteria} tabs={tabs}
              selectAccount={(id, selection) => {
                document.getElementById('promotion-account')?.focus();
                selectAccount(id, selection);
              }} />}
        </>}
      {accounts?.canCheckStatus && account && !opportunities && <PromotionStatusLookup />}
    </div>
  </div>;
}

function Loading({ label }: { label: string }) {
  return <div className={styles.loading} role="status"><span>{label}</span><div /><div /></div>;
}

function AccountCentral({ accounts, account, view, canReadProduction, initialSelection, criteria, setCriteria, tabs, selectAccount, canWrite, canCheckStatus }: {
  accounts: PromotionAccount[]; account?: PromotionAccount; view: CentralView; canReadProduction: boolean;
  initialSelection?: OpportunitySelection; criteria: SupplyCriteria; setCriteria: (value: SupplyCriteria) => void; tabs: ReactNode;
  selectAccount: (id: string, selection: OpportunitySelection) => void; canWrite: boolean; canCheckStatus: boolean;
}) {
  const [costs, setCosts] = useState<Record<string, number>>({});

  return view === 'opportunities' ? <SupplyOpportunities accounts={accounts} singleAccount={account} costs={costs}
    canReadProduction={canReadProduction} initialSearch={initialSelection?.search} initialGroup={initialSelection?.groupKey}
    criteria={criteria} setCriteria={setCriteria} selectAccount={selectAccount} />
    : account && <AccountPromotions account={account} view={view} tabs={tabs} canWrite={canWrite}
      canCheckStatus={canCheckStatus} costs={costs} setCosts={setCosts} />;
}

function AccountPromotions({ account, view, tabs, canWrite, canCheckStatus, costs, setCosts }: {
  account: PromotionAccount; view: Exclude<CentralView, 'opportunities'>; tabs: ReactNode; canWrite: boolean; canCheckStatus: boolean;
  costs: Record<string, number>; setCosts: (costs: Record<string, number>) => void;
}) {
  const feed = usePromotionFeed(account.accountId);
  const [filters, setFilters] = useState(freshFilters);
  const [previousView, setPreviousView] = useState(view);
  const [editing, setEditing] = useState('');
  const [visible, setVisible] = useState(batch);
  const [active, setActive] = useState<OfferDetails | null>(null);
  const direct = useOfferJoin(account, canWrite, feed.refresh, setActive);
  const [now, setNow] = useState(() => Date.now());

  if (previousView !== view) {
    setPreviousView(view);
    setFilters(freshFilters);
    setVisible(batch);
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const campaigns = feed.campaigns;
  const rows = useMemo(() => campaigns.flatMap(campaign =>
    (feed.pages[campaignKey(campaign)]?.items ?? []).map(item => ({ campaign, item, rank: rankOpportunity(item, campaign, now) }))),
  [campaigns, feed.pages, now]);
  const groups = useMemo(() => groupRows(rows, costs), [rows, costs]);
  const filtered = useMemo(() => selectGroups(groups, filters, now), [groups, filters, now]);
  const sortByMargin = filters.sort === 'margin';
  const targets = sortByMargin ? filtered : filtered.slice(0, visible);
  const { quotedItem, loading: quoting } = usePromotionPayouts(account.accountId,
    targets.flatMap(group => group.rows), feed.revision);
  const quoted = targets.map(group => ({
    ...group, rows: group.rows.map(row => ({ ...row, item: quotedItem(row) })),
  }));
  const results = sortByMargin ? selectGroups(quoted, filters, now) : [...quoted, ...filtered.slice(visible)];
  const costGroup = editing && results.find(g => g.itemId === editing);
  const selected = campaigns.filter(c => (!filters.type || filters.type === c.type) && (!filters.campaign || filters.campaign === campaignKey(c)));
  const failed = selected.filter(c => feed.pages[campaignKey(c)]?.error);
  const pending = selected.filter(c => {
    const page = feed.pages[campaignKey(c)];
    return !page || (page.nextCursor && !page.error);
  });
  const partial = !!(feed.partial || pending.length || failed.length);
  const warnings = new Map<string, Set<string>>();
  for (const campaign of selected) {
    for (const warning of feed.pages[campaignKey(campaign)]?.warnings ?? []) {
      const names = warnings.get(warning) ?? new Set<string>();
      names.add(campaign.name);
      warnings.set(warning, names);
    }
  }
  const incomplete = campaigns.some(c => !feed.pages[campaignKey(c)] || feed.pages[campaignKey(c)].nextCursor || feed.pages[campaignKey(c)].error);
  const update = (changes: Partial<Filters>) => {
    setFilters(previous => ({ ...previous, ...changes }));
    setVisible(batch);
  };
  const choose = (campaign: string) => update({ ...freshFilters, campaign, sort: filters.sort });
  const more = <button className={styles.link} disabled={feed.loadingItems} onClick={() => feed.loadMore(selected, false)}>Carregar mais páginas</button>;
  const label = 'Promoções de ' + account.name;
  const toolbar = <div className={styles.toolbar}>
    {tabs}
    <button className={styles.link} onClick={feed.refresh} disabled={feed.loadingItems || feed.loadingCampaigns || !!direct.busy}>
      <RefreshCw size={15} aria-hidden="true" className={feed.loadingItems || feed.loadingCampaigns ? 'animate-spin motion-reduce:animate-none' : ''} />Atualizar
    </button>
  </div>;

  if (feed.loadingCampaigns || feed.error) return <section aria-label={label}>
    {toolbar}
    {feed.loadingCampaigns ? <Loading label="Consultando campanhas da conta…" /> : <div className={styles.notice} role="alert">{feed.error}
      <button className={styles.link} onClick={feed.refresh}>Tentar novamente</button></div>}
  </section>;

  return <section aria-label={label}>
    {toolbar}
    {feed.partial && <div className={styles.notice} role="alert">O Mercado Livre retornou uma lista parcial de campanhas.
      <button className={styles.link} disabled={feed.loadingItems} onClick={feed.refresh}>Consultar de novo</button></div>}
    {campaigns.length === 0 && <p className={styles.empty}>Nenhuma campanha recebida nesta conta.</p>}
    {campaigns.length > 0 && (view === 'quick' ? <>
      <Summary groups={results} partial={partial} />
      <div className={styles.overview}>
        <Recommendations groups={groups} now={now} selected={filters.task}
          choose={task => update({ ...freshFilters, task, sort: filters.sort })} />
        <PromotionCalendar campaigns={campaigns} now={now} selected={filters.campaign} choose={choose} />
      </div>
    </> : <CampaignList campaigns={campaigns} groups={groups} selected={filters.campaign} choose={choose} />)}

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
      {warnings.size > 0 && <ul className={styles.notice} aria-label="Pendências da consulta">
        {Array.from(warnings, ([text, names]) => <li key={text}>
          <strong>{Array.from(names).join(', ')}</strong> · {text}
        </li>)}
      </ul>}
      {sortByMargin && quoting && <p className={styles.progress} role="status">Calculando as margens para ordenar os anúncios…</p>}
      {results.length ? <ListingOffers groups={results.slice(0, visible)} comparing={filters.task === 'compare'} canWrite={canWrite} direct={direct} onCost={g => setEditing(g.itemId)}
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
    {costGroup && <CostDialog group={costGroup} close={() => setEditing('')} save={amount => {
      const next = { ...costs };
      if (amount === undefined) delete next[costGroup.itemId];
      else next[costGroup.itemId] = amount;
      setCosts(next);
      setEditing('');
    }} />}
    {active && <PromotionPreviewDialog account={account} campaign={active.row.campaign} item={active.row.item}
      receipt={active.receipt} notice={active.notice}
      initialCost={costs[active.row.item.itemId]} canCheckStatus={canCheckStatus} returnFocusTo={active.button}
      fallbackFocusId="promotion-search" onClose={refresh => { setActive(null); if (refresh) feed.refresh(); }} />}
  </section>;
}
