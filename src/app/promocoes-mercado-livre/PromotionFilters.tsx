'use client';

import { useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { pricing, promotionTypeLabel, type Campaign } from '@/lib/ml-promotions';
import { campaignKey, count, money, percent, promotionCost, statusLabel } from './promotion-display';
import { freshFilters, sortLabels, taskLabels, type Filters, type OfferGroup, type Sort } from './promotion-view';
import styles from './central.module.css';

type Props = {
  campaigns: Campaign[]; filters: Filters; update: (changes: Partial<Filters>) => void;
  groups: OfferGroup[]; total: number; partial: boolean;
};
const listingLabels = { active: 'Ativos', paused: 'Pausados' };
const values = (set: string[]) => [...new Set(set)].sort();
const labelFor = (key: string) => key === 'candidate' ? 'Candidatos' : statusLabel(key);

export function PromotionFilters({ campaigns, filters, update, groups, total, partial }: Props) {
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(false);
  const types = values(campaigns.map(c => c.type));
  const statuses = values([...groups.flatMap(group => group.rows.map(row => row.item.status)), filters.status].filter(Boolean));
  const selected = campaigns.find(campaign => campaignKey(campaign) === filters.campaign);
  const extra = [
    { label: selected?.name ?? filters.campaign, clear: { campaign: '' } },
    { label: filters.type && promotionTypeLabel(filters.type), clear: { type: '' } },
    { label: filters.task && taskLabels[filters.task], clear: { task: '' as const } },
    { label: filters.listing && listingLabels[filters.listing as keyof typeof listingLabels], clear: { listing: '' } },
    { label: filters.sort !== 'priority' && sortLabels[filters.sort], clear: { sort: 'priority' as const } },
  ].filter(item => item.label);
  return <div className={styles.filters}>
    <div className={styles.tools}>
      <div className={styles.search}>
        <Search size={17} aria-hidden />
        <input id="promotion-search" type="search" aria-label="Buscar por título, SKU ou número do anúncio"
          placeholder="Título, SKU ou nº do anúncio" value={filters.query} onChange={e => update({ query: e.target.value })} />
      </div>
      <Dialog open={open} onOpenChange={value => { if (value) setDraft(filters); setOpen(value); }}>
        <DialogTrigger className={styles.filterButton}><SlidersHorizontal size={17} /> Filtrar e ordenar</DialogTrigger>
        <DialogContent className={styles.modal}>
          <DialogTitle>Filtrar e ordenar</DialogTitle>
          <DialogDescription>Os filtros se aplicam aos anúncios já carregados desta conta.</DialogDescription>
          <form onSubmit={e => { e.preventDefault(); update(draft); setOpen(false); }}>
            <label>Ordenar por<select value={draft.sort} onChange={e => setDraft({ ...draft, sort: e.target.value as Sort })}>
              {Object.entries(sortLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Tipo de promoção<select value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value, campaign: '' })}>
              <option value="">Todos os tipos</option>
              {types.map(type => <option key={type} value={type}>{promotionTypeLabel(type)}</option>)}
            </select></label>
            <label>Campanha<select value={draft.campaign} onChange={e => setDraft({ ...draft, campaign: e.target.value })}>
              <option value="">Todas as campanhas</option>
              {campaigns.filter(c => !draft.type || c.type === draft.type).map(c => <option key={campaignKey(c)} value={campaignKey(c)}>{c.name} · {c.promotionId}</option>)}
            </select></label>
            <label>Status das ofertas<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}>
              <option value="">Todos os status</option>
              {statuses.map(status => <option key={status} value={status}>{labelFor(status)}</option>)}
            </select></label>
            <label>Status dos anúncios<select value={draft.listing} onChange={e => setDraft({ ...draft, listing: e.target.value })}>
              <option value="">Ativos e pausados</option>
              {Object.entries(listingLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <footer><button type="button" className={styles.link} onClick={() => setDraft(freshFilters)}>Limpar filtros</button>
              <button className={styles.primary}>Aplicar</button></footer>
          </form>
        </DialogContent>
      </Dialog>
      <span aria-live="polite" className={styles.total}>{count(total)} {total === 1 ? 'anúncio' : 'anúncios'}{partial && ' até agora'}</span>
      <Dialog>
        <DialogTrigger className={styles.link}>Como comparar as margens</DialogTrigger>
        <DialogContent className={styles.modal}>
          <DialogTitle>Margem estimada por anúncio</DialogTitle>
          <DialogDescription>Quando o Bling informa o custo do produto, a porcentagem inicial ainda não desconta frete, tarifa e outras despesas. Use “Completar custo” para incluí-las. Sem referência do Bling, informe o custo total por unidade.</DialogDescription>
          <p>A comparação usa o mesmo custo nas propostas daquele anúncio. Para ajustar uma tarifa ou um frete que muda com o preço, abra a simulação da oferta.</p>
          <p>A contribuição é o preço da oferta menos o custo total. A margem divide a contribuição pelo preço da oferta. O cálculo desconsidera repasses e descontos extras do Mercado Livre ao comprador.</p>
          <p>A ordenação por margem prioriza anúncios com custo total. Os valores informados ficam nesta tela até trocar de conta, recarregar ou sair.</p>
        </DialogContent>
      </Dialog>
    </div>
    <div className={styles.chips}>
      {(statuses.length > 1 || filters.status) && <select aria-label="Status das ofertas" data-active={!!filters.status} value={filters.status} onChange={e => update({ status: e.target.value })}>
        <option value="">Todos os status</option>
        {statuses.map(status => <option key={status} value={status}>{labelFor(status)}</option>)}
      </select>}
      <button aria-pressed={filters.subsidy} onClick={() => update({ subsidy: !filters.subsidy })}>Com aporte do ML</button>
      {extra.map(({ label, clear }, i) => <button aria-label={'Remover filtro ' + label} key={i} onClick={() => update(clear)}>{label}<X size={14} /></button>)}
      {Object.keys(freshFilters).some(key => filters[key as keyof Filters] !== freshFilters[key as keyof Filters]) &&
        <button className={styles.link} onClick={() => update(freshFilters)}>Limpar filtros</button>}
      <label>Só ofertas prioritárias <Switch checked={filters.priority} onCheckedChange={value => update({ priority: value })}
        className="data-[state=checked]:bg-[#2468da] data-[state=unchecked]:bg-neutral-300" /></label>
    </div>
  </div>;
}

export function CostDialog({ group, save, close }: { group: OfferGroup; save: (value?: number) => void; close: () => void }) {
  const [cost, setCost] = useState(group.unitCost?.toFixed(2).replace('.', ',') ?? '');
  const item = group.rows[0].item;
  const basis = promotionCost(item.blingProductCost, group.unitCost, cost);
  return <Dialog open onOpenChange={value => { if (!value) close(); }}>
    <DialogContent className={styles.modal}>
      <DialogTitle>Comparar margens</DialogTitle>
      <DialogDescription>{item.title} · {item.itemId}</DialogDescription>
      <form onSubmit={e => { e.preventDefault(); if (basis.total !== null) save(basis.total); }}>
        {item.blingProductCost !== undefined && <label>Produto no Bling (R$)<input readOnly value={item.blingProductCost.toFixed(2).replace('.', ',')} /></label>}
        <label>{basis.label}<input value={cost} inputMode="decimal" placeholder="0,00" aria-invalid={!basis.valid} autoComplete="off" onChange={e => setCost(e.target.value)} /></label>
        <p aria-live="polite">{basis.productOnly ? 'Comparação antes de frete, tarifa e outras despesas. Informe zero se não houver despesas adicionais.'
          : basis.total !== null ? 'Custo total por unidade de ' + money(basis.total) + ' para todas as propostas deste anúncio.'
            : 'Considere produto, frete, tarifa e demais despesas por unidade.'}</p>
        {!basis.valid && <p role="alert">Confira o valor e use até duas casas decimais.</p>}
        <div className={styles.comparison}>
          <div><strong>Promoção</strong><strong>Preço da oferta</strong><strong>{basis.productOnly ? 'Saldo bruto' : 'Contribuição'}</strong><strong>{basis.productOnly ? 'Margem bruta' : 'Margem'}</strong></div>
          {group.rows.map(({ campaign, item: offer }) => {
            const result = pricing(offer, undefined, basis.estimate);
            return <div key={campaignKey(campaign) + ':' + offer.offerId}>
              <span>{campaign.name}{offer.offerId && <small className="block break-all">{offer.offerId}</small>}</span>
              <span>{money(result.price)}</span><span>{money(result.contribution)}</span>
              <strong className={result.margin != null && result.margin < 0 ? 'text-red-700 dark:text-red-300' : undefined}>{percent(result.margin)}</strong>
            </div>;
          })}
        </div>
        <p>A estimativa usa o preço da oferta, sem repasses ou descontos extras do ML ao comprador. Nenhuma oferta será alterada.</p>
        <footer>{group.unitCost && <button type="button" className={styles.link} onClick={() => save()}>Remover custo</button>}
          <button type="submit" disabled={basis.total === null} className={styles.primary}>Usar nesta tela</button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}
