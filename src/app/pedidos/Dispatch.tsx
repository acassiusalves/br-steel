import { useState } from 'react';
import { FileText } from 'lucide-react';
import {
  Dialog,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
  DialogContent,
} from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { orderApi, type OrderRow } from '@/lib/finished/orders';
import { browserBarcodePng } from '@/lib/print/barcode-browser';
import { field } from '../estoque/acabados/controls';
type DocKind = 'transport' | 'invoice' | 'melhor' | 'files';
function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name + '.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function example(rows: { id: number; tracking: string; number: string }[], kind: DocKind) {
  const { jsPDF } = await import('jspdf');
  const nf = kind === 'invoice';
  const doc = new jsPDF({ unit: 'mm', format: nf ? 'a4' : [100, 150] });
  const printed = new Set<string>();
  for (const row of rows) {
    const code = nf ? 'NF-' + row.number : row.tracking;
    if (printed.has(code)) continue;
    if (printed.size) doc.addPage();
    printed.add(code);
    doc.setFontSize(14).text('BR Steel · SIMULAÇÃO', 9, 17);
    doc
      .setFontSize(11)
      .text(
        nf
          ? 'Teste de conferência de nota'
          : kind === 'melhor'
            ? 'Melhor Envio · teste local'
            : 'Transporte · teste local',
        9,
        29,
      );
    doc.setFontSize(9).text(
      'Pedidos ' +
        rows
          .filter((r) => (nf ? r.number === row.number : r.tracking === row.tracking))
          .map((r) => r.id)
          .join(', '),
      9,
      40,
    );
    doc.addImage(await browserBarcodePng(code), 'PNG', 9, 51, 81, 20);
    doc.text(code, 9, 78);
    doc.text('SEM VALOR FISCAL OU DE POSTAGEM', 9, 98);
  }
  doc.save('simulacao-' + kind + '.pdf');
  return printed.size;
}
export function Dispatch({ rows }: { rows: OrderRow[] }) {
  const [kind, pick] = useState<DocKind>('transport'),
    [busy, work] = useState(false),
    [msg, note] = useState(''),
    [url, link] = useState(''),
    [files, select] = useState<File[]>([]);
  async function run() {
    if (busy) return;
    work(true);
    note('');
    link('');
    try {
      if (kind === 'files') {
        if (!files.length || files.length > 20 || files.reduce((s, f) => s + f.size, 0) > 20000000)
          throw new Error('Selecione até 20 PDFs com no máximo 20 MB no total.');
        const { PDFDocument } = await import('pdf-lib');
        const out = await PDFDocument.create();
        for (const f of files) {
          const doc = await PDFDocument.load(await f.arrayBuffer());
          if (doc.getPageCount() > 50) throw new Error('Reduza o número de páginas.');
          for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p);
        }
        download(await out.save(), 'documentos-expedicao');
        note(out.getPageCount() + ' páginas reunidas localmente.');
        return;
      }
      const res = await fetch(orderApi + '/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, targets: rows.map((r) => ({ id: r.id, revision: r.revision })) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (data.demo) {
        const n = await example(data.demo, kind);
        note('Simulação gerada · ' + n + (n === 1 ? ' documento' : ' documentos'));
        return;
      }
      if (data.url) {
        link(data.url);
        return;
      }
      download(
        Uint8Array.from(atob(data.pdf), (x) => x.charCodeAt(0)),
        kind + '-' + rows[0].id,
      );
      note('PDF gerado.');
    } catch (e) {
      note(
        kind === 'files'
          ? 'Revise o tamanho, o formato e a proteção dos PDFs.'
          : e instanceof Error
            ? e.message
            : 'Documento indisponível.',
      );
    } finally {
      work(false);
    }
  }
  return (
    <Dialog
      onOpenChange={() => {
        note('');
        link('');
        select([]);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <FileText size={15} />
          Documentos
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Documentos de expedição</DialogTitle>
        <DialogDescription>
          Pedidos {rows.map((r) => '#' + r.id).join(', ')}. Confira os volumes e as notas antes de imprimir.
        </DialogDescription>
        <label className="text-sm">
          Origem
          <select
            className={field + ' mt-1'}
            value={kind}
            disabled={busy}
            onChange={(e) => {
              pick(e.target.value as DocKind);
              note('');
              link('');
            }}
          >
            <option value="transport">Mercado Livre · etiqueta de transporte</option>
            <option value="invoice">Notas fiscais · DANFE</option>
            <option value="melhor">Melhor Envio · etiquetas geradas</option>
            <option value="files">Reunir PDFs deste computador</option>
          </select>
        </label>
        {kind === 'files' ? (
          <>
            <p className="text-sm">
              Anexe os arquivos oficiais na ordem desejada. A conferência dos arquivos é manual. Os PDFs ficam
              neste navegador.
            </p>
            <input
              aria-label="PDFs de expedição"
              type="file"
              accept="application/pdf"
              multiple
              onChange={(e) => select(Array.from(e.target.files ?? []))}
            />
            {files.map((f, i) => (
              <small key={i}>
                {i + 1}. {f.name}
              </small>
            ))}
          </>
        ) : rows.every((r) => r.fixture) ? (
          <p className="text-amber-800 text-sm">
            Teste local. O PDF será identificado como simulação, sem valor fiscal ou de postagem.
          </p>
        ) : (
          <p className="text-sm">Usa documentos existentes. Nenhuma emissão fiscal ou compra de frete.</p>
        )}
        {msg && (
          <p role="status" className="text-sm">
            {msg}
          </p>
        )}
        {url && (
          <a className="text-primary underline" href={url} target="_blank" rel="noopener noreferrer">
            Abrir impressão privada no Melhor Envio
          </a>
        )}
        <Button disabled={busy} onClick={() => void run()}>
          {busy ? 'Preparando…' : kind === 'melhor' ? 'Consultar etiquetas' : 'Baixar PDF'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
