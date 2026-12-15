import { useState, useEffect, useRef } from 'react';
import { Printer, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import JsBarcode from 'jsbarcode';
import { Button } from '@/components/ui/button';
import type { Lot } from '@/lib/finished/model';
import { field, type Props } from './controls';

function Ticket({ l, name, test }: { l: Lot; name: string; test: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (ref.current)
      JsBarcode(ref.current, l.code, { format: 'CODE128', width: 2, height: 70, margin: 12, displayValue: false });
  }, [l.code]);
  return (
    <article className="bs-ticket">
      <b>
        {test ? 'TESTE · ' : ''}BR STEEL · {l.sku}
      </b>
      <div>{name}</div>
      <svg ref={ref} aria-label={l.code} />
      <b>{l.code}</b>
      <small>
        {l.opNumber ? 'OP ' + l.opNumber + ' · ' : ''}Entrada {new Date(l.created).toLocaleDateString('pt-BR')} ·
        Dep. {l.deposit}
      </small>
      {l.serial && <small>SN {l.serial}</small>}
    </article>
  );
}
export function Labels({
  data,
  save,
  sku,
  initialLot,
  standalone,
}: Props & { initialLot?: string; standalone?: boolean }) {
  const lots = data.lots.filter((l) => l.status === 'active' && l.remaining > 0);
  const [code, setCode] = useState(initialLot || (sku ? lots.find((l) => l.sku === sku) : lots[0])?.code || '');
  const [copies, setCopies] = useState(1);
  const [thermal, setThermal] = useState(true);
  const l = lots.find((r) => r.code === code);
  const reprint = data.events.some((e) => e.action === 'print' && e.lines[0]?.lot === code);
  const [printing, setPrinting] = useState(false);
  const ticket = useRef<HTMLDivElement>(null);
  const [term, search] = useState(initialLot ? '' : sku);
  const names = new Map(data.products.map((p) => [p.sku, p.name]));
  const filtered = lots.filter((l) =>
    [names.get(l.sku), l.sku, l.serial, l.code, l.deposit].join(' ').toLowerCase().includes(term.toLowerCase()),
  );
  const choose = (code: string) => {
    setCode(code);
    setCopies(1);
  };
  return (
    <div className={standalone ? 'mx-auto max-w-6xl space-y-6' : ''}>
      {standalone && (
        <div>
          <h1 className="ops-title flex items-center gap-3">
            <Printer />
            Imprimir etiquetas
          </h1>
          <p className="text-muted-foreground">Escolha o produto e o lote para gerar etiquetas de estoque.</p>
        </div>
      )}
      <div className={'grid gap-6 md:grid-cols-2 ' + (standalone ? 'ops-panel p-4 sm:p-6' : '')}>
        <form
          className="min-w-0 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!l || !filtered.includes(l) || !ticket.current || printing) return;
            const frame = document.createElement('iframe');
            frame.style.cssText = 'position:fixed;bottom:0;left:0;width:1px;height:1px;border:0';
            document.body.append(frame);
            const doc = frame.contentDocument;
            if (!doc) {
              frame.remove();
              return;
            }
            const style = doc.createElement('style');
            style.textContent =
              '@page{size:' +
              (thermal ? '80mm 50mm;margin:0' : 'A4;margin:10mm') +
              '} body{margin:0;font-family:Arial;font-size:10pt} ' +
              ticketStyles +
              (thermal ? '.bs-ticket{display:flex;break-after:page}' : '');
            doc.head.append(style);
            for (let i = 0; i < copies; i++) doc.body.append(ticket.current.firstElementChild!.cloneNode(true));
            setPrinting(true);
            try {
              const ok = await save({
                action: 'print',
                lot: l.code,
                copies,
                layout: thermal ? 'thermal' : 'a4',
                reprint,
              });
              if (!ok) {
                frame.remove();
                return;
              }
              frame.contentWindow?.addEventListener('afterprint', () => frame.remove(), { once: true });
              frame.contentWindow?.print();
            } finally {
              setPrinting(false);
            }
          }}
        >
          <h3 className="text-xl font-semibold">Produtos e lotes</h3>
          <div className="relative">
            <Search className="absolute top-3 left-3 text-muted-foreground" size={16} />
            <Input
              className="pl-9"
              placeholder="Buscar produto, SKU, SN ou lote"
              aria-label="Buscar produto, SKU, SN ou lote"
              value={term}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filtered.length === 1) choose(filtered[0].code);
                }
              }}
              onChange={(e) => {
                search(e.target.value);
                choose('');
              }}
            />
          </div>
          <div className="max-h-64 overflow-auto rounded-lg border divide-y">
            {filtered.map((r) => (
              <label
                key={r.code}
                className={
                  'flex gap-3 items-center p-3 text-sm cursor-pointer ' +
                  (r.code === code ? 'bg-blue-50' : 'hover:bg-muted')
                }
              >
                <input type="radio" name="lot" checked={r.code === code} onChange={() => choose(r.code)} />
                <span className="min-w-0 grow">
                  <b>{r.sku}</b>
                  <span className="block truncate text-xs text-muted-foreground">{names.get(r.sku)}</span>
                  <span className="block text-xs">
                    {r.code} · Dep. {r.deposit}
                  </span>
                </span>
                <span className="whitespace-nowrap">{r.remaining} un.</span>
              </label>
            ))}
            {!filtered.length && <p className="p-4 text-sm text-muted-foreground">Nenhum lote disponível.</p>}
          </div>
          {l && (
            <>
              <label className="grid gap-1 text-sm">
                Quantidade de etiquetas
                <input
                  className={field}
                  type="number"
                  min={1}
                  max={Math.min(500, l.remaining)}
                  value={copies || ''}
                  onChange={(e) => setCopies(Number(e.target.value))}
                  required
                />
              </label>
              <label className="grid gap-1 text-sm">
                Papel
                <select
                  className={field}
                  value={thermal ? 'thermal' : 'a4'}
                  onChange={(e) => setThermal(e.target.value === 'thermal')}
                >
                  <option value="thermal">Térmica 80 × 50 mm</option>
                  <option value="a4">A4</option>
                </select>
              </label>
              {reprint && (
                <label key={code} className="block text-sm">
                  <input type="checkbox" required /> Confirmo a reimpressão destas etiquetas.
                </label>
              )}
              <Button disabled={printing || !data.ledger}>
                <Printer />
                {thermal ? 'Imprimir na térmica' : 'Imprimir em A4'}
              </Button>
              <p className="text-xs text-muted-foreground">
                Escolha a impressora ou salve em PDF. Mesmo ao cancelar, a solicitação fica no histórico.
              </p>
            </>
          )}
        </form>
        <section className="min-w-0">
          <h3 className="text-xl font-semibold mb-4">Prévia da etiqueta</h3>
          <div className="grid min-h-80 place-items-center rounded-lg bg-muted p-2 overflow-auto">
            {l ? (
              <>
                <style>{ticketStyles}</style>
                <div ref={ticket}>
                  <Ticket
                    test={!!data.preview}
                    l={l}
                    name={data.products.find((p) => p.sku === l.sku)?.name ?? l.sku}
                  />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Selecione um lote para visualizar a etiqueta.</p>
            )}
          </div>
          <p className="mt-3 text-center text-sm text-muted-foreground">
            {thermal ? 'Térmica 80 × 50 mm' : 'Folha A4'} · CODE128
          </p>
        </section>
      </div>
    </div>
  );
}
const ticketStyles =
  '.bs-ticket{background:white;color:black;box-sizing:border-box;width:80mm;height:50mm;vertical-align:top;text-align:center;display:inline-flex;flex-direction:column;justify-content:center;align-items:center;font:10pt Arial;padding:2mm;break-inside:avoid}.bs-ticket svg{width:74mm;height:15mm}.bs-ticket :is(b,div,small){max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;line-height:1.25}';
