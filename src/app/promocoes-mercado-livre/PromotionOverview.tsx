'use client';

import { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Zap } from 'lucide-react';
import { mlTime, promotionTypeLabel, type Campaign } from '@/lib/ml-promotions';
import { campaignKey, count, dateTime, statusLabel } from './promotion-display';
import { matchesTask, isParticipating, taskLabels, type Task, type OfferGroup } from './promotion-view';
import styles from './central.module.css';

const tasks: Task[] = ['compare', 'sponsor', 'ending', 'lightning', 'participating', 'stock'];
const taskText: Record<Task, string> = {
  compare: 'Veja os preços de cada oferta para o mesmo anúncio.',
  sponsor: 'Confira quanto o Mercado Livre oferece de aporte.',
  ending: 'Revise as oportunidades que terminam em até 72 horas.',
  lightning: 'Confira os limites de estoque e a duração da oferta.',
  participating: 'Veja as ofertas ativas e programadas.',
  stock: 'Confira o saldo antes de participar.',
};

export function Summary({ groups, partial }: { groups: OfferGroup[]; partial: boolean }) {
  const rows = groups.flatMap(group => group.rows);
  const metrics = [
    ['Anúncios', groups.length], ['Ofertas', rows.length],
    ['Para revisar', rows.filter(row => row.rank.score > 0).length],
    ['Participações', rows.filter(isParticipating).length],
    ['Com custo informado', groups.filter(group => group.unitCost != null).length],
  ] as const;
  return <section className={styles.summary} aria-label="Resumo das promoções">
    <div><h2>Suas promoções</h2><small>{partial ? 'Resultados parciais' : 'Resultados dos filtros'}</small></div>
    {metrics.map(([name, value]) => <div key={name}><span>{name}</span><strong>{count(value)}</strong></div>)}
  </section>;
}

export function Recommendations({ groups, selected, choose, now }: {
  groups: OfferGroup[]; selected: Task | ''; choose: (value: Task | '') => void; now: number;
}) {
  return <section className={styles.panel}>
    <h2>Tarefas e recomendações</h2>
    <div className={styles.tasks}>
      {tasks.map(task => {
        const amount = groups.filter(group => group.rows.some(row => matchesTask(task, row, group, now))).length;
        return <button key={task} type="button" aria-pressed={selected === task} disabled={!amount && selected !== task}
          onClick={() => choose(selected === task ? '' : task)}>
          <span>{taskLabels[task]}<strong aria-label={count(amount) + ' anúncios'}>{count(amount)}</strong></span>
          <small>{taskText[task]}</small>
        </button>;
      })}
    </div>
  </section>;
}

const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const month = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' });
const dayMs = 86400000;
const dayNumber = (time: number) => Date.parse(localDate.format(time) + 'T00:00:00Z') / dayMs;
function campaignDay(value: string | null) {
  if (!value) return null;
  const time = mlTime(value);
  return Number.isFinite(time) ? dayNumber(time) : null;
}
type CampaignProps = { campaigns: Campaign[]; selected: string; choose: (key: string) => void };

export function PromotionCalendar({ campaigns, selected, choose, now }: CampaignProps & { now: number }) {
  const [offset, setOffset] = useState(0);
  const today = dayNumber(now);
  const start = today + offset - 1;
  const end = start + 4;
  const bars = campaigns.flatMap(campaign => {
    const from = campaignDay(campaign.start);
    const until = campaignDay(campaign.end);
    const limit = campaignDay(campaign.deadline);
    const dated = from !== null && until !== null && until >= from;
    const first = dated ? from : limit;
    const last = dated ? until : limit;
    if (first === null || last === null || first > end || last < start) return [];
    return [{ campaign, first: Math.max(first, start), last: Math.min(last, end), dated }];
  });
  return <section className={styles.panel}>
    <div className={styles.heading}>
      <h2>Calendário</h2>
      <div className={styles.dates}>
        <button onClick={() => setOffset(offset - 5)} aria-label="Cinco dias anteriores"><ChevronLeft /></button>
        <button onClick={() => setOffset(0)} aria-label="Voltar para hoje" title="Voltar para hoje">{offset ? 'Hoje' : month.format(today * dayMs)}</button>
        <button onClick={() => setOffset(offset + 5)} aria-label="Próximos cinco dias"><ChevronRight /></button>
      </div>
    </div>
    <div className={styles.calendar}>
      <div className={styles.days}>
        {Array.from({ length: 5 }, (_, i) => {
          const date = new Date((start + i) * dayMs);
          const label = date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
          return <span key={label} title={label} aria-label={label} aria-current={start + i === today ? 'date' : undefined}>
            {date.getUTCDate()}{(offset || date.getUTCDate() === 1) ? ' ' + month.format(date) : ''}
          </span>;
        })}
      </div>
      <div className={styles.events}>
        {bars.map(({ campaign, first, last, dated }, index) => {
          const lightning = campaign.type.includes('LIGHTNING');
          const key = campaignKey(campaign);
          const label = (dated ? '' : 'Prazo de adesão · ') + campaign.name;
          return <button key={key} aria-label={label} aria-pressed={key === selected}
            onClick={() => choose(key === selected ? '' : key)} title={label}
            data-flash={lightning} style={{ gridRow: index + 1, gridColumn: (first - start + 1) + ' / ' + (last - start + 2) }}>
            {lightning && <Zap size={13} fill="currentColor" />}<span>{label}</span>
          </button>;
        })}
        {!bars.length && <p>Sem campanhas com datas informadas neste período.</p>}
      </div>
    </div>
  </section>;
}

export function CampaignList({ campaigns, selected, choose, groups, coupons }: CampaignProps & { groups: OfferGroup[]; coupons: boolean }) {
  const counts = new Map<string, number>();
  for (const group of groups) {
    for (const key of new Set(group.rows.map(row => campaignKey(row.campaign)))) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return <section className={styles.panel}>
    <div className={styles.heading}>
      <h2>{coupons ? 'Cupons' : 'Promoções'} ({count(campaigns.length)})</h2>
      {selected && <button className={styles.link} onClick={() => choose('')}>Mostrar todas</button>}
    </div>
    {!campaigns.length && <p className="text-sm">O Mercado Livre não retornou {coupons ? 'cupons' : 'promoções'} para esta conta.</p>}
    <div className={styles.campaigns}>
      {campaigns.map(campaign => {
        const key = campaignKey(campaign);
        const amount = counts.get(key);
        return <button key={key} aria-pressed={key === selected} onClick={() => choose(key === selected ? '' : key)}>
          <small>{campaign.start && campaign.end ? dateTime(campaign.start).split(',')[0] + ' a ' + dateTime(campaign.end).split(',')[0] : 'Datas por anúncio'}
            {key === selected && <Check size={16} />}</small>
          <strong>{campaign.name === campaign.type ? promotionTypeLabel(campaign.type) : campaign.name}</strong>
          <span>{statusLabel(campaign.status)}{amount ? ' · ' + count(amount) + (amount === 1 ? ' anúncio' : ' anúncios') : ''}</span>
          {campaign.deadline && <span>Adesão até {dateTime(campaign.deadline)}</span>}
        </button>;
      })}
    </div>
  </section>;
}
