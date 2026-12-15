'use client';

import { useId, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRight, BadgePercent, Boxes, ChevronDown, Clock3, Factory, Info,
  ListFilter, RefreshCw, Search, Settings2, Store,
} from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { mlTime, type PromotionAccount } from '@/lib/ml-promotions';
import type { SupplyGroup, SupplyOffer } from '@/lib/promotion-supply';
import { PublicationThumb, safeThumbnail } from './ListingOffers';
import PromotionPreviewDialog from './PromotionPreviewDialog';
import SupplyOfferComparison from './SupplyOfferComparison';
import { count, dateTime, normalizeSearch } from './promotion-display';
import { useSupplyOpportunities } from './useSupplyOpportunities';
import central from './central.module.css';
import styles from './supply-opportunities.module.css';

export type SupplyCriteria = { reserveDays: number; excessDays: number; project: boolean };
export const defaultSupplyCriteria: SupplyCriteria = { reserveDays: 30, excessDays: 45, project: false };

const tasks = {
  all: { title: 'Todos os produtos', icon: Boxes, match: () => true },
  now: { title: 'Promover agora', icon: BadgePercent, match: (group: SupplyGroup) => group.kind === 'now' },
  production: { title: 'Em produção', icon: Factory, match: (group: SupplyGroup) => (group.inProduction ?? 0) > 0 },
  slow: { title: 'Estoque parado', icon: Clock3, match: (group: SupplyGroup) => group.kind === 'slow' },
  risk: { title: 'Risco de ruptura', icon: AlertTriangle, match: (group: SupplyGroup) => group.belowReserve },
};

const recommendations: Record<SupplyGroup['kind'], string> = {
  now: 'Promover agora',
  later: 'Aguardar produção',
  projected: 'Após a entrada',
  slow: 'Estoque parado',
  risk: 'Risco de ruptura',
  hold: 'Manter estoque',
  full: 'Avaliar o Full',
  review: 'Conferir dados',
};

const orders = {
  rank: 'Melhores oportunidades',
  coverage: 'Maior cobertura',
  available: 'Maior estoque',
  inProduction: 'Maior produção',
};

const supplyFilters = {
  all: 'Todos os vínculos',
  full: 'Com anúncios Full',
  review: 'Dados a conferir',
};

const batch = 25;
const daysFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const dayFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' });
const units = (value: number | null) => value === null ? '—' : count(value) + ' un.';
const plural = (value: number, singular: string, multiple: string) => count(value) + ' ' + (value === 1 ? singular : multiple);

function saleDate(value: string | null) {
  const time = value ? mlTime(value) : NaN;
  return Number.isFinite(time) ? dayFormat.format(time) : null;
}

type Task = keyof typeof tasks;
type Sort = keyof typeof orders;
type SupplyFilter = keyof typeof supplyFilters;

type Props = {
  accounts: PromotionAccount[];
  singleAccount?: PromotionAccount;
  costs: Record<string, number>;
  canReadProduction: boolean;
  initialSearch?: string;
  initialGroup?: string;
  criteria: SupplyCriteria;
  setCriteria: (value: SupplyCriteria) => void;
  selectAccount: (id: string, selection: { search: string; groupKey: string }) => void;
};

export default function SupplyOpportunities({ accounts, singleAccount, costs, canReadProduction, initialSearch = '', initialGroup = '', criteria, setCriteria, selectAccount }: Props) {
  const [task, setTask] = useState<Task>('all');
  const [search, setSearch] = useState(initialSearch);
  const [sort, setSort] = useState<Sort>('rank');
  const [supplyFilter, setSupplyFilter] = useState<SupplyFilter>('all');
  const [opened, setOpened] = useState(initialGroup);
  const [visible, setVisible] = useState(batch);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [active, setActive] = useState<{ offer: SupplyOffer; button: HTMLButtonElement } | null>(null);
  const criteriaId = useId();
  const project = canReadProduction && criteria.project;
  const feed = useSupplyOpportunities(accounts, { ...criteria, project });
  const initialLoading = feed.loading && !feed.groups.length;
  const query = normalizeSearch(search.replace(/^\s*#/, ''));
  const candidates = useMemo(() => feed.groups.filter(group => {
    const matchesSupply = supplyFilter === 'all' || (supplyFilter === 'full' ? group.fullCount > 0 : group.kind === 'review');
    return matchesSupply && (!query || [group.title, group.sku].some(value => value && normalizeSearch(value).includes(query))
      || group.offers.some(({ item }) => normalizeSearch(item.itemId).includes(query) || normalizeSearch(item.title).includes(query)));
  }), [feed.groups, query, supplyFilter]);
  const results = candidates.filter(tasks[task].match);
  if (sort !== 'rank') results.sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));

  function resetPage() {
    setOpened('');
    setVisible(batch);
  }

  function changeCriteria(changes: Partial<SupplyCriteria>) {
    setCriteria({ ...criteria, ...changes });
    setTask('all');
    resetPage();
  }

  function clearFilters() {
    setSearch('');
    setSort('rank');
    setSupplyFilter('all');
    setTask('all');
    resetPage();
  }

  function openPreview(offer: SupplyOffer, button: HTMLButtonElement) {
    if (singleAccount?.accountId === offer.accountId && offer.eligible && offer.item.actions.includes('join')) setActive({ offer, button });
  }

  const from = saleDate(feed.from);
  const to = saleDate(feed.to);
  const hasFilters = !!query || task !== 'all' || supplyFilter !== 'all';
  const unavailable = canReadProduction ? 'Dados indisponíveis' : 'Sem acesso à produção';

  return <section className={styles.opportunities} aria-labelledby="supply-heading">
    <div className={styles.panel}>
      <div className={styles.heading}>
        <h2 id="supply-heading">Oportunidades por produto</h2>
        <div className={styles.controls}>
          <button type="button" className={central.link} aria-expanded={criteriaOpen} aria-controls={criteriaOpen ? criteriaId : undefined}
            onClick={() => setCriteriaOpen(open => !open)}>
            <Settings2 size={16} aria-hidden="true" /> Critérios <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button type="button" className={central.link} disabled={feed.loading} onClick={feed.refresh}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        </div>
      </div>
      {criteriaOpen && <div id={criteriaId} className={styles.criteria}>
        <label>Reserva de vendas
          <select value={criteria.reserveDays} onChange={event => changeCriteria({ reserveDays: Number(event.target.value) })}>
            {[15, 30, 45, 60, 90, 180].map(value => <option key={value} value={value}>{value} dias</option>)}
          </select>
        </label>
        <label>Excesso acima de
          <select value={criteria.excessDays} onChange={event => changeCriteria({ excessDays: Number(event.target.value) })}>
            {[30, 45, 60, 90, 120, 180].map(value => <option key={value} value={value}>{value} dias</option>)}
          </select>
        </label>
        <p>A reserva considera o maior valor entre o mínimo do Bling e os dias de vendas escolhidos. Os anúncios do mesmo SKU compartilham o excedente local.</p>
        <button type="button" className={central.link}
          onClick={() => changeCriteria({ reserveDays: defaultSupplyCriteria.reserveDays, excessDays: defaultSupplyCriteria.excessDays })}>Restaurar padrão</button>
      </div>}
      <div className={styles.tasks} role="group" aria-label="Filtrar oportunidades">
        {(Object.keys(tasks) as Task[]).map(key => {
          const { title, icon: Icon, match } = tasks[key];
          return <button type="button" key={key} aria-pressed={task === key} disabled={key === 'production' && !canReadProduction}
            onClick={() => { setTask(key); resetPage(); }}>
            <Icon size={17} aria-hidden="true" /><span>{title}</span>
            <b>{initialLoading || (key === 'production' && !canReadProduction) ? '—' : count(candidates.filter(match).length)}</b>
          </button>;
        })}
      </div>
    </div>
    <div className={styles.filters}>
      <label className={`${central.search} ${styles.search}`}>
        <Search size={17} aria-hidden="true" />
        <input id="supply-search" type="search" placeholder="Buscar por produto, SKU ou anúncio" aria-label="Buscar por produto, SKU ou anúncio"
          value={search} onChange={event => { setSearch(event.target.value); resetPage(); }} />
      </label>
      <div className={styles.controls}>
        {canReadProduction && <label className={styles.toggle}>
          <Switch checked={project} onCheckedChange={value => changeCriteria({ project: value })} className="data-[state=unchecked]:bg-zinc-400" />
          Simular entrada da produção
        </label>}
        <select className={styles.control} value={supplyFilter} aria-label="Filtrar por vínculo"
          onChange={event => { setSupplyFilter(event.target.value as SupplyFilter); resetPage(); }}>
          {(Object.keys(supplyFilters) as SupplyFilter[]).map(key => <option key={key} value={key}>{supplyFilters[key]}</option>)}
        </select>
        <div className={styles.order}>
          <ListFilter size={16} aria-hidden="true" />
          <select className={styles.control} value={sort} aria-label="Ordenar produtos"
            onChange={event => { setSort(event.target.value as Sort); resetPage(); }}>
            {(Object.keys(orders) as Sort[]).filter(key => canReadProduction || key !== 'inProduction').map(key =>
              <option key={key} value={key}>{orders[key]}</option>)}
          </select>
        </div>
      </div>
    </div>
    {project && <p className={styles.hint}><Info size={16} aria-hidden="true" />Projeção com entrada integral das ordens em andamento, sem novas vendas. A prévia do Mercado Livre consulta as condições atuais.</p>}
    {!canReadProduction && <p className={styles.hint}><Info size={16} aria-hidden="true" />Seu acesso inclui estoque e vendas atuais. Os dados da produção exigem acesso à respectiva página.</p>}
    {(feed.loading || feed.partial || feed.hasMore) && <div className={central.progress}>
      <span role="status">{feed.loading ? (initialLoading ? 'Consultando estoque, vendas e promoções…' : 'Atualizando oportunidades…')
        : feed.partial ? 'Dados parciais. A lista e os totais podem mudar após nova consulta.' : 'Há mais páginas de ofertas.'}</span>
      {feed.hasMore && <button type="button" className={central.link} disabled={feed.loading} onClick={feed.loadMore}>Carregar mais ofertas</button>}
      {feed.partial && !feed.hasMore && <button type="button" className={central.link} disabled={feed.loading} onClick={feed.refresh}>Tentar novamente</button>}
    </div>}
    {feed.warnings.length > 0 && <details className={central.notice} open={!feed.loading && !feed.groups.length ? true : undefined}>
      <summary>Avisos sobre os dados ({count(feed.warnings.length)})</summary>
      <ul>{feed.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
    </details>}
    <section className={styles.panel} aria-label="Produtos">
      <div className={`${styles.grid} ${styles.columns}`} aria-hidden="true">
        <span>Produto</span><span>{project ? 'Saldo projetado' : 'Estoque Bling'}</span>
        <span>Em produção</span><span>Cobertura</span><span>Recomendação</span><span />
      </div>
      {results.slice(0, visible).map(group => <ProductRow key={group.key}
        group={group} isOpen={opened === group.key} project={project} productionUnavailable={unavailable}
        toggle={() => setOpened(opened === group.key ? '' : group.key)}
        accounts={accounts} singleAccount={singleAccount} costs={costs} selectAccount={selectAccount} openPreview={openPreview} />)}
      {!results.length && <div className={styles.empty}>
        <h3>{feed.loading ? 'Carregando produtos…' : hasFilters ? 'Nenhum produto para estes filtros' : 'Nenhum produto disponível na consulta'}</h3>
        {hasFilters && <button type="button" className={central.link} onClick={clearFilters}>Limpar filtros</button>}
      </div>}
      {results.length > visible && <div className={styles.empty}>
        <button type="button" className={central.link} onClick={() => setVisible(value => value + batch)}>Mostrar mais produtos ({count(results.length - visible)})</button>
      </div>}
      <footer className={styles.footer}>
        <span aria-live="polite">{!initialLoading && <>{plural(results.length, 'produto', 'produtos')} · {plural(results.reduce((total, group) => total + group.listingCount, 0), 'anúncio', 'anúncios')} · </>}
          {plural(accounts.length, 'conta', 'contas')}{feed.partial && !initialLoading && ' · Totais parciais'}</span>
        <span>Reserva de {criteria.reserveDays} dias · Excesso acima de {criteria.excessDays} dias</span>
      </footer>
    </section>
    <p className={styles.sources}><Info size={15} aria-hidden="true" />
      <span>Saldo do estoque local no Bling. Anúncios Full usam saldo separado.
        {from && to && ` Vendas por SKU de ${from} a ${to}.`}
        {feed.asOf && ` Consulta de ${dateTime(feed.asOf)}.`}
      </span>
    </p>
    {active && singleAccount && <PromotionPreviewDialog account={singleAccount} campaign={active.offer.campaign} item={active.offer.item}
      simulationOnly onlyOperation="join" stockLimit={active.offer.limit ?? undefined} initialCost={costs[active.offer.item.itemId]} canCheckStatus={false}
      returnFocusTo={active.button} fallbackFocusId="supply-search" onClose={() => setActive(null)} />}
  </section>;
}

function ProductRow({ group, isOpen, project, productionUnavailable, toggle, accounts, singleAccount, costs, selectAccount, openPreview }: {
  group: SupplyGroup; isOpen: boolean; project: boolean; productionUnavailable: string; toggle: () => void;
  accounts: PromotionAccount[]; singleAccount?: PromotionAccount; costs: Record<string, number>;
  selectAccount: Props['selectAccount']; openPreview: (offer: SupplyOffer, button: HTMLButtonElement) => void;
}) {
  const id = useId();
  const thumbnail = safeThumbnail(group.thumbnail);
  const title = group.title || group.sku || group.offers[0]?.item.itemId || 'Produto sem identificação';
  const coverage = group.coverage === null ? '—' : daysFormat.format(group.coverage) + ' dias';
  const summary = group.kind === 'full' ? 'Estoque separado'
    : group.kind === 'review' ? null
      : group.belowReserve && group.keep !== null && group.available !== null
        ? `Faltam ${units(Math.max(0, group.keep - group.available))} para a reserva`
        : (group.extra ?? 0) > 0 && group.kind !== 'hold' ? `${units(group.extra)} excedentes` : null;

  return <article aria-labelledby={id + '-title'}>
    <div className={`${styles.grid} ${styles.line}`}>
      <div className={styles.product}>
        <PublicationThumb key={thumbnail} url={thumbnail} alt="" />
        <div>
          <h3 id={id + '-title'}>{title}</h3>
          <small>{group.sku ? 'SKU ' + group.sku : 'SKU a conferir'}</small>
          <small>{plural(group.listingCount, 'anúncio', 'anúncios')}{group.fullCount > 0 && ' · ' + count(group.fullCount) + ' Full'}</small>
        </div>
      </div>
      <Metric label={project ? 'Saldo projetado' : 'Estoque Bling'} value={units(group.available)}
        detail={group.projected ? units(group.stock) + ' hoje' : group.minimum !== null ? 'Mínimo ' + count(group.minimum) : undefined} />
      <Metric label="Em produção" value={(group.inProduction ?? 0) > 0 ? '+' + units(group.inProduction) : '—'}
        detail={group.inProduction === null ? productionUnavailable : group.inProduction === 0 ? 'Sem ordem em andamento' : undefined} />
      <Metric label="Cobertura" value={coverage} detail={group.sold === null ? undefined : group.sold === 0 ? 'Sem vendas no período' : units(group.sold) + ' vendidas'} />
      <div className={styles.outcome}>
        <strong data-kind={group.kind}>{recommendations[group.kind]}</strong>
        {summary && <small>{summary}</small>}
      </div>
      <button type="button" className={group.kind === 'now' && !isOpen ? central.primary : central.link}
        aria-expanded={isOpen} aria-controls={isOpen ? id + '-details' : undefined} aria-describedby={id + '-title'} onClick={toggle}>
        {isOpen ? 'Fechar' : group.kind === 'now' || group.kind === 'projected' ? 'Ver ofertas' : 'Ver detalhes'}
        <ChevronDown size={15} aria-hidden="true" className={isOpen ? 'rotate-180' : undefined} />
      </button>
    </div>
    {isOpen && <div id={id + '-details'} className={styles.detail}>
      <div className={styles.explanation}>
        <h3>Por que essa recomendação?</h3>
        <p>{group.reason}</p>
        <dl>
          <div><dt>Vendas no período</dt><dd>{units(group.sold)}</dd></div>
          <div><dt>Reserva protegida</dt><dd>{units(group.keep)}</dd></div>
          <div><dt>Saldo local de hoje</dt><dd>{units(group.stock)}</dd></div>
          {group.stock !== null && group.inProduction !== null && <div><dt>Saldo após a produção</dt><dd>{units(group.stock + group.inProduction)}</dd></div>}
        </dl>
      </div>
      <div className={styles.comparison}>
        <h3>Ofertas por conta</h3>
        {accounts.map(account => {
          const offers = group.offers.filter(offer => offer.accountId === account.accountId);
          if (!offers.length) return null;
          const local = new Set(offers.filter(({ item }) => item.logistics === 'local').map(({ item }) => item.itemId)).size;
          const full = new Set(offers.filter(({ item }) => item.logistics === 'full').map(({ item }) => item.itemId)).size;
          const canSelect = !singleAccount && offers.some(offer => offer.eligible && offer.item.actions.includes('join'));
          return <div key={account.accountId} className={styles.store}>
            <div className={styles.storeHeading}>
              <h4><Store size={15} aria-hidden="true" />{account.name}</h4>
              <small>{[local > 0 && local + ' com estoque local', full > 0 && full + ' Full'].filter(Boolean).join(' · ')}</small>
              {canSelect && <button type="button" className={central.link} aria-label={'Selecionar conta ' + account.name}
                onClick={() => selectAccount(account.accountId, { search: group.sku || offers[0].item.itemId, groupKey: group.key })}>
                Selecionar conta <ArrowRight size={15} aria-hidden="true" />
              </button>}
            </div>
            <SupplyOfferComparison offers={offers} singleAccount={!!singleAccount} costs={costs} openPreview={openPreview} />
          </div>;
        })}
      </div>
    </div>}
  </article>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <div className={styles.metric}>
    <small className={styles.mobileLabel}>{label}</small><strong>{value}</strong>{detail && <small>{detail}</small>}
  </div>;
}
