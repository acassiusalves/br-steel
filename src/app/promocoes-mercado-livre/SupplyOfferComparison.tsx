import { ArrowRight } from 'lucide-react';
import { promotionEconomics } from '@/lib/promotion-payout';
import { usePromotionPayouts } from './usePromotionPayouts';
import { promotionTypeLabel } from '@/lib/ml-promotions';
import type { SupplyOffer } from '@/lib/promotion-supply';
import { campaignKey, count, dateTime, itemKey, money, percent, statusLabel } from './promotion-display';
import central from './central.module.css';
import styles from './supply-opportunities.module.css';

export default function SupplyOfferComparison({ offers, singleAccount, costs, openPreview }: {
  offers: SupplyOffer[]; singleAccount: boolean; costs: Record<string, number>;
  openPreview: (offer: SupplyOffer, button: HTMLButtonElement) => void;
}) {
  const accountId = offers[0]?.accountId ?? '';
  const { quotedItem } = usePromotionPayouts(accountId, offers);
  return <ul className={styles.offerList}>
    {offers.map(offer => {
      const { campaign, item, limit, eligible, reasons } = offer;
      const type = promotionTypeLabel(campaign.type);
      const quoted = quotedItem(offer);
      const values = promotionEconomics(quoted, singleAccount ? costs[item.itemId] : undefined);
      const canSimulate = singleAccount && eligible && item.actions.includes('join');
      const logistics = item.logistics === 'full' ? 'Full' : item.logistics === 'local' ? 'Estoque local' : 'Logística a conferir';
      const name = campaign.name === campaign.type ? type : campaign.name;

      return <li key={campaignKey(campaign) + ':' + itemKey(item)} className={styles.offer}>
        <div className={styles.offerTitle}>
          <div><strong>{name}</strong><small>{type !== name && type + ' · '}{statusLabel(item.status)} · {logistics}</small></div>
          <small>{item.itemId}{item.offerId && ' · Oferta ' + item.offerId}</small>
        </div>
        <dl className={styles.offerMetrics}>
          <div><dt>Preço de referência</dt><dd>{money(item.originalPrice)}</dd></div>
          <div><dt>{item.status === 'candidate' ? 'Preço proposto' : 'Preço da oferta'}</dt><dd>{money(values.price)}</dd></div>
          <div><dt>Desconto</dt><dd>{percent(values.discount)}</dd></div>
          <div><dt>Aporte do ML</dt><dd>{percent(item.meliPercentage)}</dd></div>
          <div><dt>Parcela do vendedor</dt><dd>{percent(item.sellerPercentage)}</dd></div>
          <div><dt>Estoque do anúncio</dt><dd>{item.stock === null ? '—' : count(item.stock) + ' un.'}</dd></div>
          {limit !== null && <div><dt>Limite para esta oferta</dt><dd>{count(limit)} un.</dd></div>}
          {(campaign.deadline || item.end || campaign.end) &&
            <div><dt>{campaign.deadline ? 'Adesão até' : 'Término'}</dt><dd>{dateTime(campaign.deadline ?? item.end ?? campaign.end)}</dd></div>}
          {item.boosted && item.boostedPrice != null && <div><dt>Preço com desconto extra do ML</dt><dd>{money(item.boostedPrice)}</dd></div>}
          {values.receivable !== null && <div><dt>A receber (est.)</dt><dd>{money(values.receivable)}</dd></div>}
          {values.margin !== null && <div><dt>Margem estimada</dt><dd>{percent(values.margin)}</dd></div>}
        </dl>
        <div className={styles.offerAction}>
          {reasons.length > 0 && <p>{reasons.join(' · ')}</p>}
          {canSimulate && <button type="button" className={central.primary} onClick={event => openPreview({ ...offer, item: quoted }, event.currentTarget)}
            aria-label={`Simular ${item.itemId} em ${name}${item.offerId ? ' · oferta ' + item.offerId : ''}`}>
            Simular oferta <ArrowRight size={15} aria-hidden="true" />
          </button>}
        </div>
      </li>;
    })}
  </ul>;
}
