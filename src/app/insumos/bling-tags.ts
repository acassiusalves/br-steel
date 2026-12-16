import { supplyTags, type SupplyTag } from '@/lib/finished/classification';
import type { SupplyCandidates, SupplyMirror } from '@/types/supply';

const clean = (value: unknown) => String(value ?? '').trim();
const normalize = (value: unknown) => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
type SheetItem = { line: number; id: string; sku: string; active: boolean; tags: SupplyTag[] };

export async function readTagFile(file: File): Promise<SheetItem[]> {
  if (!/\.(csv|xls|xlsx)$/i.test(file.name) || !file.size || file.size > 15 * 1024 * 1024)
    throw new Error('Escolha o CSV, XLS ou XLSX de produtos do Bling com até 15 MB.');
  const xlsx = await import('xlsx');
  const buffer = await file.arrayBuffer();
  function csv() {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { text = new TextDecoder('windows-1252').decode(buffer); }
    const header = text.split(/\r?\n/, 1)[0];
    return xlsx.read(text, { type: 'string', raw: true, FS: header.includes(';') ? ';' : ',', sheetRows: 20002 });
  }
  const workbook = /\.csv$/i.test(file.name) ? csv() :
    xlsx.read(buffer, { type: 'array', sheets: 0, sheetRows: 20002, cellFormula: false, cellHTML: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('A primeira aba está vazia.');
  const { e } = xlsx.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
  if (e.r > 20000 || e.c >= 256) throw new Error('Divida a exportação em arquivos de até 20 mil itens e 256 colunas.');
  const rows = xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true });
  const headings = rows[0]?.map(normalize) ?? [];
  function column(names: string[]) {
    const matches = headings.flatMap((h, i) => names.includes(h) ? [i] : []);
    if (matches.length > 1) throw new Error('Coluna repetida na planilha. Use a exportação padrão do Bling.');
    return matches[0] ?? -1;
  }
  const sku = column(['codigo', 'sku', 'codigo (sku)', 'codigo sku']);
  const id = column(['id', 'id produto', 'id do produto', 'id bling']);
  const tags = column(['grupo de tags/tags', 'tags', 'tag', 'grupo de tags / tags']);
  const status = column(['situacao']);
  if (tags < 0 || sku < 0) throw new Error('A primeira linha deve conter Código e Grupo de Tags/Tags. Também aceitamos SKU e Tags.');
  return rows.slice(1).flatMap((row, i) => {
    if (!row.some(v => clean(v))) return [];
    const values = clean(row[tags]).split('|').map(token => normalize(token.split(':').pop()));
    return [{
      line: i + 2, id: id < 0 ? '' : clean(row[id]), sku: clean(row[sku]),
      active: status < 0 || ['ativo', 'a'].includes(normalize(row[status])),
      // O Bling exporta "grupo:tag" e separa múltiplas tags com |.
      tags: supplyTags.filter(tag => values.includes(normalize(tag))),
    }];
  });
}

export function reviewTags(rows: SheetItem[], info: SupplyCandidates, mirrors: SupplyMirror[]) {
  const byCode = new Map(info.catalog.map(p => [p.sku, p]));
  const existing = new Map(mirrors.map(p => [p.sku, p]));
  const counts = new Map<string, number>();
  const ids = new Map<string, number>();
  for (const r of rows) if (r.active) {
    counts.set(r.sku, (counts.get(r.sku) ?? 0) + 1);
    if (r.id) ids.set(r.id, (ids.get(r.id) ?? 0) + 1);
  }
  const ready: (SupplyCandidates['catalog'][number] & { tags: SupplyTag[]; existing: boolean })[] = [];
  const already: string[] = [];
  const issues: string[] = [];
  const tagged = rows.filter(r => r.tags.length > 0);
  for (const r of tagged) {
    const candidate = byCode.get(r.sku);
    const known = existing.get(r.sku);
    const problem = (msg: string) => issues.push('Linha ' + r.line + ' · ' + (r.sku || 'Sem SKU') + ' · ' + msg);
    if (!r.active) problem('Situação diferente de ativo');
    else if (!r.sku) problem('Código ausente');
    else if (counts.get(r.sku) !== 1 || (r.id && ids.get(r.id) !== 1)) problem('Código ou ID repetido no arquivo');
    else if (known?.unavailable) problem('Vínculo indisponível');
    else if (!known && !candidate) problem('Fora do catálogo elegível, código ambíguo ou produto já classificado');
    else if (r.id && r.id !== String(known?.id ?? candidate?.id)) problem('ID diferente do catálogo');
    else if (known) {
      if (r.tags.every(tag => known.tags.includes(tag))) already.push(r.sku);
      else ready.push({ id: known.id, sku: known.sku, name: known.name, parent: !!known.parent, tags: r.tags, existing: true });
    } else if (candidate) ready.push({ ...candidate, tags: r.tags, existing: false });
  }
  const countsByTag = supplyTags.map(tag => ({ tag, count: tagged.filter(r => r.tags.includes(tag)).length }));
  return { total: rows.length, countsByTag, ready, already, issues, updates: ready.filter(r => r.existing).length };
}
