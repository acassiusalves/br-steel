'use client';

import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import { Loader2 } from 'lucide-react';

import { internalLabelFieldLabel, type InternalLabelField, type InternalLabelTemplateInput } from '@/lib/internal-label-templates';
import { resizeInternalLabelField, type InternalLabelResizeHandle } from '@/lib/internal-label-geometry';
import { resolveInternalLabelLayout, type InternalLabelLayoutResult, type InternalLabelPreviewData } from '@/lib/print/internal-label-layout';
import { cn } from '@/lib/utils';
import { fitInternalLabelTemplateToPrintArea } from '@/lib/internal-label-print-area';

export function useInternalLabelPreview(template: InternalLabelTemplateInput | null, data: InternalLabelPreviewData | null, fitBarcodes = false) {
  const [rendered, setRendered] = useState<{
    template: InternalLabelTemplateInput;
    data: InternalLabelPreviewData;
    fitBarcodes: boolean;
    result?: InternalLabelLayoutResult;
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (!template || !data) return;
    let ignore = false;
    void resolveInternalLabelLayout(template, data, { fitBarcodes }).then(
      result => { if (!ignore) setRendered({ template, data, fitBarcodes, result }); },
      () => { if (!ignore) setRendered({ template, data, fitBarcodes, error: 'Não foi possível preparar a prévia. Tente novamente.' }); },
    );
    return () => { ignore = true; };
  }, [data, template, fitBarcodes]);
  const current = rendered?.template === template && rendered?.data === data && rendered?.fitBarcodes === fitBarcodes ? rendered : null;
  return {
    current: current?.result,
    last: rendered?.data === data && rendered?.fitBarcodes === fitBarcodes ? rendered?.result : undefined,
    loading: Boolean(template && data && !current),
    error: current?.error,
  };
}

type Editor = {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onResize: (id: string, field: InternalLabelField) => void;
};

const resizeHandles: { key: InternalLabelResizeHandle; label: string; left: string; top: string; cursor: string }[] = [
  { key: 'nw', label: 'canto superior esquerdo', left: '0%', top: '0%', cursor: 'nwse-resize' },
  { key: 'n', label: 'borda superior', left: '50%', top: '0%', cursor: 'ns-resize' },
  { key: 'ne', label: 'canto superior direito', left: '100%', top: '0%', cursor: 'nesw-resize' },
  { key: 'e', label: 'borda direita', left: '100%', top: '50%', cursor: 'ew-resize' },
  { key: 'se', label: 'canto inferior direito', left: '100%', top: '100%', cursor: 'nwse-resize' },
  { key: 's', label: 'borda inferior', left: '50%', top: '100%', cursor: 'ns-resize' },
  { key: 'sw', label: 'canto inferior esquerdo', left: '0%', top: '100%', cursor: 'nesw-resize' },
  { key: 'w', label: 'borda esquerda', left: '0%', top: '50%', cursor: 'ew-resize' },
];

export function InternalLabelPreview({ template, result, editor, loading, compact }: {
  template: InternalLabelTemplateInput;
  result?: InternalLabelLayoutResult;
  editor?: Editor;
  loading?: boolean;
  compact?: boolean;
}) {
  const paper = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    field: InternalLabelField; handle?: InternalLabelResizeHandle;
    pointer: number; clientX: number; clientY: number; scale: number;
  }>();
  const loadingWithoutResult = loading && !result;
  const maxWidth = Math.min(compact ? 310 : 470, (compact ? 190 : 330) * template.width / template.height);
  const safeTemplate = fitInternalLabelTemplateToPrintArea(template);
  const byId = new Map(safeTemplate.fields.map(field => [field.id, field]));

  function start(event: PointerEvent<HTMLButtonElement>, field: InternalLabelField, handle?: InternalLabelResizeHandle) {
    if (!editor || !event.isPrimary || event.button !== 0 || !paper.current) return;
    const width = paper.current.getBoundingClientRect().width;
    if (!width) return;
    event.preventDefault();
    editor.onSelect(field.id);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      field, handle, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      scale: template.width / width,
    };
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const dx = (event.clientX - active.clientX) * active.scale;
    const dy = (event.clientY - active.clientY) * active.scale;
    if (active.handle) editor?.onResize(active.field.id, resizeInternalLabelField(active.field, active.handle, dx, dy, template));
    else editor?.onMove(active.field.id, active.field.x + dx, active.field.y + dy);
  }

  function stop(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = undefined;
  }

  function keyMove(event: KeyboardEvent<HTMLButtonElement>, field: InternalLabelField) {
    const delta = event.shiftKey ? 1 : 0.5;
    const horizontal = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0;
    const vertical = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0;
    if (!horizontal && !vertical) return;
    event.preventDefault();
    editor?.onSelect(field.id);
    editor?.onMove(field.id, field.x + horizontal, field.y + vertical);
  }

  function keyResize(event: KeyboardEvent<HTMLButtonElement>, field: InternalLabelField, handle: InternalLabelResizeHandle) {
    const delta = event.shiftKey ? 1 : 0.5;
    const dx = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0;
    const dy = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    editor?.onResize(field.id, resizeInternalLabelField(field, handle, dx, dy, template));
  }

  return (
    <div className={cn('flex min-w-0 items-center justify-center rounded-md border bg-muted/40 p-4 sm:p-6', compact ? 'min-h-28' : 'min-h-56 sm:min-h-72')}>
      <div ref={paper} className="relative select-none bg-white text-black shadow-sm ring-1 ring-black/15"
        style={{ width: '100%', maxWidth, aspectRatio: `${template.width} / ${template.height}` }}
        role={editor ? 'group' : undefined} aria-label={editor ? 'Prévia editável da etiqueta' : undefined}
        aria-busy={loadingWithoutResult || undefined}>
        <svg role={editor ? undefined : 'img'} aria-label={editor ? undefined : 'Prévia da etiqueta'}
          aria-hidden={editor ? true : undefined}
          className="absolute inset-0 h-full w-full overflow-hidden" viewBox={`0 0 ${template.width} ${template.height}`}>
          {result?.blocks.map(({ field, text, bars }) => {
            const live = byId.get(field.id);
            if (!live) return null;
            return <g key={field.id} transform={`translate(${live.x - field.x}, ${live.y - field.y})`} fill="#000">
              {bars.map((bar, index) => <rect key={index} {...bar} />)}
              {text.map((line, index) => <text key={index} x={line.x} y={line.baseline} fontSize={line.fontSizeMm}
                fontWeight={field.bold ? 700 : 400} fontFamily="Helvetica, Arial, sans-serif"
                textLength={line.width > 0 ? line.width : undefined} lengthAdjust="spacingAndGlyphs" xmlSpace="preserve">{line.value}</text>)}
            </g>;
          })}
        </svg>
        {loadingWithoutResult && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-label="Preparando prévia" />
        </div>}
        {editor && safeTemplate.fields.map(field => (
          <div key={field.id} className={cn('absolute', editor.selectedId === field.id && 'z-10')}
            style={{
              left: `${100 * field.x / template.width}%`, top: `${100 * field.y / template.height}%`,
              width: `${100 * field.width / template.width}%`, height: `${100 * field.height / template.height}%`,
            }}
          >
          <button type="button"
            aria-label={`Posicionar ${internalLabelFieldLabel(field)}`}
            aria-pressed={editor.selectedId === field.id}
            className={cn('absolute inset-0 h-full w-full touch-none cursor-grab border border-transparent outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing',
              editor.selectedId === field.id && 'border-dashed border-primary bg-primary/5')}
            onClick={() => editor.onSelect(field.id)}
            onKeyDown={event => keyMove(event, field)}
            onPointerDown={event => start(event, field)}
            onPointerMove={move}
            onPointerUp={stop}
            onPointerCancel={stop}
            onLostPointerCapture={stop}
          />
          {editor.selectedId === field.id && resizeHandles.map(handle => <button key={handle.key} type="button"
            aria-label={`Redimensionar ${internalLabelFieldLabel(field)}: ${handle.label}`}
            title="Arraste para redimensionar. Use as setas para ajustar."
            className="absolute z-20 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-sm outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
            style={{ left: handle.left, top: handle.top, cursor: handle.cursor }}
            onPointerDown={event => start(event, field, handle.key)} onPointerMove={move}
            onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
            onKeyDown={event => keyResize(event, field, handle.key)}>
            <span className="h-2 w-2 border border-primary bg-white" aria-hidden />
          </button>)}
          </div>
        ))}
      </div>
    </div>
  );
}
