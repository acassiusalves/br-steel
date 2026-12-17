import type { Movement } from './model';

export const classNames = { product: 'Produto', semi: 'Semiacabado', supply: 'Insumo', unknown: 'Sem classificação' } as const;
export type ItemClass = keyof typeof classNames;
export const supplyTags = ['INSUMO', 'Insumos a laser'] as const;
export type SupplyTag = typeof supplyTags[number];
export type ItemIdentity = { id: number; sku: string; tags?: SupplyTag[] };
export type Classification = { account: string; items: ItemIdentity[]; value: ItemClass };

// Os eventos do repositório chegam do mais recente para o mais antigo.
// Não herdar a classificação em outra conta ou quando o SKU for reaproveitado.
export function classifications(events: Movement[], account: string) {
  const known = new Map<number, { sku: string; value: ItemClass; tags?: SupplyTag[] }>();
  for (const e of events) {
    const tag = e.classification;
    if (tag?.account !== account) continue;
    for (const item of tag.items) {
      if (!known.has(item.id)) known.set(item.id, { sku: item.sku, value: tag.value, tags: item.tags });
    }
  }
  const supplies = new Set<string>();
  for (const item of known.values()) if (item.value === 'supply') supplies.add(item.sku);
  const semiItems = [...known].flatMap(([id, item]) =>
    item.value === 'semi' ? [{ id, sku: item.sku }] : []);
  const semiBySku = new Map(semiItems.map(i => [i.sku, i.id]));
  return {
    semiItems, semiBySku,
    supplies,
    supplyItems: [...known].flatMap(([id, item]) => item.value === 'supply' ? [{ id, sku: item.sku, tags: item.tags ?? [] }] : []),
    byId: (id: number) => known.get(id),
    get: ({ id, sku }: ItemIdentity): ItemClass => {
      const item = known.get(id);
      return item?.sku === sku ? item.value : 'unknown';
    },
  };
}
