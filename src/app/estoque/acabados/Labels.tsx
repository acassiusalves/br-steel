'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Package,
  Printer,
  ScanLine,
  Search,
  Tags,
} from 'lucide-react';
import { format } from 'date-fns';
import {
  InternalLabelPreview,
  useInternalLabelPreview,
} from '@/components/internal-labels/internal-label-preview';
import { Button } from '@/components/ui-v2/button';
import { Checkbox } from '@/components/ui-v2/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui-v2/dialog';
import { Input } from '@/components/ui-v2/input';
import { Label } from '@/components/ui-v2/label';
import { ScrollArea } from '@/components/ui-v2/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui-v2/select';
import { useToast } from '@/hooks/use-toast';
import {
  chooseInventoryLabelCopies,
  getSelectedInventoryLabelEan,
  INVENTORY_LABEL_LIMIT,
  inventoryLabelPrintFields,
  inventoryLabelQuantity,
  InventoryLabelStockChanged,
  maxInventoryLabelCopies,
  type InventoryLabelMode,
  type InventoryLabelPick,
  type InventoryLabelPrint,
  type InventoryLabelProduct,
  type InventoryLabelRecord,
  type InventoryLabelScope,
} from '@/lib/inventory-label-selection';
import { INTERNAL_LABEL_TEMPLATES_PATH, type InternalLabelTemplate } from '@/lib/internal-label-templates';
import {
  INTERNAL_UNIT_LABEL_TEMPLATE,
  isBuiltinInternalUnitLabelTemplate,
} from '@/lib/internal-unit-label-template';
import { createInternalLabelsPdf } from '@/lib/print/internal-label-layout';
import {
  getSavedThermalPrinter,
  listThermalPrinters,
  printPdfToThermalPrinter,
  saveThermalPrinter,
} from '@/lib/print/qz-print';
import { loadInternalLabelTemplates } from '@/services/internal-label-templates-client';
import {
  createInventoryLabelsPdf,
  inventoryLabelDisplayFields,
  type InventoryLabelLayout,
} from '@/lib/print/inventory-label';
import {
  initialInventoryLabelModel,
  readInventoryLabelLayout,
  readInventoryLabelModel,
  reconcileSavedPrinter,
  saveInventoryLabelLayout,
  saveInventoryLabelModel,
} from '@/lib/print/inventory-label-preferences';
import {
  countPrintedInventoryLabels,
  formatInventoryLabelMoment,
  inventoryLabelMark,
  inventoryLabelMarkText,
  inventoryLabelRefKey,
  sortByInventoryLabelEntry,
  withoutInventoryLabel,
  inventoryLabelStatusMap,
} from '@/lib/inventory-label-status';

import { useSearchParams } from 'next/navigation';
import { api, type Props } from './controls';
import { canPrintLot, type Overview } from '@/lib/finished/model';
import { validateEan } from '@/lib/print/gtin';

type LabelProps = Props & {
  scope?: string[];
  plan?: Record<string, number>;
  close: () => void;
  feedback: React.ReactNode;
  initialLot?: string;
};

function buildScope(data: Overview, codes: string[] | undefined, depot: string, sku: string, initialLot?: string): InventoryLabelScope {
  const products = new Map(data.products.map((p) => [p.sku, p]));
  const lotKeys = codes && new Set(codes);
  const records: InventoryLabelRecord[] = [];
  const options = new Map<string, InventoryLabelProduct>();
  for (const lot of data.lots) {
    const product = products.get(lot.sku);
    if (
      !product ||
      product.transit ||
      !canPrintLot(lot) ||
      (lot.status === 'pending' && lot.code !== initialLot) ||
      (lotKeys && !lotKeys.has(lot.code)) ||
      (depot && depot !== String(lot.deposit)) ||
      (sku && sku !== lot.sku)
    )
      continue;
    const gtin = validateEan(product.gtin || '');
    const eans = gtin.checkDigitOk ? [gtin.digits] : [];
    const name = (data.preview ? 'TESTE · ' : '') + product.name;
    const source = lot.owner;
    records.push({
      key: lot.code,
      recordId: lot.code,
      productId: lot.sku,
      sku: lot.sku,
      lot: lot.code,
      serial: lot.serial,
      lotCreatedAt: lot.created,
      warehouseName: String(lot.deposit),
      warehouseId: String(lot.deposit),
      source,
      sourceLabel: source === 'local' ? 'Estoque Local' : 'Bling',
      name,
      eans,
      quantity: lot.remaining,
    });
    if (!lot.serial) options.set(lot.sku, { id: lot.sku, sku: lot.sku, name, source, eans });
  }
  return { records, products: [...options.values()], notices: [] };
}

function printStatuses(data: Overview) {
  const entries = new Map<string, { printCount: number; lastPrintedAt: string | null }>();
  for (const e of data.events)
    if (e.action === 'print')
      for (const line of e.lines) {
        const entry = entries.get(line.lot) ?? { printCount: 0, lastPrintedAt: e.at };
        entry.printCount += line.quantity;
        entries.set(line.lot, entry);
      }
  return inventoryLabelStatusMap(
    data.lots.map((l) => ({
      recordId: l.code,
      source: l.owner,
      enteredAt: l.created,
      tracked: true,
      ...(entries.get(l.code) ?? { printCount: 0, lastPrintedAt: null }),
    })),
  );
}
const VISIBLE_ROWS = 75;
const ORIGINAL_MODEL = 'original';
const modelOption = (model: InternalLabelTemplate) => `${model.id}:${model.revision}`;
const unavailableModel = 'Este modelo foi alterado ou arquivado. Escolha um modelo na lista para continuar.';
const normalize = (text: string) => text.trim().toLocaleLowerCase('pt-BR');
const isSelected = (selected: Record<string, number>, key: string) =>
  Object.prototype.hasOwnProperty.call(selected, key);
const labelRef = (record: InventoryLabelRecord) => ({ source: record.source, recordId: record.recordId });

type PrintSelection = (
  | { mode: 'product'; product: InventoryLabelProduct }
  | { mode: 'row' | 'unit'; picks: readonly InventoryLabelPick[] }
) & { selectedEans: Readonly<Record<string, string>>; includeLotCreatedAt?: boolean };

function resolvePrintSelection(selection: PrintSelection): InventoryLabelPrint[] {
  if (selection.mode === 'product') {
    const p = selection.product;
    return [
      {
        name: p.name,
        sku: p.sku,
        sourceLabel: 'Identificação do produto',
        quantityLabel: 'Produto',
        ean: getSelectedInventoryLabelEan(p, selection.selectedEans),
        code: { kind: 'sku', value: p.id },
      },
    ];
  }
  return selection.picks.flatMap(({ record, copies }) =>
    Array.from({ length: copies }, () => ({
      ...inventoryLabelPrintFields(
        record,
        selection.mode,
        getSelectedInventoryLabelEan(record, selection.selectedEans),
      ),
      code: record.serial
        ? { kind: 'serial' as const, value: record.serial }
        : { kind: 'internal' as const, value: record.recordId },
    })),
  );
}

export function Labels(props: LabelProps) {
  const exporting = useRef(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !exporting.current) props.close();
      }}
    >
      <InventoryLabelDialogContent {...props} exporting={exporting} />
    </Dialog>
  );
}
function InventoryLabelDialogContent({
  data,
  sku,
  save,
  plan,
  initialLot,
  scope: codes,
  close,
  feedback,
  exporting,
}: LabelProps & { exporting: React.MutableRefObject<boolean> }) {
  const { toast } = useToast();
  const canManage = data.admin;
  const params = useSearchParams();
  const depot =
    initialLot || codes || plan
      ? ''
      : (params.get('deposito') ?? (sku ? '' : String(data.preview?.deposit ?? '')));
  const scope = useMemo(() => buildScope(data, initialLot ? [initialLot] : codes, depot, sku, initialLot),
    [data, codes, depot, sku, initialLot]);
  const statuses = useMemo(() => printStatuses(data), [data]);

  const id = useId();
  // Papel, modelo e impressora voltam como na última impressão neste computador.
  const [layout, setLayout] = useState<InventoryLabelLayout>(() => readInventoryLabelLayout() ?? 'sheet');
  const changeLayout = (value: InventoryLabelLayout) => {
    setLayout(value);
    saveInventoryLabelLayout(value);
  };
  const [mode, setMode] = useState<InventoryLabelMode>(plan ? 'unit' : 'row');
  const [productId, setProductId] = useState('');
  const [selected, setSelected] = useState<Record<string, number>>(
    () => plan ?? (initialLot && scope.records.some((r) => r.key === initialLot) ? { [initialLot]: 1 } : {}),
  );
  const [confirmedRowSelection, setConfirmedRowSelection] = useState('');
  const [selectedEans, setSelectedEans] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [onlyWithoutLabel, setOnlyWithoutLabel] = useState(false);
  const [page, setPage] = useState(0);
  const [output, setOutput] = useState<'pdf' | 'thermal' | null>(null);
  const generating = output !== null;
  const [printer, setPrinter] = useState(() => getSavedThermalPrinter('inventory'));
  const [printers, setPrinters] = useState<string[] | null>(null);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [printerError, setPrinterError] = useState('');
  const [printerNotice, setPrinterNotice] = useState('');
  const [missingPrinter, setMissingPrinter] = useState<string | null>(null);
  const printersDetected = useRef(false);
  const printerInput = useRef<HTMLButtonElement>(null);
  const generatingRef = useRef(false);
  const [error, setError] = useState('');
  const [stockChanged, setStockChanged] = useState(false);
  const [confirmedReprint, setConfirmedReprint] = useState('');
  const [models, setModels] = useState<InternalLabelTemplate[]>([]);
  const userSelected = useRef(false);
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelError, setModelError] = useState(false);
  useEffect(() => {
    if (printerNotice) printerInput.current?.focus();
  }, [printerNotice]);
  const chosenModel =
    modelChoice === modelOption(INTERNAL_UNIT_LABEL_TEMPLATE)
      ? INTERNAL_UNIT_LABEL_TEMPLATE
      : models.find((model) => modelOption(model) === modelChoice);
  const builtinUnitModel = isBuiltinInternalUnitLabelTemplate(chosenModel);
  const missingModel = Boolean(modelChoice && modelChoice !== ORIGINAL_MODEL && !chosenModel);
  const refreshPrinters = useCallback(async () => {
    setLoadingPrinters(true);
    setPrinterError('');
    try {
      const available = await listThermalPrinters();
      const { printer: kept, missing } = reconcileSavedPrinter(printer, available);
      setPrinters(available);
      setPrinter(kept);
      setMissingPrinter(missing);
      return available;
    } catch {
      const message =
        'Não foi possível consultar as impressoras pelo QZ Tray. Abra o QZ Tray neste computador, permita o acesso e abra a lista novamente.';
      setPrinters(null);
      setPrinterError(message);
      throw new Error(message);
    } finally {
      setLoadingPrinters(false);
    }
  }, [printer]);
  const refreshModels = useCallback(async (signal?: AbortSignal) => {
    setLoadingModels(true);
    setModelError(false);
    try {
      const loaded = await loadInternalLabelTemplates({ signal });
      if (signal?.aborted) return;
      setModels(loaded);
      const defaultModel = loaded.find((model) => model.isDefault);
      const initial = initialInventoryLabelModel(
        readInventoryLabelModel(),
        [ORIGINAL_MODEL, modelOption(INTERNAL_UNIT_LABEL_TEMPLATE), ...loaded.map(modelOption)],
        defaultModel ? modelOption(defaultModel) : ORIGINAL_MODEL,
      );
      setModelChoice((previous) => (userSelected.current ? previous : initial));
    } catch {
      if (signal?.aborted) return;
      setModelError(true);
      const initial = initialInventoryLabelModel(
        readInventoryLabelModel(),
        [ORIGINAL_MODEL, modelOption(INTERNAL_UNIT_LABEL_TEMPLATE)],
        ORIGINAL_MODEL,
      );
      setModelChoice((previous) => previous ?? initial);
    } finally {
      if (!signal?.aborted) setLoadingModels(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refreshModels(controller.signal);
    return () => controller.abort();
  }, [refreshModels]);
  useEffect(() => {
    const refresh = () => {
      void refreshModels();
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshModels]);
  // Com papel térmico, consulta o QZ Tray ao abrir para mostrar a impressora salva já escolhida.
  useEffect(() => {
    if (layout !== 'thermal' || printersDetected.current) return;
    printersDetected.current = true;
    void refreshPrinters().catch(() => {});
  }, [layout, refreshPrinters]);
  const product = scope.products.find((option) => option.id === productId);
  const itemMode = mode === 'unit' ? 'unit' : 'row';
  const eligible = useMemo(
    () =>
      sortByInventoryLabelEntry(
        scope.records.filter((record) => maxInventoryLabelCopies(record, itemMode) > 0),
        labelRef,
        statuses,
      ),
    [itemMode, scope.records, statuses],
  );
  const picks = eligible.flatMap((record) =>
    isSelected(selected, record.key) ? [{ record, copies: selected[record.key] }] : [],
  );
  const quantitySelectionKey = JSON.stringify(picks.map(({ record }) => [record.key, record.quantity]));
  const needsQuantityChoice =
    mode === 'row' &&
    picks.some(({ record }) => !record.serial && maxInventoryLabelCopies(record, 'unit') > 1) &&
    confirmedRowSelection !== quantitySelectionKey;
  const reprintCount =
    mode === 'product'
      ? 0
      : countPrintedInventoryLabels(
          picks.map(({ record }) => record),
          statuses,
        );
  const reprintKey = JSON.stringify(picks.map(({ record }) => record.key));
  const needsReprintConfirmation = reprintCount > 0 && confirmedReprint !== reprintKey;
  const canLabelUnits = picks.every(({ record }) => maxInventoryLabelCopies(record, 'unit') > 0);
  const unitLabelTotal = picks.reduce((sum, { record }) => sum + maxInventoryLabelCopies(record, 'unit'), 0);
  const invalidQuantity = picks.some(
    ({ record, copies }) =>
      !Number.isSafeInteger(copies) || copies < 1 || copies > maxInventoryLabelCopies(record, itemMode),
  );
  const total = mode === 'product' ? Number(!!product) : picks.reduce((sum, pick) => sum + pick.copies, 0);
  const eanOptions = new Map<string, { id: string; sku: string | null; name: string; eans: readonly string[] }>();
  if (mode === 'product' && product && product.eans.length > 1) eanOptions.set(product.id, product);
  if (mode !== 'product')
    for (const { record } of picks) {
      if (record.eans.length > 1)
        eanOptions.set(record.productId, {
          id: record.productId,
          sku: record.sku,
          name: record.name,
          eans: record.eans,
        });
    }
  const searched = eligible.filter(
    (record) =>
      !search.trim() ||
      [record.name, record.sku, record.serial, record.lot, record.warehouseName, record.sourceLabel].some(
        (field) => normalize(field ?? '').includes(normalize(search)),
      ),
  );
  const withoutLabel = withoutInventoryLabel(searched, statuses);
  const filtered = onlyWithoutLabel ? withoutLabel : searched;
  const availableCount = mode === 'product' ? scope.products.length : eligible.length;
  const availableLabel = mode === 'product' ? 'produto' : 'item';
  const pages = Math.max(1, Math.ceil(filtered.length / VISIBLE_ROWS));
  const visible = filtered.slice(page * VISIBLE_ROWS, (page + 1) * VISIBLE_ROWS);
  const disabled = generating || stockChanged || !data.ledger;
  const selectRecords = (records: readonly InventoryLabelRecord[]) => {
    setSelected((previous) => ({
      ...previous,
      ...Object.fromEntries(
        records.map((record) => [record.key, previous[record.key] || maxInventoryLabelCopies(record, itemMode)]),
      ),
    }));
    setError('');
  };
  const missingUnitSerial = builtinUnitModel && (mode === 'product' || picks.some(({ record }) => !record.serial));
  const preview =
    mode === 'product'
      ? product
        ? [
            {
              ...product,
              ean: getSelectedInventoryLabelEan(product, selectedEans),
              sourceLabel: 'Identificação do produto',
              quantityLabel: 'Produto',
            },
          ]
        : []
      : picks
          .slice(0, 5)
          .map(({ record }) =>
            inventoryLabelPrintFields(record, itemMode, getSelectedInventoryLabelEan(record, selectedEans)),
          );

  const firstRecord = mode === 'product' ? undefined : picks[0]?.record;
  const previewProduct = mode === 'product' ? product : undefined;
  const firstEanPreference = selectedEans[firstRecord?.productId ?? previewProduct?.id ?? ''];
  const [previewOpen, setPreviewOpen] = useState(true);

  const hasCustomModel = Boolean(chosenModel);
  const includeLotCreatedAt = Boolean(chosenModel?.fields.some((field) => field.key === 'lotCreatedAt'));
  const previewRequest = useMemo<PrintSelection | null>(() => {
    if (!hasCustomModel || !previewOpen) return null;
    if (previewProduct)
      return {
        mode: 'product',
        product: previewProduct,
        selectedEans: firstEanPreference ? { [previewProduct.id]: firstEanPreference } : {},
      };
    if (firstRecord)
      return {
        mode: itemMode,
        picks: [{ record: firstRecord, copies: 1 }],
        includeLotCreatedAt,
        selectedEans: firstEanPreference ? { [firstRecord.productId]: firstEanPreference } : {},
      };
    return null;
  }, [
    firstEanPreference,
    firstRecord,
    hasCustomModel,
    includeLotCreatedAt,
    itemMode,
    previewOpen,
    previewProduct,
  ]);
  const currentPreview = useMemo(
    () => (previewRequest ? { label: resolvePrintSelection(previewRequest)[0] } : null),
    [previewRequest],
  );
  const visualPreview = useInternalLabelPreview(chosenModel ?? null, currentPreview?.label ?? null, true);
  async function registerPrints(selection: PrintSelection) {
    if (selection.mode === 'product') return;
    const [first, ...additional] = selection.picks.map(({ record, copies }) => ({ lot: record.recordId, copies }));
    const ok = await save({
      action: 'print',
      ...first,
      additional,
      layout: layout === 'sheet' ? 'a4' : 'thermal',
      reprint: reprintCount > 0,
    });
    if (!ok)
      toast({
        title: 'Impressão sem registro',
        description: 'Confira o histórico antes de repetir.',
        variant: 'destructive',
      });
  }
  const generate = async (target: 'pdf' | 'thermal') => {
    if (
      generatingRef.current ||
      !total ||
      invalidQuantity ||
      total > INVENTORY_LABEL_LIMIT ||
      stockChanged ||
      !modelChoice ||
      missingModel ||
      needsQuantityChoice ||
      missingUnitSerial ||
      needsReprintConfirmation
    )
      return;
    if (target === 'thermal' && layout !== 'thermal') return;
    generatingRef.current = true;
    exporting.current = true;
    setOutput(target);
    setError('');
    setPrinterNotice('');
    try {
      if (chosenModel && !builtinUnitModel) {
        let latest: InternalLabelTemplate[];
        try {
          latest = await loadInternalLabelTemplates();
        } catch {
          throw new Error(
            'Não foi possível confirmar se o modelo continua ativo. Tente novamente ou escolha o modelo original.',
          );
        }
        setModels(latest);
        if (!latest.some((model) => modelOption(model) === modelChoice)) throw new Error(unavailableModel);
      }
      const selection: PrintSelection | null =
        mode === 'product'
          ? product
            ? { mode: 'product', product, selectedEans }
            : null
          : { mode: itemMode, picks, selectedEans, includeLotCreatedAt };
      if (!selection) return;
      if (selection.mode !== 'product' && selection.picks.length !== Object.keys(selected).length)
        throw new InventoryLabelStockChanged();

      const response = await fetch(api, { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível conferir o estoque. Tente novamente.');
      const current: Overview = (await response.json()).data;
      if (!current.manage || !current.ledger || current.version !== data.version)
        throw new InventoryLabelStockChanged();
      const labels = resolvePrintSelection(selection);
      const doc = chosenModel
        ? await createInternalLabelsPdf(labels, chosenModel, layout, { fitBarcodes: true })
        : await createInventoryLabelsPdf(labels, layout);
      if (target === 'thermal') {
        // Reconferir a lista no envio evita usar uma preferência removida do computador.
        const available = await refreshPrinters();
        // No Estoque a primeira escolha é sempre explícita, inclusive para marcas não reconhecidas.
        const selectedPrinter = printer && available.includes(printer) ? printer : null;
        setPrinter(selectedPrinter);
        if (!selectedPrinter) {
          if (!available.length)
            throw new Error(
              'O QZ Tray não retornou impressoras. Confira se a térmica está instalada neste computador, reabra o QZ Tray e tente novamente.',
            );
          setPrinterNotice(
            'Escolha uma das impressoras encontradas pelo QZ Tray e clique em Imprimir na térmica para confirmar. Nenhuma etiqueta foi enviada.',
          );
          return;
        }
        const dataUri = doc.output('datauristring');
        await printPdfToThermalPrinter(selectedPrinter, dataUri.slice(dataUri.indexOf(',') + 1), {
          width: doc.internal.pageSize.getWidth(),
          height: doc.internal.pageSize.getHeight(),
        });
        saveThermalPrinter(selectedPrinter, 'inventory');
        await registerPrints(selection);
        toast({
          title: 'Etiquetas enviadas à térmica',
          description: `${labels.length} etiqueta(s) para ${selectedPrinter}.`,
        });
      } else {
        doc.save(`etiquetas-estoque-${format(new Date(), 'yyyyMMdd-HHmm')}.pdf`);
        await registerPrints(selection);
        toast({ title: 'PDF de etiquetas gerado', description: `${labels.length} etiqueta(s) no arquivo.` });
      }
      close();
    } catch (error) {
      if (error instanceof InventoryLabelStockChanged) {
        setStockChanged(true);
      }
      setError(
        error instanceof Error ? error.message : 'Não foi possível preparar as etiquetas. Tente novamente.',
      );
    } finally {
      generatingRef.current = false;
      exporting.current = false;
      setOutput(null);
    }
  };

  return (
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0"
      closeLabel="Fechar impressão de etiquetas"
    >
      <DialogHeader className="shrink-0 space-y-1.5 border-border bg-card px-5 py-5 pr-14 text-left sm:px-6 sm:pr-14">
        <DialogTitle className="flex items-center gap-2.5 text-xl">
          <Printer className="h-5 w-5 text-primary" aria-hidden /> Imprimir etiquetas
        </DialogTitle>
        <DialogDescription className="text-foreground/65">
          {initialLot && data.lots.some(l => l.code === initialLot && l.status === 'pending')
            ? 'Lote pendente de conferência no Bling. Imprimir não libera o saldo para picking.'
            : 'Selecione as peças, confira a etiqueta e escolha onde imprimir.'}
        </DialogDescription>
      </DialogHeader>
      <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden">
        <section
          aria-labelledby={`${id}-items-title`}
          className="min-w-0 space-y-5 px-5 py-5 sm:px-6 lg:overflow-y-auto"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id={`${id}-items-title`} className="text-base font-semibold">
                Peças e lotes
              </h3>
              <p className="mt-1 text-xs text-foreground/65">
                Itens do recorte atual, do que entrou por último para o mais antigo.
              </p>
            </div>
            <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium tabular-nums">
              {inventoryLabelQuantity.format(availableCount)} {availableLabel}
              {availableCount === 1 ? '' : 's'}
            </span>
          </div>
          {feedback}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-type`}>Identificar por</Label>
            <Select
              value={mode}
              disabled={disabled}
              onValueChange={(value) => {
                setMode(value as InventoryLabelMode);
                setSelected({});
                setPage(0);
                setError('');
              }}
            >
              <SelectTrigger id={`${id}-type`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="row">Lote ou linha de estoque</SelectItem>
                <SelectItem value="unit">Unidade</SelectItem>
                <SelectItem value="product" disabled={builtinUnitModel}>
                  Produto sem SN
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {missingUnitSerial && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
            >
              <ScanLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>Este modelo precisa de um SN em cada peça. Selecione um lote com SN ou escolha outro modelo.</p>
            </div>
          )}
          {mode === 'product' ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-product`}>Produto da etiqueta</Label>
              <Select
                value={productId}
                onValueChange={(value) => {
                  setProductId(value);
                  setError('');
                }}
                disabled={disabled || !scope.products.length}
              >
                <SelectTrigger id={`${id}-product`}>
                  <SelectValue
                    placeholder={
                      scope.products.length ? 'Selecione um produto' : 'Nenhum produto elegível no recorte'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {scope.products.map((option) => (
                    <SelectItem value={option.id} key={option.id}>
                      {option.name} · {option.sku || 'Sem SKU'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-foreground/65">
                Identifica o produto, sem vincular saldo, depósito ou unidade.
              </p>
            </div>
          ) : (
            <div className="min-w-0 space-y-3">
              <p className="text-xs text-foreground/65">
                {mode === 'unit'
                  ? 'Cada SN identifica uma peça. Nas linhas sem SN, ajuste quantas cópias deseja imprimir.'
                  : 'Selecione as peças ou os lotes que deseja etiquetar.'}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[12rem] flex-1 space-y-1.5">
                  <Label htmlFor={`${id}-search`}>Buscar na seleção</Label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-foreground/60"
                      aria-hidden
                    />
                    <Input
                      id={`${id}-search`}
                      className="h-11 pl-10 placeholder:text-foreground/60"
                      value={search}
                      placeholder="Produto, SKU, SN ou lote"
                      disabled={disabled}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setPage(0);
                      }}
                    />
                  </div>
                </div>
                {(!!withoutLabel.length || onlyWithoutLabel) && (
                  <div className="flex h-11 items-center gap-2">
                    <Checkbox
                      id={`${id}-only-without-label`}
                      checked={onlyWithoutLabel}
                      disabled={disabled}
                      onCheckedChange={(value) => {
                        setOnlyWithoutLabel(value === true);
                        setPage(0);
                      }}
                    />
                    <Label htmlFor={`${id}-only-without-label`} className="cursor-pointer text-sm font-normal">
                      Só sem etiqueta ({inventoryLabelQuantity.format(withoutLabel.length)})
                    </Label>
                  </div>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || !visible.length}
                  onClick={() => selectRecords(visible)}
                >
                  Selecionar exibidos
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || !filtered.length}
                  onClick={() => selectRecords(filtered)}
                >
                  Selecionar todos ({inventoryLabelQuantity.format(filtered.length)})
                </Button>
                {!!withoutLabel.length && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      setSelected({});
                      selectRecords(withoutLabel);
                    }}
                  >
                    Selecionar sem etiqueta ({inventoryLabelQuantity.format(withoutLabel.length)})
                  </Button>
                )}
                {!!picks.length && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      setSelected({});
                      setError('');
                    }}
                  >
                    Limpar seleção
                  </Button>
                )}
              </div>
              <ScrollArea className="h-72 rounded-lg border border-border bg-card">
                <div className="divide-y">
                  {visible.map((record, index) => {
                    const entryId = `${id}-item-${index}`;
                    const checked = isSelected(selected, record.key);
                    const copyLimit = maxInventoryLabelCopies(record, itemMode);
                    const status = statuses.get(inventoryLabelRefKey(record));
                    const entry = formatInventoryLabelMoment(status?.enteredAt);
                    const mark = inventoryLabelMark(status);
                    const markText = inventoryLabelMarkText(mark);
                    return (
                      <div
                        className={`grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 px-4 py-3.5 transition-colors ${checked ? 'bg-primary/5' : 'hover:bg-muted/40'}`}
                        key={record.key}
                      >
                        <Checkbox
                          id={entryId}
                          className="mt-1"
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(value) => {
                            setSelected((previous) => {
                              const next = { ...previous };
                              if (value === true) next[record.key] = copyLimit;
                              else delete next[record.key];
                              return next;
                            });
                            setError('');
                          }}
                        />
                        <Label htmlFor={entryId} className="min-w-0 cursor-pointer leading-snug">
                          <span className="block break-words text-sm font-medium [overflow-wrap:anywhere]">
                            {record.name}
                          </span>
                          <span className="mt-1 block break-all text-xs font-normal text-foreground/65">
                            SKU {record.sku || 'não informado'}
                          </span>
                          <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-normal text-foreground/65">
                            {record.lot && (
                              <span>
                                Lote <span className="font-medium text-foreground">{record.lot}</span>
                              </span>
                            )}
                            <span>
                              Saldo:{' '}
                              <span className="tabular-nums">
                                {inventoryLabelQuantity.format(record.quantity)}
                              </span>
                            </span>
                            {entry && (
                              <span>
                                Entrada <span className="font-medium tabular-nums text-foreground">{entry}</span>
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block break-words text-xs font-normal text-foreground/65">
                            {record.warehouseName} · {record.sourceLabel}
                          </span>
                        </Label>
                        <div className="col-start-2 flex min-w-0 flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            {record.serial ? (
                              <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
                                <ScanLine className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                <span className="min-w-0 break-all">SN {record.serial}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-foreground/70">
                                <Package className="h-3.5 w-3.5" aria-hidden /> Sem SN
                              </span>
                            )}
                            {markText && (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                                  mark.kind === 'printed'
                                    ? 'bg-accent text-accent-foreground'
                                    : 'bg-amber-50 text-amber-950 dark:bg-amber-500/10 dark:text-amber-100'
                                }`}
                              >
                                {mark.kind === 'printed' ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                ) : (
                                  <Tags className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                )}
                                {markText}
                              </span>
                            )}
                          </div>
                          {mode === 'unit' && checked && !record.serial && (
                            <div className="flex shrink-0 items-center gap-2">
                              <Label htmlFor={`${entryId}-copies`} className="text-xs">
                                Etiquetas
                              </Label>
                              <Input
                                id={`${entryId}-copies`}
                                type="number"
                                min={1}
                                max={copyLimit}
                                step={1}
                                disabled={disabled}
                                className="h-9 w-20 tabular-nums"
                                aria-label={`Quantidade de etiquetas de ${record.name} · ${record.lot || record.warehouseName}`}
                                aria-invalid={
                                  selected[record.key] < 1 ||
                                  selected[record.key] > copyLimit ||
                                  !Number.isSafeInteger(selected[record.key])
                                }
                                value={selected[record.key] || ''}
                                onChange={(event) => {
                                  setSelected((previous) => ({
                                    ...previous,
                                    [record.key]: Number(event.target.value),
                                  }));
                                  setError('');
                                }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {!visible.length && (
                    <p className="px-6 py-16 text-center text-sm text-foreground/65">
                      {onlyWithoutLabel
                        ? 'Nenhuma peça sem etiqueta neste recorte.'
                        : search.trim()
                          ? 'Nenhum item encontrado na seleção.'
                          : 'Nenhum item deste tipo no recorte. Confira os filtros ou escolha outro tipo de etiqueta.'}
                    </p>
                  )}
                </div>
              </ScrollArea>
              {pages > 1 && (
                <div className="flex items-center justify-end gap-2 text-xs text-foreground/65">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || page === 0}
                    onClick={() => setPage((previous) => previous - 1)}
                  >
                    Anterior
                  </Button>
                  <span>
                    Página {page + 1} de {pages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || page + 1 === pages}
                    onClick={() => setPage((previous) => previous + 1)}
                  >
                    Próxima
                  </Button>
                </div>
              )}
            </div>
          )}
          {needsQuantityChoice && !missingUnitSerial && (
            <div
              className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-4"
              role="group"
              aria-label="Quantidade de etiquetas para produtos sem SN"
            >
              <p className="text-sm font-medium">Quantas cópias para os itens sem SN?</p>
              <p className="text-xs text-foreground/65">
                Escolha uma etiqueta para cada lote ou uma cópia para cada unidade do saldo.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setConfirmedRowSelection(quantitySelectionKey)}
                >
                  Uma por lote ou linha ({picks.length})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || !canLabelUnits}
                  onClick={() => {
                    const units = chooseInventoryLabelCopies(picks, 'unit');
                    setSelected(Object.fromEntries(units.map(({ record, copies }) => [record.key, copies])));
                    setMode('unit');
                    setError('');
                  }}
                >
                  Uma por unidade ({unitLabelTotal})
                </Button>
              </div>
              <p className="text-xs text-foreground/65">
                As cópias repetem o código existente. Para identificar uma peça específica, selecione um lote com
                número de série.
              </p>
            </div>
          )}
          {needsReprintConfirmation && (
            <div
              role="group"
              aria-label="Peças com etiqueta já impressa"
              className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
            >
              <p className="text-sm font-medium">
                {reprintCount === 1
                  ? '1 peça selecionada já tem etiqueta impressa.'
                  : `${inventoryLabelQuantity.format(reprintCount)} peças selecionadas já têm etiqueta impressa.`}
              </p>
              <p className="text-xs">
                A nova etiqueta repete o mesmo código. Confira se ela vai para a mesma peça.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => setConfirmedReprint(reprintKey)}
              >
                Imprimir de novo mesmo assim
              </Button>
            </div>
          )}

          {invalidQuantity && (
            <p role="alert" className="text-sm text-destructive">
              Informe uma quantidade inteira entre 1 e o saldo disponível.
            </p>
          )}
          {total > INVENTORY_LABEL_LIMIT && (
            <p role="alert" className="text-sm text-destructive">
              Selecione até {INVENTORY_LABEL_LIMIT} etiquetas por impressão.
            </p>
          )}
          {!!scope.notices.length && (
            <details className="rounded-md border bg-muted/30 px-3 py-2 text-sm text-foreground/65">
              <summary className="cursor-pointer">
                Disponíveis apenas como etiqueta de produto: {scope.notices.length}
              </summary>
              <ScrollArea className="mt-2 max-h-32 [&>[data-radix-scroll-area-viewport]]:max-h-32">
                <ul className="space-y-1 text-xs">
                  {scope.notices.map((notice) => (
                    <li key={notice.key}>
                      {notice.name} · {notice.warehouseName} · {notice.sourceLabel}: {notice.reason}
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </details>
          )}
        </section>
        <aside
          aria-label="Configuração e prévia das etiquetas"
          className="min-w-0 space-y-6 border-t border-border bg-muted/25 px-5 py-5 sm:px-6 lg:overflow-y-auto lg:border-l lg:border-t-0"
        >
          <section aria-labelledby={`${id}-settings-title`} className="space-y-4">
            <h3 id={`${id}-settings-title`} className="text-base font-semibold">
              Modelo e impressão
            </h3>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Label htmlFor={`${id}-model`}>Modelo de etiqueta</Label>
                {canManage && (
                  <Link
                    href={INTERNAL_LABEL_TEMPLATES_PATH}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
                  >
                    Gerenciar modelos <ExternalLink className="h-3 w-3" aria-hidden />
                  </Link>
                )}
              </div>
              <Select
                value={modelChoice ?? ''}
                disabled={disabled}
                onValueChange={(value) => {
                  userSelected.current = true;
                  setModelChoice(value);
                  saveInventoryLabelModel(value);
                  setError('');
                  if (value === modelOption(INTERNAL_UNIT_LABEL_TEMPLATE)) {
                    changeLayout('thermal');
                    if (mode === 'product') {
                      setMode('row');
                      setSelected({});
                      setPage(0);
                    }
                  }
                }}
              >
                <SelectTrigger id={`${id}-model`}>
                  <SelectValue placeholder="Buscando modelos…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ORIGINAL_MODEL}>Modelo original</SelectItem>
                  <SelectItem value={modelOption(INTERNAL_UNIT_LABEL_TEMPLATE)}>
                    Unidade com SN · 50 × 30 mm
                  </SelectItem>
                  {missingModel && modelChoice && (
                    <SelectItem value={modelChoice} disabled>
                      Modelo indisponível
                    </SelectItem>
                  )}
                  {models.map((model) => (
                    <SelectItem key={model.id} value={modelOption(model)}>
                      {model.name} · {model.width.toLocaleString('pt-BR')} × {model.height.toLocaleString('pt-BR')}{' '}
                      mm{model.isDefault ? ' · Padrão' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {loadingModels && (
                <p role="status" className="text-xs text-foreground/65">
                  Buscando modelos ativos…
                </p>
              )}
              {modelError && (
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-foreground/65">
                  <p>
                    Não foi possível carregar os modelos ativos. O modelo original e Unidade com SN estão
                    disponíveis.
                  </p>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto px-0"
                    disabled={disabled}
                    onClick={() => void refreshModels()}
                  >
                    Tentar de novo
                  </Button>
                </div>
              )}
              {missingModel && !error && (
                <p role="alert" className="text-xs text-destructive">
                  {unavailableModel}
                </p>
              )}
              {builtinUnitModel && (
                <p className="text-xs text-foreground/65">Nome, SN, data de entrada e lote na mesma etiqueta.</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-format`}>Papel de impressão</Label>
              <Select
                value={layout}
                onValueChange={(value) => {
                  changeLayout(value as InventoryLabelLayout);
                  setError('');
                }}
                disabled={disabled}
              >
                <SelectTrigger id={`${id}-format`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sheet">{chosenModel ? 'A4' : 'A4 · 3 colunas'}</SelectItem>
                  <SelectItem value="thermal">
                    {chosenModel
                      ? `Térmica · ${chosenModel.width.toLocaleString('pt-BR')} × ${chosenModel.height.toLocaleString('pt-BR')} mm`
                      : 'Térmica · 70 × 35 mm'}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {layout === 'thermal' && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-printer`}>Impressora térmica</Label>
                <Select
                  value={printers?.includes(printer ?? '') ? (printer ?? '') : ''}
                  disabled={disabled}
                  onOpenChange={(open) => {
                    if (open) void refreshPrinters().catch(() => {});
                  }}
                  onValueChange={(value) => {
                    setPrinter(value);
                    saveThermalPrinter(value, 'inventory');
                    setMissingPrinter(null);
                    setPrinterNotice('');
                    setError('');
                  }}
                >
                  <SelectTrigger ref={printerInput} id={`${id}-printer`}>
                    <SelectValue placeholder="Selecione uma impressora deste computador" />
                  </SelectTrigger>
                  <SelectContent>
                    {loadingPrinters && (
                      <div
                        role="status"
                        className="flex items-center gap-2 px-2 py-1.5 text-xs text-foreground/65"
                      >
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Consultando impressoras…
                      </div>
                    )}
                    {(printers ?? []).map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                    {!loadingPrinters && printers?.length === 0 && (
                      <div className="px-2 py-1.5 text-xs text-foreground/65">
                        O QZ Tray não retornou impressoras.
                      </div>
                    )}
                  </SelectContent>
                </Select>
                {printer && printers === null && (
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-foreground/65">
                    <p className="min-w-0 break-words [overflow-wrap:anywhere]">
                      Preferida para o Estoque: {printer}.
                    </p>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0"
                      disabled={disabled}
                      onClick={() => {
                        setPrinter(null);
                        setError('');
                      }}
                    >
                      Escolher outra ao imprimir
                    </Button>
                  </div>
                )}
                {missingPrinter && !printer && (
                  <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">
                    A impressora salva “{missingPrinter}” não foi encontrada neste computador. Escolha outra na
                    lista.
                  </p>
                )}
                {printerNotice && (
                  <p role="status" className="rounded-md border bg-muted/50 px-3 py-2 text-sm">
                    {printerNotice}
                  </p>
                )}
                {printerError && (
                  <p role="alert" className="text-xs text-destructive">
                    {printerError}
                  </p>
                )}
                <p className="text-xs text-foreground/65">
                  A impressora escolhida fica salva neste computador para as próximas impressões. Use no driver o
                  mesmo tamanho de papel.
                </p>
              </div>
            )}
          </section>
          {!!eanOptions.size && (
            <div className="space-y-2">
              <Label>EAN na etiqueta</Label>
              <ScrollArea className={eanOptions.size > 3 ? 'h-36' : undefined}>
                <div className="grid gap-2 sm:grid-cols-2">
                  {Array.from(eanOptions.values()).map((option) => (
                    <Select
                      key={option.id}
                      disabled={disabled}
                      value={getSelectedInventoryLabelEan(option, selectedEans)}
                      onValueChange={(value) => {
                        setSelectedEans((previous) => ({ ...previous, [option.id]: value }));
                        setError('');
                      }}
                    >
                      <SelectTrigger aria-label={`EAN de ${option.sku || option.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {option.eans.map((ean) => (
                          <SelectItem value={ean} key={ean}>
                            {ean} · {option.sku || option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ))}
                </div>
              </ScrollArea>
            </div>
          )}
          <section aria-label="Prévia da etiqueta" className="space-y-3 border-t border-border pt-5">
            {chosenModel && (firstRecord || previewProduct) && (
              <details
                className="min-w-0 text-sm"
                open={previewOpen}
                onToggle={(event) => setPreviewOpen(event.currentTarget.open)}
              >
                <summary className="cursor-pointer font-medium">Prévia da primeira etiqueta</summary>
                {previewOpen && (
                  <div className="mt-3 space-y-3">
                    {!currentPreview && (
                      <p role="status" className="flex items-center gap-2 text-xs text-foreground/65">
                        <Loader2 className="h-4 w-4 animate-spin" /> Conferindo os dados e códigos do primeiro
                        item…
                      </p>
                    )}
                    {currentPreview?.label && !visualPreview.error && (
                      <InternalLabelPreview
                        template={chosenModel}
                        result={visualPreview.current}
                        loading={visualPreview.loading}
                        compact
                      />
                    )}
                    {visualPreview.current?.issues.map(({ fieldId, message }) => (
                      <p key={fieldId} className="text-xs text-destructive">
                        {message}
                      </p>
                    ))}
                    {visualPreview.current &&
                      !visualPreview.current.blocks.length &&
                      !visualPreview.current.issues.length && (
                        <p className="text-xs text-foreground/65">
                          O primeiro item não tem dados para os campos deste modelo.
                        </p>
                      )}
                    {visualPreview.error && (
                      <p role="alert" className="text-xs text-destructive">
                        {visualPreview.error}
                      </p>
                    )}
                  </div>
                )}
              </details>
            )}
            {(!chosenModel || (!firstRecord && !previewProduct)) && (
              <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-5 py-6 text-center">
                {chosenModel ? (
                  <ScanLine className="h-6 w-6 text-foreground/45" aria-hidden />
                ) : (
                  <FileText className="h-6 w-6 text-foreground/45" aria-hidden />
                )}
                <p className="text-sm font-medium">
                  {!firstRecord && !previewProduct ? 'Sua etiqueta aparece aqui' : 'Modelo original'}
                </p>
                <p className="max-w-60 text-xs leading-relaxed text-foreground/65">
                  {!firstRecord && !previewProduct
                    ? 'Selecione uma peça ou lote para conferir as informações.'
                    : 'Gere o PDF para conferir a apresentação deste modelo.'}
                </p>
              </div>
            )}
            {!!preview.length && (
              <details className="mt-2 text-xs text-foreground/65">
                <summary className="cursor-pointer">Prévia dos dados</summary>
                <ul className="mt-1 divide-y">
                  {preview.map((label, index) => (
                    <li key={index} className="break-words py-1.5">
                      <strong>{label.name}</strong> · {inventoryLabelDisplayFields(label).join(' · ')}
                    </li>
                  ))}
                </ul>
                {picks.slice(0, 5).some(({ record }) => record.source === 'local') && (
                  <p>O código interno do estoque Local é confirmado ao preparar a impressão.</p>
                )}
              </details>
            )}
            {!chosenModel &&
              mode !== 'product' &&
              picks.some(({ record }) => record.source === 'bling' && !record.serial) && (
                <p className="text-xs leading-relaxed text-foreground/65">
                  Sem SN, o código de barras identifica o produto. O lote aparece por escrito.
                </p>
              )}
          </section>
        </aside>
      </div>
      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2.5 border-t border-destructive/20 bg-destructive/5 px-5 py-3 text-sm text-destructive sm:px-6"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 break-words">{error}</p>
        </div>
      )}
      <DialogFooter className="shrink-0 flex-col gap-3 border-border bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:space-x-0 sm:px-6">
        <div className="min-w-0 text-sm" aria-live="polite">
          <p className="font-semibold">
            {invalidQuantity
              ? 'Revise a quantidade de etiquetas'
              : `${inventoryLabelQuantity.format(total)} ${total === 1 ? 'etiqueta selecionada' : 'etiquetas selecionadas'}`}
          </p>
          <p className="mt-0.5 text-xs text-foreground/65">
            {layout === 'thermal'
              ? `${chosenModel?.width ?? 70} × ${chosenModel?.height ?? 35} mm · Térmica`
              : 'Papel A4'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Button variant="ghost" className="h-11" onClick={close} disabled={generating}>
            {stockChanged ? 'Voltar ao estoque' : 'Cancelar'}
          </Button>
          <Button
            type="button"
            className="h-11"
            variant={layout === 'thermal' ? 'outline' : 'default'}
            onClick={() => void generate('pdf')}
            disabled={
              disabled ||
              loadingPrinters ||
              needsQuantityChoice ||
              missingUnitSerial ||
              !modelChoice ||
              missingModel ||
              total < 1 ||
              invalidQuantity ||
              total > INVENTORY_LABEL_LIMIT ||
              needsReprintConfirmation
            }
          >
            {output === 'pdf' ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <FileText className="mr-2 h-4 w-4" />
            )}
            {output === 'pdf' ? 'Gerando PDF…' : 'Gerar PDF'}
          </Button>
          {layout === 'thermal' && (
            <Button
              type="button"
              className="col-span-2 h-11 sm:col-span-1"
              onClick={() => void generate('thermal')}
              disabled={
                disabled ||
                loadingPrinters ||
                needsQuantityChoice ||
                missingUnitSerial ||
                !modelChoice ||
                missingModel ||
                total < 1 ||
                invalidQuantity ||
                total > INVENTORY_LABEL_LIMIT ||
                needsReprintConfirmation
              }
            >
              {output === 'thermal' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Printer className="mr-2 h-4 w-4" />
              )}
              {output === 'thermal' ? 'Enviando…' : 'Imprimir na térmica'}
            </Button>
          )}
        </div>
      </DialogFooter>
    </DialogContent>
  );
}
