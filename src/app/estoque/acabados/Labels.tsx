import { useState, useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { Button } from '@/components/ui/button';
import type { Lot } from '@/lib/finished/model';
import { field, type Props } from './controls';

function Ticket({ l, name }: { l: Lot; name: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (ref.current)
      JsBarcode(ref.current, l.code, { format: 'CODE128', width: 2, height: 70, margin: 12, displayValue: false });
  }, [l.code]);
  return (
    <article className="bs-ticket">
      <b>BR STEEL · {l.sku}</b>
      <div>{name}</div>
      <svg ref={ref} aria-label={l.code} />
      <b>{l.code}</b>
      <small>
        {l.opNumber ? 'OP ' + l.opNumber + ' · ' : ''}Entrada {new Date(l.created).toLocaleDateString('pt-BR')} · Dep.{' '}
        {l.deposit}
      </small>
      {l.serial && <small>SN {l.serial}</small>}
    </article>
  );
}
export function Labels({ data, save, sku }: Props) {
  const lots = data.lots.filter((l) => l.status === 'active' && l.remaining > 0);
  const [code, setCode] = useState(lots.find((l) => l.sku === sku)?.code ?? '');
  const [copies, setCopies] = useState(1);
  const [thermal, setThermal] = useState(true);
  const l = lots.find((r) => r.code === code);
  const reprint = data.events.some((e) => e.action === 'print' && e.lines[0]?.lot === code);
  const [printing, setPrinting] = useState(false);
  const ticket = useRef<HTMLDivElement>(null);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!l || !ticket.current) return;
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
        <h3 className="font-semibold">Etiquetas de produto acabado</h3>
        <label className="grid gap-1 text-sm">
          Lote
          <select
            className={field}
            value={code}
            required
            onChange={(e) => {
              setCode(e.target.value);
              setCopies(1);
            }}
          >
            <option value="">Escolha um lote</option>
            {lots.map((r) => (
              <option key={r.code} value={r.code}>
                {r.sku} · {r.code} · {r.remaining} un.
              </option>
            ))}
          </select>
        </label>
        {l && (
          <>
            <label className="grid gap-1 text-sm">
              Cópias do mesmo código de lote
              <input
                className={field}
                type="number"
                min={1}
                max={Math.min(500, l.remaining)}
                value={copies}
                onChange={(e) => setCopies(Number(e.target.value))}
                required
              />
            </label>
            <label className="grid gap-1 text-sm">
              Papel
              <select className={field} onChange={(e) => setThermal(e.target.value === 'thermal')}>
                <option value="thermal">Térmica 80 × 50 mm</option>
                <option value="a4">A4</option>
              </select>
            </label>
            {reprint && (
              <label key={code} className="block text-sm">
                <input type="checkbox" required /> Confirmo a reimpressão destas etiquetas.
              </label>
            )}
            <Button disabled={printing}>Imprimir ou salvar PDF</Button>
            <p className="text-xs text-muted-foreground">
              O histórico registra a solicitação, inclusive se o diálogo de impressão for cancelado.
            </p>
          </>
        )}
      </form>
      {l && (
        <div className="grid place-items-center rounded-lg bg-muted p-4">
          <style>{ticketStyles}</style>
          <div ref={ticket}>
            <Ticket l={l} name={data.products.find((p) => p.sku === l.sku)?.name ?? l.sku} />
          </div>
        </div>
      )}
    </div>
  );
}
const ticketStyles =
  '.bs-ticket{background:white;color:black;box-sizing:border-box;width:80mm;height:50mm;vertical-align:top;text-align:center;display:inline-flex;flex-direction:column;justify-content:center;align-items:center;font:10pt Arial;padding:2mm;break-inside:avoid}.bs-ticket svg{width:74mm;height:15mm}.bs-ticket :is(b,div,small){max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;line-height:1.25}';
