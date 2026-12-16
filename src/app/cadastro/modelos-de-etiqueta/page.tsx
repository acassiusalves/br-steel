'use client';

import Link from 'next/link';
import { ArrowLeft, Archive, Copy, Loader2, MoreHorizontal, Pencil, Plus, Star } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';

import {
  InternalLabelEditor,
  internalLabelSize,
  newInternalLabelTemplate,
} from '@/components/internal-labels/internal-label-editor';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui-v2/alert-dialog';
import { Badge } from '@/components/ui-v2/badge';
import { Button } from '@/components/ui-v2/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui-v2/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui-v2/table';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import {
  INTERNAL_LABEL_TEMPLATE_MANAGER_ROLES,
  internalLabelTemplateInputSchema,
  type InternalLabelTemplate,
  type InternalLabelTemplateInput,
} from '@/lib/internal-label-templates';
import {
  changeInternalLabelTemplate,
  InternalLabelTemplateRequestError,
  loadInternalLabelTemplates,
  saveInternalLabelTemplate,
} from '@/services/internal-label-templates-client';
import DashboardLayout from '@/components/dashboard-layout';

type Editor = { original?: InternalLabelTemplate; draft: InternalLabelTemplateInput };
const canManage = (role?: string) => INTERNAL_LABEL_TEMPLATE_MANAGER_ROLES.some((allowed) => allowed === role);
function inputFrom({ name, context, width, height, fields }: InternalLabelTemplate): InternalLabelTemplateInput {
  return { name, context, width, height, fields };
}
const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

function TemplatesWorkspace() {
  const [items, setItems] = useState<InternalLabelTemplate[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorError, setEditorError] = useState('');
  const [stale, setStale] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [archive, setArchive] = useState<InternalLabelTemplate | null>(null);
  const [archiveError, setArchiveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const { toast } = useToast();

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError('');
    try {
      const loaded = await loadInternalLabelTemplates({ includeArchived: true, signal });
      if (!signal?.aborted) setItems(loaded);
    } catch (failure) {
      if (!signal?.aborted) setLoadError(errorMessage(failure, 'Não foi possível carregar os modelos.'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  function openEditor(value: Editor | null) {
    setEditorError('');
    setStale(false);
    setDirty(false);
    setEditor(value);
  }

  function leaveEditor() {
    if (dirty) setConfirmLeave(true);
    else openEditor(null);
  }

  function add() {
    openEditor({ draft: newInternalLabelTemplate() });
  }

  function duplicate(item: InternalLabelTemplate) {
    const suffix = ' (cópia)';
    const draft = inputFrom(item);
    openEditor({
      draft: {
        ...draft,
        name: draft.name.slice(0, 120 - suffix.length) + suffix,
        fields: draft.fields.map((field) => ({ ...field, id: crypto.randomUUID() })),
      },
    });
  }

  async function save(draft: InternalLabelTemplateInput) {
    if (savingRef.current || !editor) return;
    const input = internalLabelTemplateInputSchema.safeParse(draft);
    if (!input.success) {
      setEditorError(
        input.error.issues.find((issue) => issue.code === 'custom')?.message ??
          'Confira o nome, as dimensões e os campos do modelo.',
      );
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setEditorError('');
    try {
      const saved = await saveInternalLabelTemplate(input.data as InternalLabelTemplateInput, editor.original);
      setItems((previous) => [saved, ...(previous ?? []).filter((item) => item.id !== saved.id)]);
      setShowArchived(false);
      openEditor(null);
      toast({ title: 'Modelo salvo', description: 'O modelo já pode ser escolhido em Estoque → Etiquetas.' });
      await refresh();
    } catch (failure) {
      setEditorError(errorMessage(failure, 'Não foi possível salvar o modelo.'));
      setStale(failure instanceof InternalLabelTemplateRequestError && [404, 409].includes(failure.status));
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  async function change(target: InternalLabelTemplate, action: 'archive' | 'default') {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setArchiveError('');
    try {
      const item = await changeInternalLabelTemplate({ id: target.id, revision: target.revision, action });
      setItems((previous) =>
        (previous ?? []).map((previousItem) =>
          previousItem.id === item.id
            ? item
            : action === 'default'
              ? { ...previousItem, isDefault: false }
              : previousItem,
        ),
      );
      setArchive(null);
      toast({ title: action === 'archive' ? 'Modelo arquivado' : 'Modelo definido como padrão' });
      await refresh();
    } catch (failure) {
      const message = errorMessage(failure, 'Não foi possível alterar o modelo.');
      const changed = failure instanceof InternalLabelTemplateRequestError && [404, 409].includes(failure.status);
      if (action === 'archive' && !changed) setArchiveError(message);
      else {
        setArchive(null);
        toast({ title: 'Modelo não alterado', description: message, variant: 'destructive' });
      }
      if (changed) await refresh();
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  const visible = (items ?? []).filter((item) => Boolean(item.archivedAt) === showArchived);
  return (
    <div className="min-w-0">
      {editor ? (
        <InternalLabelEditor
          key={editor.original?.id ?? 'new'}
          initial={editor.draft}
          isNew={!editor.original}
          saving={saving}
          error={editorError}
          stale={stale}
          onBack={leaveEditor}
          onSave={(value) => void save(value)}
          onDirty={setDirty}
          onReload={() => setConfirmLeave(true)}
        />
      ) : (
        <div className="ops-page">
          <header className="ops-header">
            <div>
              <h1 className="ops-title">Modelos de etiquetas</h1>
              <p className="text-muted-foreground">
                Crie layouts para imprimir produtos, unidades e lotes no{' '}
                <Link href="/estoque" className="font-medium text-foreground underline underline-offset-4">
                  Estoque
                </Link>
                .
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href="/estoque?area=Imprimir">
                  <ArrowLeft />
                  Imprimir etiquetas
                </Link>
              </Button>
              <Button onClick={add} disabled={saving}>
                <Plus className="mr-2 h-4 w-4" /> Novo modelo
              </Button>
            </div>
          </header>

          <div className="flex items-center gap-1 border-b" aria-label="Filtrar modelos pelo estado">
            {[false, true].map((value) => (
              <Button
                key={String(value)}
                type="button"
                size="sm"
                variant={showArchived === value ? 'secondary' : 'ghost'}
                className="mb-2"
                aria-pressed={showArchived === value}
                onClick={() => setShowArchived(value)}
              >
                {value ? 'Arquivados' : 'Ativos'}
              </Button>
            ))}
          </div>
          {loadError && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 px-4 py-3 text-sm text-destructive"
            >
              <p>{loadError}</p>
              <Button variant="outline" size="sm" disabled={loading} onClick={() => void refresh()}>
                Tentar de novo
              </Button>
            </div>
          )}
          {loading && !items ? (
            <p role="status" className="flex items-center gap-2 px-1 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando modelos…
            </p>
          ) : !visible.length && !loadError ? (
            <div className="rounded-md border bg-card px-5 py-8">
              <h2 className="text-base font-semibold">
                {showArchived ? 'Nenhum modelo arquivado' : 'Nenhum modelo ativo'}
              </h2>
              {!showArchived && (
                <>
                  <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                    O Estoque usa o layout original até você escolher um modelo. Crie um para definir os campos e
                    as medidas.
                  </p>
                  <Button variant="outline" size="sm" className="mt-4" onClick={add} disabled={saving}>
                    Criar modelo
                  </Button>
                </>
              )}
            </div>
          ) : (
            visible.length > 0 && (
              <div className="rounded-md border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Modelo</TableHead>
                      <TableHead scope="col" className="whitespace-nowrap">
                        Medidas
                      </TableHead>
                      <TableHead scope="col" className="hidden sm:table-cell">
                        Campos
                      </TableHead>
                      <TableHead scope="col" className="w-14">
                        <span className="sr-only">Ações</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex min-w-[6.25rem] flex-wrap items-center gap-x-2 gap-y-1">
                            {item.archivedAt ? (
                              <span className="max-w-64 break-words font-medium">{item.name}</span>
                            ) : (
                              <button
                                type="button"
                                disabled={saving}
                                className="max-w-64 break-words text-left font-medium decoration-1 underline-offset-4 hover:underline focus-visible:underline"
                                onClick={() => openEditor({ original: item, draft: inputFrom(item) })}
                              >
                                {item.name}
                              </button>
                            )}
                            {item.isDefault && (
                              <Badge variant="secondary" className="whitespace-nowrap">
                                Padrão
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">{internalLabelSize(item)}</TableCell>
                        <TableCell className="hidden tabular-nums sm:table-cell">{item.fields.length}</TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={saving || loading}
                                aria-label={`Ações de ${item.name}`}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>Modelo</DropdownMenuLabel>
                              {!item.archivedAt && (
                                <DropdownMenuItem
                                  onSelect={() => openEditor({ original: item, draft: inputFrom(item) })}
                                >
                                  <Pencil className="mr-2 h-4 w-4" /> Editar
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onSelect={() => duplicate(item)}>
                                <Copy className="mr-2 h-4 w-4" /> Duplicar
                              </DropdownMenuItem>
                              {!item.archivedAt && (
                                <>
                                  {!item.isDefault && (
                                    <DropdownMenuItem onSelect={() => void change(item, 'default')}>
                                      <Star className="mr-2 h-4 w-4" /> Usar como padrão
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      setArchive(item);
                                      setArchiveError('');
                                    }}
                                  >
                                    <Archive className="mr-2 h-4 w-4" /> Arquivar
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}
        </div>
      )}

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{stale ? 'Recarregar a biblioteca?' : 'Sair sem salvar?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {stale
                ? 'A versão mais recente será carregada. As mudanças desta edição serão descartadas.'
                : 'As mudanças desta edição serão descartadas.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar editando</AlertDialogCancel>
            <Button
              onClick={() => {
                if (stale) void refresh();
                setConfirmLeave(false);
                openEditor(null);
              }}
            >
              {stale ? 'Recarregar' : 'Sair sem salvar'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!archive}
        onOpenChange={(open) => {
          if (!open && !saving) setArchive(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Arquivar modelo?</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              “{archive?.name}” deixará de aparecer na impressão do Estoque. Você poderá duplicar o modelo na lista
              de arquivados.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archiveError && (
            <p role="alert" className="text-sm text-destructive">
              {archiveError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancelar</AlertDialogCancel>
            <Button
              disabled={saving}
              onClick={() => {
                if (archive) void change(archive, 'archive');
              }}
            >
              {saving ? 'Arquivando…' : 'Arquivar modelo'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p>Carregando modelos…</p>}>
      <DashboardLayout contentClassName="ops-shell text-foreground">
        <InternalLabelTemplatesPage />
      </DashboardLayout>
    </Suspense>
  );
}
function InternalLabelTemplatesPage() {
  const { user, isLoading: loading } = useAuth();
  if (loading)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Carregando…
      </p>
    );
  if (!canManage(user?.role))
    return (
      <div>
        <h1 className="ops-title">Modelos de etiquetas</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Seu perfil não pode administrar os modelos. Os modelos ativos continuam na impressão do Estoque.
        </p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/estoque">Abrir Estoque</Link>
        </Button>
      </div>
    );
  return <TemplatesWorkspace />;
}
