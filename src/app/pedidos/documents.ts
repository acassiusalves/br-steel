import type { OrderRow } from '@/lib/finished/orders';
import { browserBarcodePng } from '@/lib/print/barcode-browser';
import { printPdfToThermalPrinter, saveThermalPrinter } from '@/lib/print/qz-print';
export async function printOrders(orders: OrderRow[], label: boolean, printer: string) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: label ? [100, 150] : 'a4', compress: true });
  const max = label ? 140 : 285;
  const width = label ? 84 : 192;
  for (const [idx, r] of orders.entries()) {
    const code = r.manualPack && r.pack ? r.pack : 'BRP-' + r.id;
    const barcode = await browserBarcodePng(code);
    let y = 0;
    function header() {
      if (idx || y) doc.addPage();
      doc.setFont('helvetica', 'bold').setFontSize(13).text('BR Steel   /   Separação', 8, 12);
      doc.setFontSize(10).text('Pedido ' + r.number + '   ·   #' + r.id, 8, 19);
      doc.addImage(barcode, 'PNG', 8, 23, 74, 14);
      doc.setFont('helvetica', 'normal').setFontSize(9).text(code, 8, 42);
      y = 49;
    }
    function line(text: string, bold = false) {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      for (const str of doc.splitTextToSize(text, width)) {
        if (y > max) {
          header();
          doc.setFont('helvetica', bold ? 'bold' : 'normal');
        }
        doc.text(str, 8, y);
        y += 5;
      }
    }
    header();
    line([r.store, r.reference, r.date].filter(Boolean).join('  /  '));
    if (!label) line([r.customer, r.city, r.uf].filter(Boolean).join('  /  '));
    y += 3;
    for (const i of r.lines) {
      line(i.quantity + ' x ' + (i.sku || 'Sem SKU') + '  ' + i.name, true);
      for (const n of i.needs) line('[   ]   ' + n.quantity + ' x ' + n.sku);
      y += 2;
    }
    line('Uso interno. Sem validade fiscal ou de postagem.');
  }
  if (!printer) {
    doc.save('BR-Steel-separacao-' + orders[0].id + '.pdf');
    return;
  }
  await printPdfToThermalPrinter(printer, doc.output('datauristring').split(',')[1], {
    width: 100,
    height: 150,
  });
  saveThermalPrinter(printer, 'orders');
}
