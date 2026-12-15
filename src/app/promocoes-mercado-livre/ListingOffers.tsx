'use client';

import { useId, useState } from 'react';
import Image from 'next/image';
import { ChevronDown, ChevronUp, ImageOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { promotionEconomics } from '@/lib/promotion-payout';
import { promotionTypeLabel, type Opportunity } from '@/lib/ml-promotions';
import { cn } from '@/lib/utils';
import { campaignKey, count, dateTime, itemKey, money, percent, statusLabel } from './promotion-display';
import { offerKey, suggestedJoin, type useOfferJoin } from './useOfferJoin';
import type { OfferGroup, OfferRow } from './promotion-view';

const columns = [
  { name: 'Anúncio', width: 'w-[25%]' },
  { name: 'Promoção', width: 'w-[18%]' },
  { name: 'Desconto', width: 'w-[12%]' },
  { name: 'Preço da oferta', width: 'w-[12%]' },
  { name: 'Custo unitário', width: 'w-[13%]' },
  { name: 'Ações', width: 'w-[20%]' },
];

const textAction = 'inline-flex min-h-9 max-w-full items-center gap-1 rounded px-1.5 text-left text-xs font-semibold text-[#205ec8] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2468da] focus-visible:ring-offset-2 dark:text-blue-300 dark:focus-visible:ring-offset-slate-900';
const tableCell = 'block min-w-0 [overflow-wrap:anywhere] xl:table-cell xl:p-3 xl:align-top';
const preferredCell = 'xl:bg-[#eef4ff] dark:xl:bg-[#172840]';
const mobileCaption = 'mb-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 xl:sr-only';

type ListingOffersProps = {
  groups: OfferGroup[];
  comparing: boolean;
  canWrite: boolean;
  direct: ReturnType<typeof useOfferJoin>;
  onCost: (group: OfferGroup) => void;
  onView: (row: OfferRow, button: HTMLButtonElement) => void;
};

export default function ListingOffers({ groups, comparing, canWrite, direct, onCost, onView }: ListingOffersProps) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <table className="block w-full text-left text-[13px] text-slate-900 dark:text-slate-100 xl:table xl:table-fixed xl:border-separate xl:border-spacing-0">
        <caption className="sr-only">Promoções por anúncio</caption>
        <colgroup className="hidden xl:table-column-group">
          {columns.map((column) => <col key={column.name} className={column.width} />)}
        </colgroup>
        <thead className="sr-only xl:not-sr-only xl:sticky xl:top-14 xl:z-10">
          <tr className="bg-[#e5e5e5] text-slate-800 dark:bg-slate-800 dark:text-slate-100">
            {columns.map((column) => <th key={column.name} scope="col" className="px-3 py-3 text-[13px] font-semibold first:rounded-tl-lg last:rounded-tr-lg">{column.name}</th>)}
          </tr>
        </thead>
        {groups.map((group, index) => (
          <ListingGroup key={group.itemId + ':' + comparing} group={group} comparing={comparing} first={index === 0} canWrite={canWrite} direct={direct} onCost={onCost} onView={onView} />
        ))}
      </table>
    </div>
  );
}

function ListingGroup({ group, comparing, first, canWrite, direct, onCost, onView }: Omit<ListingOffersProps, 'groups'> & { group: OfferGroup; first: boolean }) {
  const [expanded, setExpanded] = useState(comparing);
  const detailsId = useId();
  const [primary, ...alternatives] = group.rows;
  if (!primary) return null;

  const hasAlternatives = alternatives.length > 0;
  const rowSpan = hasAlternatives ? 2 + (expanded ? alternatives.length : 0) : 1;

  return (
    <tbody className={cn('block xl:table-row-group', !first && 'border-t-[6px] border-slate-100 dark:border-slate-800 xl:border-t-0')}>
      {!first && <tr aria-hidden="true" className="hidden xl:table-row"><td colSpan={6} className="h-1.5 bg-[#f2f3f5] p-0 dark:bg-slate-800" /></tr>}
      <tr className="grid grid-cols-2 gap-x-3 gap-y-3 rounded-md bg-[#eef4ff] p-3 dark:bg-[#172840] xl:table-row xl:bg-transparent xl:p-0 dark:xl:bg-transparent">
        <th scope="rowgroup" rowSpan={rowSpan} className="col-span-2 -mx-3 -mt-3 block bg-white p-3 text-left align-top font-normal dark:bg-slate-900 xl:table-cell xl:m-0">
          <ListingPublication item={primary.item} />
        </th>
        <OfferCells row={primary} unitCost={group.unitCost} preferred canWrite={canWrite} direct={direct} onCost={() => onCost(group)} onView={onView} />
      </tr>
      {hasAlternatives && (
        <tr className="block text-center xl:table-row">
          <td colSpan={5} className="block px-3 py-0.5 xl:table-cell">
            <button
              type="button" aria-expanded={expanded} aria-controls={expanded ? alternatives.map((_, index) => `${detailsId}-${index}`).join(' ') : undefined}
              className={cn(textAction, 'justify-center text-center')} onClick={() => setExpanded((visible) => !visible)}
            >
              {expanded ? 'Recolher ofertas' : `Ver mais ofertas (${count(alternatives.length)})`}
              {expanded ? <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0" /> : <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />}
            </button>
          </td>
        </tr>
      )}
      {expanded && alternatives.map((row, index) => (
        <tr id={`${detailsId}-${index}`} key={`${campaignKey(row.campaign)}:${itemKey(row.item)}`} className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-slate-200 p-3 dark:border-slate-700 xl:table-row xl:border-t-0 xl:p-0">
          <OfferCells row={row} unitCost={group.unitCost} canWrite={canWrite} direct={direct} onView={onView} />
        </tr>
      ))}
    </tbody>
  );
}

function ListingPublication({ item }: { item: Opportunity }) {
  const thumbnail = safeThumbnail(item.thumbnail);
  return (
    <div className="flex min-w-0 items-start gap-3">
      <PublicationThumb key={thumbnail} url={thumbnail} alt={item.title || `Anúncio #${item.itemId}`} />
      <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
        <p className="text-[14px] font-semibold leading-snug">{item.title || `#${item.itemId}`}</p>
        <p className="text-xs text-slate-600 dark:text-slate-300">#{item.itemId}{item.sku ? ` · SKU ${item.sku}` : ''}</p>
        {item.originalPrice !== null && <p className="text-xs tabular-nums text-slate-600 dark:text-slate-300">Referência <span className="font-semibold text-slate-800 dark:text-slate-100">{money(item.originalPrice)}</span></p>}
        {item.stock !== null && <p className="text-xs text-slate-600 dark:text-slate-300">Estoque {count(item.stock)} un.</p>}
        {item.listingStatus === 'paused' && <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Anúncio pausado</p>}
        {(item.listingType || item.freeShipping) && (
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {[item.listingType, item.freeShipping && 'Frete grátis'].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}

export function safeThumbnail(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'mlstatic.com' || url.hostname.endsWith('.mlstatic.com'))) return url.href;
  } catch {
    return null;
  }
  return null;
}

export function PublicationThumb({ url, alt }: { url: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
      {url && !failed ? (
        <Image unoptimized src={url} alt={alt} width={52} height={52} className="h-full w-full rounded-md object-contain" onError={() => setFailed(true)} />
      ) : <ImageOff aria-hidden="true" className="h-5 w-5 text-slate-500 dark:text-slate-400" />}
    </span>
  );
}

function OfferCells({ row, unitCost, preferred = false, canWrite, direct, onCost, onView }: {
  row: OfferRow;
  unitCost?: number;
  preferred?: boolean;
  canWrite: boolean;
  direct: ListingOffersProps['direct'];
  onCost?: () => void;
  onView: ListingOffersProps['onView'];
}) {
  const { campaign, item, rank } = row;
  const productOnly = unitCost === undefined && item.blingProductCost !== undefined;
  const costAction = unitCost ? 'Editar custo' : productOnly ? 'Completar custo' : 'Informar custo';
  const values = promotionEconomics(item, unitCost ?? item.blingProductCost);
  const discountAmount = values.price !== null && item.originalPrice !== null
    ? (Math.round(item.originalPrice * 100) - Math.round(values.price * 100)) / 100 : null;
  const start = item.start ?? campaign.start;
  const end = item.end ?? campaign.end;
  const priceIsSuggested = item.suggestedPrice !== null && (item.status === 'candidate' || item.price === null);
  const priceLabel = priceIsSuggested ? 'Sugerido' : item.status === 'candidate' ? 'Proposto' : 'Informado pelo ML';
  const typeName = promotionTypeLabel(campaign.type);
  const joinPrice = suggestedJoin(row, unitCost);
  const key = offerKey(row);
  const processing = direct.busy?.key === key;
  const action = item.actions.length === 0 ? 'Ver condições' : 'Ver detalhes';
  const secondaryText = preferred ? 'text-[#385378] dark:text-blue-200' : 'text-slate-600 dark:text-slate-300';
  const cellStyle = cn(tableCell, preferred ? preferredCell : 'xl:border-t xl:border-slate-200 dark:xl:border-slate-700');
  const issue = values.contribution != null && values.contribution <= 0 ? 'O repasse não supera o custo.'
    : item.blockedReason ?? (rank.score === 0 && item.status === 'candidate' ? rank.reasons[0] : null);

  return (
    <>
      <td className={cn(cellStyle, 'col-span-2', preferred && 'xl:rounded-l-md')}>
        <p className={mobileCaption}>Promoção</p>
        <span className="inline-flex rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#1e50a5] ring-1 ring-inset ring-[#b5cef2] dark:text-blue-200 dark:ring-blue-700">{statusLabel(item.status)}</span>
        <p className="mt-1.5 font-semibold leading-snug">{campaign.name === campaign.type ? typeName : campaign.name}</p>
        {campaign.name !== typeName && campaign.name !== campaign.type && <p className={cn('mt-0.5 text-xs', secondaryText)}>{typeName}</p>}
        {(start || end || campaign.deadline) && (
          <div className={cn('mt-1.5 space-y-0.5 text-xs tabular-nums', secondaryText)}>
            {start && <p>Início {dateTime(start)}</p>}
            {end && <p>Término {dateTime(end)}</p>}
            {campaign.deadline && <p>Adesão até {dateTime(campaign.deadline)}</p>}
          </div>
        )}
      </td>
      <td className={cellStyle}>
        <p className={mobileCaption}>Desconto</p>
        <p className="font-semibold tabular-nums">{discountAmount === null ? '—' : discountAmount > 0 ? money(discountAmount) : 'Sem desconto'}</p>
        {values.discount !== null && values.discount > 0 && <p className={cn('mt-0.5 text-xs tabular-nums', secondaryText)}>{percent(values.discount)}</p>}
        {item.meliPercentage !== null && <p className={cn('mt-1.5 text-xs tabular-nums', secondaryText)}>Aporte do ML {percent(item.meliPercentage)}{item.meliFromCampaign && ' na campanha'}</p>}
        {!preferred && item.originalPrice !== null && <p className={cn('mt-1 text-xs', secondaryText)}>Referência {money(item.originalPrice)}</p>}
      </td>
      <td className={cellStyle}>
        <p className={mobileCaption}>Preço da oferta</p>
        <p className="text-[14px] font-semibold leading-snug tabular-nums">{money(values.price)}</p>
        {values.price !== null && <p className={cn('mt-0.5 text-xs', secondaryText)}>{priceLabel}</p>}
        {values.price !== null && <div className={cn('mt-2 text-xs', secondaryText)}>
          {values.receivable !== null ? <>
            <p>A receber (est.)</p>
            <p className="text-sm font-semibold tabular-nums">{money(values.receivable)}</p>
          </> : item.payout === undefined ? 'Calculando repasse…' : 'Repasse indisponível'}
        </div>}
        {item.boosted && <p className={cn('mt-1 text-xs', secondaryText)}>
          {item.boostedPrice ? 'Com desconto extra do ML para o comprador ' + money(item.boostedPrice) : 'Desconto extra do ML para o comprador'}
        </p>}
      </td>
      <td className={cn(cellStyle, 'col-span-2')}>
        <p className={mobileCaption}>Custo unitário</p>
        <p className="font-semibold tabular-nums">{money(unitCost ?? item.blingProductCost ?? null)}</p>
        {(productOnly || unitCost !== undefined) && <p className={cn('mt-0.5 text-xs', secondaryText)}>
          {productOnly ? 'Bling' : 'Informado'}
        </p>}
        {onCost && <button type="button" onClick={onCost} disabled={!!direct.busy} className={cn(textAction, '-ml-1.5 mt-0.5')} aria-label={`${costAction} de #${item.itemId}`}>
          {costAction}
        </button>}
      </td>
      <td className={cn(cellStyle, 'col-span-2', preferred && 'xl:rounded-r-md')}>
        <p className={mobileCaption}>Ações</p>
        {values.contribution !== null && <>
          <p className={cn('text-sm font-semibold tabular-nums', values.contribution <= 0 && 'text-red-700 dark:text-red-300')}>
            {money(values.contribution)} · {percent(values.margin)}
          </p>
          <p className={cn('text-xs', secondaryText)}>Contribuição estimada</p>
        </>}
        {joinPrice !== null &&
          <Button
            type="button" size="sm" data-offer={key} disabled={!canWrite || !!direct.busy}
            className="mt-2 h-auto min-h-9 max-w-full whitespace-normal bg-[#2468da] py-1.5 text-xs font-semibold text-white hover:bg-[#205ec8] focus-visible:ring-[#2468da] dark:bg-blue-400 dark:text-slate-950 dark:hover:bg-blue-300 dark:focus-visible:ring-blue-400"
            aria-label={`Confirmar adesão de #${item.itemId} em ${campaign.name} por ${money(joinPrice)}`}
            title={canWrite ? 'Enviar a adesão ao Mercado Livre pelo preço exibido' : 'A confirmação está desativada neste acesso'}
            onClick={event => void direct.join(row, unitCost, event.currentTarget)}
          >{processing ? direct.busy?.sending ? 'Enviando…' : 'Conferindo…' : 'Confirmar adesão'}</Button>
        }
        {joinPrice === null && issue && <p className={cn('text-xs', secondaryText)}>{issue}</p>}
        <button
          type="button" className={cn(textAction, 'block -ml-1.5')} disabled={!!direct.busy}
          aria-label={`${action} de #${item.itemId} em ${campaign.name}`} onClick={event => onView(row, event.currentTarget)}
        >{action}</button>
      </td>
    </>
  );
}
