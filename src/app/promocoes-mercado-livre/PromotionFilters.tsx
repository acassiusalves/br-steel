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
  const advanced = [filters.campaign, filters.type, filters.task, filters.listing, filters.status, filters.sort !== 'priority'].filter(Boolean).length;
  return (
    <div className={styles.tools}>
      <div className={styles.search}>
        <Search size={17} aria-hidden />
        <input id="promotion-search" type="search" aria-label="Buscar por título, SKU ou número do anúncio"
          placeholder="Título, SKU ou nº do anúncio" value={filters.query} onChange={e => update({ query: e.target.value })} />
      </div>
      <Dialog open={open} onOpenChange={value => { if (value) setDraft(filters); setOpen(value); }}>
        <DialogTrigger className={styles.filterButton}><SlidersHorizontal size={17} /> Filtrar e ordenar{advanced > 0 && ' (' + advanced + ')'}</DialogTrigger>
        <DialogContent className={styles.modal}>
          <DialogTitle>Filtrar e ordenar</DialogTitle>
          <DialogDescription>Os filtros se aplicam aos anúncios já carregados desta conta.</DialogDescription>
          <form onSubmit={e => { e.preventDefault(); update(draft); setOpen(false); }}>
            {draft.task && <button type="button" className={styles.link} aria-label={'Remover filtro ' + taskLabels[draft.task]} onClick={() => setDraft({ ...draft, task: '' })}>
              {taskLabels[draft.task]} <X size={14} aria-hidden />
            </button>}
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
      <div className={styles.chips}>
        <button type="button" aria-pressed={filters.subsidy} onClick={() => update({ subsidy: !filters.subsidy })}>Com aporte do ML</button>
        <label>Só ofertas prioritárias <Switch checked={filters.priority} onCheckedChange={value => update({ priority: value })}
          className="data-[state=checked]:bg-[#2468da] data-[state=unchecked]:bg-neutral-300" /></label>
      </div>
      {Object.keys(freshFilters).some(key => filters[key as keyof Filters] !== freshFilters[key as keyof Filters]) &&
        <button type="button" className={styles.link} onClick={() => update(freshFilters)}>Limpar filtros</button>}
      <span aria-live="polite" className={styles.total}>{count(total)} {total === 1 ? 'anúncio' : 'anúncios'}{partial && ' até agora'}</span>
    </div>
  );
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
