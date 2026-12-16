'use client';

import { ArrowLeft, Barcode, Copy, Download, GripVertical, Loader2, Plus, Trash2, Type } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';

import { Button } from '@/components/ui-v2/button';
import { Checkbox } from '@/components/ui-v2/checkbox';
import { Input } from '@/components/ui-v2/input';
import { Label } from '@/components/ui-v2/label';
import { INTERNAL_LABEL_BARCODE_SOURCES, INTERNAL_LABEL_FIELDS, INTERNAL_LABEL_TEMPLATE_LIMITS as limits,
  internalLabelBarcodeSource, internalLabelFieldLabel, isInternalLabelBarcode, isInternalLabelBarcodeVariable,
  type InternalLabelBarcodeSource, type InternalLabelField, type InternalLabelFieldKey, type InternalLabelTemplateInput,
} from '@/lib/internal-label-templates';
import type { InventoryLabelPrint } from '@/lib/inventory-label-selection';
import { createInternalLabelsPdf } from '@/lib/print/internal-label-layout';
import { fitInternalLabelFieldToPrintArea, fitInternalLabelTemplateToPrintArea, INTERNAL_LABEL_SAFE_MARGIN_MM } from '@/lib/internal-label-print-area';
import { cn } from '@/lib/utils';
import { InternalLabelPreview, useInternalLabelPreview } from './internal-label-preview';

const fields = Object.entries(INTERNAL_LABEL_FIELDS) as [InternalLabelFieldKey, string][];
const labelNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const basics = [
  ['name', 2, 2, 66, 6, 8, true],
  ['sku', 2, 9, 30, 3, 6, false],
  ['serial', 33, 9, 35, 3, 6, false],
  ['lot', 2, 13, 66, 4, 6, false],
  ['warehouse', 2, 18, 66, 4, 6, false],
  ['barcode', 2, 23, 66, 10, 6, true],
] as const;

export function newInternalLabelTemplate(): InternalLabelTemplateInput {
  return {
    name: '', context: 'inventory', width: 70, height: 35,
    fields: basics.map(([key, x, y, width, height, fontSize, bold]) => ({
      id: crypto.randomUUID(), key, x, y, width, height, fontSize, bold,
    })),
  };
}

export function internalLabelSize(template: Pick<InternalLabelTemplateInput, 'width' | 'height'>) {
  return `${labelNumber.format(template.width)} × ${labelNumber.format(template.height)} mm`;
}

const samples = {
  local: {
    title: 'Estoque Local', data: {
      name: 'Suporte de esponja', sku: 'SUP-042-BR', serial: 'SN-DEMO-012358',
      ean: '0123456789012', lot: 'BS00000000000001', lotCreatedAt: '2026-11-15T15:00:00.000Z', warehouseName: 'Depósito Central',
      sourceLabel: 'Estoque Local', condition: 'Novo', quantityLabel: 'Qtd. 1',
      code: { kind: 'internal', value: 'BS00000000000001' },
    },
  },
  bling: {
    title: 'Estoque Bling', data: {
      name: 'Kit de reposição industrial com adaptadores, conectores reforçados e ferramentas para instalação',
      sku: 'KIT-789-A', lot: 'LOTE-2026-11-15-0001-ENTRADA-REPOSICAO', lotCreatedAt: '2026-11-15T15:00:00.000Z', warehouseName: 'Depósito Norte',
      sourceLabel: 'Bling · Conta de demonstração', condition: 'Novo', quantityLabel: 'Qtd. 12',
      ean: '7891234567895', code: { kind: 'sku', value: 'KIT-789-A' },
    },
  },
  minimal: {
    title: 'Sem campos opcionais', data: {
      name: 'Suporte de mesa para terminal', sku: 'SUP-012',
      sourceLabel: 'Identificação do produto', quantityLabel: 'Produto',
      code: { kind: 'sku', value: 'SUP-012' },
    },
  },
} satisfies Record<string, { title: string; data: InventoryLabelPrint }>;
type Sample = keyof typeof samples;
export function withInternalLabelSampleSku(data: InventoryLabelPrint, sku: string): InventoryLabelPrint {
  if (!sku) return data;
  return { ...data, sku, code: data.code.kind === 'sku' ? { ...data.code, value: sku } : data.code };
}
const barcode = (key: InternalLabelFieldKey) => key === 'barcode' || key === 'eanBarcode';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 100) / 100;
const numberId = (id: string, key: string) => `${id}-${key}`;
const selectClass = 'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50';

function fitPosition(field: InternalLabelField, width: number, height: number): InternalLabelField {
  return fitInternalLabelFieldToPrintArea(field, width, height);
}

function NumberSetting({ id, label, value, min, max, disabled, change }: {
  id: string; label: string; value: number; min: number; max: number; disabled: boolean; change: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <div className="min-w-0 space-y-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} className="min-w-0 tabular-nums" type="text" inputMode="decimal"
      value={draft ?? round(value).toString().replace('.', ',')} disabled={disabled}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== null && /^-?\d+(?:[.,]\d*)?$/.test(draft.trim())) change(clamp(round(Number(draft.replace(',', '.'))), min, max));
        setDraft(null);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === 'Escape') { event.preventDefault(); setDraft(null); }
      }}
    />
  </div>;
}

export function InternalLabelEditor({ initial, isNew, saving, error, stale, onBack, onReload, onSave, onDirty }: {
  initial: InternalLabelTemplateInput;
  isNew: boolean;
  saving: boolean;
  error: string;
  stale: boolean;
  onBack: () => void;
  onReload: () => void;
  onSave: (draft: InternalLabelTemplateInput) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const safeInitial = useMemo(() => fitInternalLabelTemplateToPrintArea(initial), [initial]);
  const [draft, setDraft] = useState(safeInitial);
  const [selectedId, setSelected] = useState<string | null>(initial.fields[0]?.id ?? null);
  const [sample, setSample] = useState<Sample>('local');
  const [sampleSku, setSampleSku] = useState('');
  const [fieldToAdd, setFieldToAdd] = useState<InternalLabelFieldKey>('ean');
  const [sampleError, setSampleError] = useState('');
  const [sampleLoading, setSampleLoading] = useState(false);
  const id = useId();
  const disabled = saving;
  const selected = draft.fields.find(field => field.id === selectedId);
  const projection = useMemo(() => ({ name: '', context: 'inventory' as const, width: draft.width, height: draft.height, fields: draft.fields }),
    [draft.width, draft.height, draft.fields]);
  const sampleData = useMemo(() => withInternalLabelSampleSku(samples[sample].data, sampleSku), [sample, sampleSku]);
  const preview = useInternalLabelPreview(projection, sampleData);
  const full = draft.fields.length >= limits.maxFields;
  const canSave = Boolean(draft.name.trim() && draft.fields.length && !saving && !stale
    && preview.current && !preview.loading && !preview.error && !preview.current.issues.length);
  const dirty = JSON.stringify(draft) !== JSON.stringify(safeInitial);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    if (!dirty) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);

  function resizeTemplate(dimension: 'width' | 'height', value: number) {
    setDraft(previous => {
      const next = { ...previous, [dimension]: value };
      return { ...next, fields: previous.fields.map(field => fitPosition(field, next.width, next.height)) };
    });
  }

  function updateField(fieldId: string, values: Partial<InternalLabelField>) {
    if (disabled) return;
    setDraft(previous => ({ ...previous, fields: previous.fields.map(field => field.id === fieldId
      ? fitPosition({ ...field, ...values }, previous.width, previous.height) : field) }));
  }

  function insertField(duplicate?: InternalLabelField, barcodeSource?: InternalLabelBarcodeSource) {
    if (full) return;
    const newId = crypto.randomUUID();
    const key = barcodeSource ? 'barcode' : duplicate?.key ?? fieldToAdd;
    const blockHeight = barcode(key) ? 9 : 4;
    const end = Math.max(0, ...draft.fields.map(field => field.y + field.height));
    const field = duplicate
      ? { ...duplicate, id: newId, x: duplicate.x + 1.5, y: duplicate.y + 1.5 }
      : { id: newId, key, x: 2, y: end + blockHeight + 2 <= draft.height ? end + 1 : 2,
        width: draft.width - 4, height: blockHeight, fontSize: 6, bold: false,
        ...(key === 'barcode' ? { barcodeSource: barcodeSource ?? 'code' } : {}) };
    setDraft(previous => ({ ...previous, fields: [...previous.fields, fitPosition(field, previous.width, previous.height)] }));
    setSelected(newId);
  }

  function removeField() {
    const index = draft.fields.findIndex(field => field.id === selectedId);
    const rest = draft.fields.filter(field => field.id !== selectedId);
    setSelected(rest[Math.max(0, index - 1)]?.id ?? null);
    setDraft(previous => ({ ...previous, fields: rest }));
  }

  async function downloadSample() {
    setSampleError('');
    setSampleLoading(true);
    try {
      const pdf = await createInternalLabelsPdf([sampleData], projection, 'thermal');
      pdf.save('amostra-etiqueta-estoque.pdf');
    } catch (failure) {
      setSampleError(failure instanceof Error ? failure.message : 'Não foi possível gerar o PDF de teste.');
    } finally {
      setSampleLoading(false);
    }
  }

  return <form className="ops-page" onSubmit={event => { event.preventDefault(); if (canSave) onSave(draft); }}>
    <header className="ops-header">
      <div>
        <Button type="button" size="sm" variant="ghost" className="-ml-2 mb-2" onClick={onBack} disabled={disabled}><ArrowLeft className="mr-2 h-4 w-4" /> Modelos de etiquetas</Button>
        <h1 className="ops-title">{isNew ? 'Novo modelo' : 'Editar modelo'}</h1>
        <p className="text-muted-foreground">Monte uma etiqueta para produtos, unidades e lotes do Estoque.</p>
      </div>
      <Button type="submit" disabled={!canSave}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {saving ? 'Salvando…' : 'Salvar modelo'}</Button>
    </header>

    <div className="grid grid-cols-2 gap-3 rounded-md border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(7rem,1fr)_minmax(7rem,1fr)]">
      <div className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
        <Label htmlFor={numberId(id, 'name')}>Nome do modelo</Label>
        <Input id={numberId(id, 'name')} value={draft.name} maxLength={120} placeholder="Ex.: Unidade 70 × 35" disabled={disabled}
          onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} />
      </div>
      <NumberSetting id={numberId(id, 'width')} label="Largura (mm)" value={draft.width} min={limits.minWidth} max={limits.maxWidth}
        disabled={disabled} change={value => resizeTemplate('width', value)} />
      <NumberSetting id={numberId(id, 'height')} label="Altura (mm)" value={draft.height} min={limits.minHeight} max={limits.maxHeight}
        disabled={disabled} change={value => resizeTemplate('height', value)} />
    </div>

    <div className="grid gap-4 lg:grid-cols-[minmax(10.5rem,0.75fr)_minmax(0,1.65fr)_minmax(12rem,0.85fr)]">
      <section aria-label="Campos da etiqueta" className="min-w-0 self-start rounded-md border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">Campos da etiqueta</h2>
        <div className="space-y-2 border-b p-3">
          <Label htmlFor={numberId(id, 'new-field')}>Adicionar campo</Label>
          <select id={numberId(id, 'new-field')} className={selectClass} value={fieldToAdd} disabled={disabled || full}
            onChange={event => setFieldToAdd(event.target.value as InternalLabelFieldKey)}>
            {fields.map(([key, name]) => <option value={key} key={key}>{name}</option>)}
          </select>
          <Button type="button" size="sm" variant="outline" className="w-full" disabled={disabled || full} onClick={() => insertField()}>
            <Plus className="mr-2 h-4 w-4" /> Adicionar
          </Button>
          {full && <p className="text-xs text-muted-foreground">Limite de {limits.maxFields} campos por modelo.</p>}
        </div>
        <ul className="max-h-[28rem] divide-y overflow-y-auto">
          {draft.fields.map((field, index) => {
            const Icon = barcode(field.key) ? Barcode : Type;
            return <li key={field.id}><button type="button" aria-pressed={selectedId === field.id}
              className={cn('flex min-h-10 w-full items-center gap-2 px-3 py-2 text-left text-sm outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                selectedId === field.id && 'bg-accent font-medium text-accent-foreground')} onClick={() => setSelected(field.id)}>
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 break-words">{internalLabelFieldLabel(field)}</span>
              <span className="text-xs tabular-nums text-muted-foreground" aria-hidden>{index + 1}</span>
            </button></li>;
          })}
        </ul>
        {!draft.fields.length && <p className="px-3 py-4 text-sm text-muted-foreground">Adicione um campo para montar a etiqueta.</p>}
      </section>

      <section className="min-w-0 space-y-3" aria-label="Prévia do modelo">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Prévia da etiqueta</h2>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">{internalLabelSize(draft)} · Margem segura de {INTERNAL_LABEL_SAFE_MARGIN_MM} mm</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor={numberId(id, 'sample')} className="text-xs">Amostra</Label>
            <select id={numberId(id, 'sample')} className={selectClass} value={sample} onChange={event => {
              setSample(event.target.value as Sample); setSampleError('');
            }}>
              {Object.entries(samples).map(([key, item]) => <option key={key} value={key}>{item.title}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={numberId(id, 'sample-sku')}>SKU para testar a prévia</Label>
          <Input id={numberId(id, 'sample-sku')} value={sampleSku} maxLength={200} placeholder={samples[sample].data.sku ?? ''} disabled={disabled}
            onChange={event => { setSampleSku(event.target.value); setSampleError(''); }} />
          <p className="text-xs text-muted-foreground">Use o SKU real para conferir o espaço das barras. Este campo altera apenas a amostra.</p>
        </div>
        <InternalLabelPreview template={projection} result={preview.current ?? preview.last} loading={preview.loading}
          editor={!disabled ? { selectedId, onSelect: setSelected,
            onMove: (fieldId, x, y) => updateField(fieldId, { x: round(x), y: round(y) }),
            onResize: (fieldId, field) => updateField(fieldId, field),
          } : undefined} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><GripVertical className="h-4 w-4 shrink-0" aria-hidden /> Arraste para mover. Use as alças nas bordas para redimensionar.</p>
          <Button type="button" variant="outline" size="sm" disabled={sampleLoading || preview.loading || !preview.current?.blocks.length || !!preview.current?.issues.length}
            onClick={() => void downloadSample()}>
            {sampleLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />} PDF de teste
          </Button>
        </div>
        {!!preview.current?.issues.length && <ul aria-live="polite" className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {preview.current.issues.map(({ fieldId, message }) => <li key={fieldId}>{message}</li>)}
        </ul>}
        {preview.current && !preview.current.blocks.length && !preview.current.issues.length && <p className="text-xs text-muted-foreground">A amostra não tem dados para os campos deste modelo.</p>}
        {(preview.error || sampleError) && <p role="alert" className="text-sm text-destructive">{preview.error || sampleError}</p>}
      </section>

      <section aria-label="Propriedades do campo" className="min-w-0 self-start rounded-md border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">Propriedades do campo</h2>
        {selected ? <div key={selected.id} className="space-y-4 p-3.5">
          <p className="break-words text-sm font-medium">{internalLabelFieldLabel(selected)}</p>
          {isInternalLabelBarcode(selected) ? <div className="space-y-1.5">
            <Label htmlFor={numberId(id, 'barcode-source')}>Variável do código de barras</Label>
            <select id={numberId(id, 'barcode-source')} className={selectClass} disabled={disabled}
              value={internalLabelBarcodeSource(selected)} onChange={event => updateField(selected.id, {
                key: 'barcode', barcodeSource: event.target.value as InternalLabelBarcodeSource,
              })}>
              {Object.entries(INTERNAL_LABEL_BARCODE_SOURCES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">As barras usam o valor completo da variável em cada etiqueta.</p>
          </div> : isInternalLabelBarcodeVariable(selected.key) ? <Button type="button" size="sm" variant="outline" className="w-full" disabled={disabled || full}
            onClick={() => insertField(undefined, selected.key as InternalLabelBarcodeSource)}>
            <Barcode className="mr-1.5 h-4 w-4" /> Gerar código de barras
          </Button> : null}
          <div className="grid grid-cols-2 gap-2.5">
            <NumberSetting id={numberId(id, 'x')} label="Esquerda (mm)" value={selected.x} min={INTERNAL_LABEL_SAFE_MARGIN_MM} max={draft.width - INTERNAL_LABEL_SAFE_MARGIN_MM - selected.width} disabled={disabled}
              change={x => updateField(selected.id, { x })} />
            <NumberSetting id={numberId(id, 'y')} label="Topo (mm)" value={selected.y} min={INTERNAL_LABEL_SAFE_MARGIN_MM} max={draft.height - INTERNAL_LABEL_SAFE_MARGIN_MM - selected.height} disabled={disabled}
              change={y => updateField(selected.id, { y })} />
            <NumberSetting id={numberId(id, 'field-width')} label="Largura (mm)" value={selected.width} min={0.01} max={draft.width - INTERNAL_LABEL_SAFE_MARGIN_MM - selected.x} disabled={disabled}
              change={width => updateField(selected.id, { width })} />
            <NumberSetting id={numberId(id, 'field-height')} label="Altura (mm)" value={selected.height} min={0.01} max={draft.height - INTERNAL_LABEL_SAFE_MARGIN_MM - selected.y} disabled={disabled}
              change={height => updateField(selected.id, { height })} />
          </div>
          <NumberSetting id={numberId(id, 'font')} label={barcode(selected.key) ? 'Fonte do número (pt)' : 'Fonte (pt)'} value={selected.fontSize}
            min={limits.minFontSize} max={limits.maxFontSize} disabled={disabled} change={fontSize => updateField(selected.id, { fontSize })} />
          <div className="flex items-center gap-2">
            <Checkbox id={numberId(id, 'bold')} checked={selected.bold} disabled={disabled}
              onCheckedChange={checked => updateField(selected.id, { bold: checked === true })} />
            <Label htmlFor={numberId(id, 'bold')}>Negrito</Label>
          </div>
          <div className="flex flex-wrap gap-1.5 border-t pt-3">
            <Button type="button" size="sm" variant="outline" onClick={() => insertField(selected)} disabled={disabled || full}><Copy className="mr-1.5 h-4 w-4" /> Duplicar</Button>
            <Button type="button" size="sm" variant="ghost" onClick={removeField} disabled={disabled}><Trash2 className="mr-1.5 h-4 w-4" /> Remover</Button>
          </div>
        </div> : <p className="p-4 text-sm text-muted-foreground">Selecione um campo para editar a posição e a fonte.</p>}
      </section>
    </div>
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <p>{error}</p>
      {stale && <Button type="button" variant="outline" size="sm" onClick={onReload} disabled={disabled}>Recarregar biblioteca</Button>}
    </div>}
  </form>;
}
