'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Printer } from 'lucide-react';
import { notifySupplyChange } from '@/app/insumos/mirror';
import { MaterialDialog } from '../ops/MaterialNeeds';
import { ArrowRight, ChevronDown, ChevronUp, Flame, IdCard, Loader2, Lock, LogOut, Pause, Play, Search, Square, Trash2 } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { subscribeOperation } from '@/lib/operation-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import * as svc from '@/services/production-kanban-service';
import { formatMinutes } from '@/lib/pcp/business-time';
import type { Board, BoardCard, BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';
import { finishToast, newerSnapshot } from './board-snapshot';
import { GROUP_LIMIT, groupActions, groupFinishToast, groupMoveToast, groupable, plural, selectAll } from './board-selection';

const STEP_STYLE: Record<string, string> = {
  executada: 'bg-green-100 text-green-800 border-green-200 dark:bg-green-950 dark:text-green-200',
  em_execucao: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-200',
  aberto: 'bg-muted text-muted-foreground border-transparent',
};
const STEP_LABEL: Record<string, string> = { executada: 'executada', em_execucao: 'em execução', aberto: 'aberta' };
/** Etiqueta da OS: a de espera em execução aparece como "aguardando" (chamado nº 10). */
const stepLabel = (s: { status: string; waiting: boolean }) => (s.waiting && s.status === 'em_execucao' ? 'aguardando' : STEP_LABEL[s.status]);
const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
/** Marca do iApp no lugar do nome: indica a OP ou a OS que veio de lá. */
const IappLogo = ({ className = '' }: { className?: string }) => (
  <Image src="/brand/iapp.png" alt="iApp" title="Veio do iApp" width={24} height={14} className={`inline-block h-3.5 w-auto align-[-2px] ${className}`} />
);
/** Número da OP: o do iApp, quando ela veio de lá, porque é o que a equipe conhece. */
const opLabel = (card: { number: number; iappNumber: string | null }) => card.iappNumber ?? String(card.number).padStart(7, '0');
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

function CardView({ card, board, busy, act, openFinish, openMove, openClose, selectable, selected, onToggle }: {
  card: BoardCard; board: Board; busy: string | null; act: (key: string, run: () => Promise<BoardSnapshot>, done: string) => void;
  openFinish: (card: BoardCard) => void; openMove: (card: BoardCard) => void; openClose: (card: BoardCard) => void;
  /** Parte de OP com ação de grupo: mostra a caixa de seleção (chamado nº 7). */
  selectable: boolean; selected: boolean; onToggle: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [worker, setWorker] = React.useState('');
  const columnName = (key: string) => board.columns.find(c => c.key === key)?.name ?? key;
  const asksBadge = (key: string) => Boolean(board.columns.find(c => c.key === key)?.asksBadge);
  const running = card.steps.find(s => s.status === 'em_execucao');
  const start = card.allowed.start;
  const lost = card.quantity - card.currentQuantity;
  return (
    <div className={`space-y-2 rounded-md border bg-card p-3 text-sm shadow-sm ${card.urgent ? 'border-l-4 border-l-destructive' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          {selectable && <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={`Selecionar a OP ${opLabel(card)}`} />}
          <span className="font-mono text-xs font-semibold">{opLabel(card)}{card.iappNumber && <IappLogo className="ml-1.5" />}</span>
        </span>
        <span className="flex items-center gap-1">
          {card.urgent && <Badge variant="destructive" className="text-[10px]">Urgente</Badge>}
          <Badge variant="outline" className="text-[10px]">{card.kind === 'corte' ? 'Corte' : 'Semanal'}</Badge>
        </span>
      </div>
      {(card.salesOrderNumber || card.parentNumber !== null) && (
        <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {card.salesOrderNumber && <span>Pedido {card.salesOrderNumber}</span>}
          {card.parentNumber !== null && <span>parte da OP {String(card.parentNumber).padStart(7, '0')}</span>}
        </div>
      )}
      {card.parts && <div className="text-xs text-muted-foreground">Partes: {card.parts.concluded} de {card.parts.total} concluídas</div>}
      <div className="font-medium leading-snug" title={card.description ?? card.sku}>{card.description ?? card.sku}</div>
      <div className="font-mono text-xs text-muted-foreground">{card.sku}</div>
      <div className="text-xs">
        Qtde <strong>{fmt(card.currentQuantity)}</strong>
        {lost > 0 && <span className="ml-2 text-destructive">· perda {fmt(lost)}</span>}
      </div>
      {running && <div className="text-xs text-amber-700 dark:text-amber-300">{running.imported
        ? <>{running.operationName}: em execução, iniciada no <IappLogo /></>
        : running.waiting
          ? <>{running.operationName}: aguardando desde {time(running.startedAt)} · {formatMinutes(running.waitMinutes)} úteis</>
          : <>{running.operationName}: {running.workerName} desde {time(running.startedAt)} · {formatMinutes(running.runMinutes)} úteis</>}</div>}
      {running?.pausedSince && <div className="rounded bg-muted px-2 py-1 text-xs font-medium">Pausada desde {time(running.pausedSince)}</div>}
      <div className="flex flex-wrap gap-1">
        {card.steps.map(s => <span key={s.id} title={`${s.operationName}: ${stepLabel(s)}`} className={`rounded border px-1.5 py-0.5 text-[10px] ${STEP_STYLE[s.status]}`}>{s.operationName}</span>)}
      </div>

      {card.receipts?.map(lot => (
        <div key={lot.code} className="space-y-1 rounded-md border bg-muted/40 p-2 text-xs">
          <Link prefetch={false} href={'/estoque/lotes/detalhes?lote=' + encodeURIComponent(lot.code)}
            className="font-medium text-primary hover:underline">Lote {lot.code}</Link>
          <p>{fmt(lot.quantity)} un. · {lot.pending ? 'Aguardando conferência no Bling' :
            lot.remaining ? fmt(lot.remaining) + ' em estoque' : 'Sem saldo'}</p>
          {lot.remaining > 0 && <Button asChild size="sm" variant="outline" className="h-8 w-full">
            <Link prefetch={false} href={'/etiquetas?' + new URLSearchParams({ lote: lot.code, sku: card.sku })}
              aria-label={'Imprimir etiquetas do lote ' + lot.code}>
              <Printer className="mr-1 h-4 w-4" />Imprimir etiquetas
            </Link>
          </Button>}
        </div>
      ))}
      {card.receipts && card.currentQuantity > card.receipts.reduce((n, lot) => n + lot.quantity, 0) &&
        <Link prefetch={false} href={'/estoque?area=Receber&sku=' + encodeURIComponent(card.sku)}
          className="block text-xs font-medium text-primary hover:underline">Conferir entrada pendente no estoque</Link>}
      {card.hasMaterials && <MaterialDialog title={'Insumos da OP ' + opLabel(card)} query={{ scope: 'order', id: card.id }} />}
      {start && (
        <div className="flex gap-1">
          <select className="h-8 min-w-0 flex-1 rounded border bg-transparent px-1 text-xs" aria-label={`Quem executa a OP ${card.number}`} value={worker} onChange={e => setWorker(e.target.value)}>
            <option value="">Quem executa...</option>
            {start.workers.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <Button size="sm" className="h-8" disabled={!worker || busy !== null}
            onClick={() => act(`start-${card.id}`, () => svc.startStep(card.id, start.stepId, worker), 'OS iniciada.')}>
            {busy === `start-${card.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}<span className="ml-1">Iniciar</span>
          </Button>
        </div>
      )}
      {card.allowed.finishStepId && (
        <div className="flex gap-1">
          {(card.allowed.pauseStepId || card.allowed.resumeStepId) && (() => {
            const pausing = Boolean(card.allowed.pauseStepId), stepId = (card.allowed.pauseStepId ?? card.allowed.resumeStepId)!;
            return (
              <Button size="sm" variant="outline" className="h-8 flex-1" disabled={busy !== null}
                onClick={() => act(`pause-${card.id}`, () => svc.pauseStep(card.id, stepId, pausing), pausing ? 'OS pausada.' : 'OS retomada.')}>
                {busy === `pause-${card.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : pausing ? <Pause className="mr-1 h-3 w-3" /> : <Play className="mr-1 h-3 w-3" />}
                {pausing ? 'Pausar' : 'Retomar'}
              </Button>
            );
          })()}
          <Button size="sm" variant="secondary" className="h-8 flex-1" disabled={busy !== null} onClick={() => openFinish(card)}
            title={`Finalizar ${running?.operationName ?? ''}`}>
            <Square className="mr-1 h-3 w-3" />Finalizar
          </Button>
        </div>
      )}
      {card.allowed.moveTo && (
        <Button size="sm" variant="outline" className="h-8 w-full" disabled={busy !== null}
          onClick={() => (asksBadge(card.allowed.moveTo!) ? openMove(card)
            : act(`move-${card.id}`, () => svc.moveCard(card.id, card.allowed.moveTo!), 'Card movido.'))}>
          {busy === `move-${card.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            : asksBadge(card.allowed.moveTo) ? <IdCard className="mr-1 h-3 w-3" /> : <ArrowRight className="mr-1 h-3 w-3" />}Passar para {columnName(card.allowed.moveTo)}
        </Button>
      )}
      {!card.allowed.moveTo && card.allowed.moveBlocked && (
        <p className="flex items-start gap-1 text-xs text-muted-foreground">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" />{card.allowed.moveBlocked}
        </p>
      )}
      {card.allowed.setUrgent && (
        <Button size="sm" variant="ghost" className="h-7 w-full text-xs" disabled={busy !== null}
          onClick={() => act(`urgent-${card.id}`, () => svc.setUrgent(card.id, !card.urgent), card.urgent ? 'Urgência retirada.' : 'OP marcada como urgente.')}>
          {busy === `urgent-${card.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Flame className="mr-1 h-3 w-3" />}{card.urgent ? 'Tirar urgência' : 'Marcar urgente'}
        </Button>
      )}
      {card.allowed.close && (
        <Button size="sm" variant="ghost" className="h-7 w-full text-xs text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => openClose(card)}>
          <Trash2 className="mr-1 h-3 w-3" />Encerrar OP
        </Button>
      )}

      <button type="button" className="flex w-full items-center justify-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}Detalhes
      </button>
      {open && (
        <div className="space-y-1 border-t pt-2 text-xs">
          {card.steps.map(s => (
            <div key={s.id}>
              <span className="font-medium">{s.position + 1}. {s.operationName}</span> · {stepLabel(s)}
              {s.workerName && <> · {s.workerName}</>}
              {s.imported && !s.workerName && <> · no <IappLogo /></>}
              {s.startedAt && <> · {time(s.startedAt)}{s.finishedAt && <> → {time(s.finishedAt)}</>}</>}
              {(s.waitMinutes !== null || s.runMinutes !== null) && (
                <div className="text-muted-foreground">
                  {s.waitMinutes !== null && <>espera {formatMinutes(s.waitMinutes)}</>}
                  {s.waitMinutes !== null && s.runMinutes !== null && ' · '}
                  {s.runMinutes !== null && <>execução {formatMinutes(s.runMinutes)}{s.status === 'em_execucao' && ' (em andamento)'}</>}
                  {s.pausedMinutes > 0 && <> · pausada {formatMinutes(s.pausedMinutes)}</>}
                </div>
              )}
              {s.notes && <div className="text-muted-foreground">“{s.notes}”</div>}
            </div>
          ))}
          {card.losses.map((l, i) => <div key={i} className="text-destructive">Perda de {fmt(l.quantity)}: {l.reason}{l.notes ? ` (${l.notes})` : ''}</div>)}
          <div className="border-t pt-1 font-medium">
            Balanço: previsto {fmt(card.quantity)} · atual {fmt(card.currentQuantity)} · perdas {fmt(card.quantity - card.currentQuantity)}
            <div className="font-normal text-muted-foreground">Tempo útil: execução {formatMinutes(card.totals.runMinutes)} · espera {formatMinutes(card.totals.waitMinutes)}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Terminal compartilhado da operação: sem ação neste tempo, a sessão do líder é encerrada. */
export const BOARD_IDLE_LOGOUT_MS = 30 * 60_000;

/**
 * No terminal da fábrica, vários líderes usam a mesma tela. Encerrar a sessão recarrega a página na aba Crachá,
 * para o próximo líder entrar com o próprio crachá e as ações saírem no nome certo.
 */
function useLeaderSession(enabled: boolean) {
  const { logout } = useAuth();
  const switchLeader = React.useCallback(async () => {
    await logout();
    window.location.assign('/login?modo=cracha');
  }, [logout]);
  React.useEffect(() => {
    if (!enabled) return;
    let timer = window.setTimeout(() => void switchLeader(), BOARD_IDLE_LOGOUT_MS);
    // A atualização automática do quadro não conta: só toque, clique ou tecla de quem está no terminal.
    const activity = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void switchLeader(), BOARD_IDLE_LOGOUT_MS); };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach(name => window.addEventListener(name, activity, { passive: true }));
    return () => { window.clearTimeout(timer); events.forEach(name => window.removeEventListener(name, activity)); };
  }, [enabled, switchLeader]);
  return switchLeader;
}

export default function BoardClient() {
  const { toast } = useToast();
  const { user } = useAuth();
  // Quem entra pelo crachá opera o terminal compartilhado: troca de líder e saída por inatividade.
  const leaderTerminal = Boolean(user?.badge);
  const switchLeader = useLeaderSession(leaderTerminal);
  const [snapshot, setSnapshot] = React.useState<BoardSnapshot | null>(null);
  const board = snapshot?.board ?? null;
  const apply = React.useCallback((next: BoardSnapshot) => setSnapshot(current => newerSnapshot(current, next)), []);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [finishing, setFinishing] = React.useState<BoardCard | null>(null);
  const [loss, setLoss] = React.useState({ quantity: 0, reasonId: '', notes: '' });
  const [moving, setMoving] = React.useState<BoardCard | null>(null);
  const [badge, setBadge] = React.useState('');
  const [closing, setClosing] = React.useState<BoardCard | null>(null);
  const [closeReason, setCloseReason] = React.useState('');
  /** Cards marcados para a ação em grupo, numa coluna por vez (chamado nº 7). */
  const [selection, setSelection] = React.useState<{ column: string; ids: string[] }>({ column: '', ids: [] });
  const [groupMoving, setGroupMoving] = React.useState<{ ids: string[]; target: string } | null>(null);
  const [groupFinishing, setGroupFinishing] = React.useState<{ orderId: string; stepId: string }[] | null>(null);
  const clearSelection = () => setSelection({ column: '', ids: [] });
  // Marcar um card de outra coluna começa uma seleção nova.
  const toggle = (card: BoardCard) => setSelection(s => (s.column !== card.column ? { column: card.column, ids: [card.id] }
    : { column: s.column, ids: s.ids.includes(card.id) ? s.ids.filter(id => id !== card.id) : [...s.ids, card.id] }));

  React.useEffect(() => subscribeOperation(svc.getBoard, s => { apply(s); setError(null); }, e => setError(e.message)), [apply]);

  const act = (key: string, run: () => Promise<BoardSnapshot>, done: string | ((next: BoardSnapshot) => string)) => {
    setBusy(key);
    run().then(next => {
      apply(next);
      const previous = new Set(board?.cards.flatMap(c => c.receipts?.map(l => l.code) ?? []));
      const entries = next.board.cards.flatMap(c => c.receipts?.filter(l => !previous.has(l.code)) ?? []);
      if (entries.length && typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('brsteel-pcp-acabados');
        channel.postMessage('refresh');
        channel.close();
      }
      const lot = entries[0];
      toast({ title: typeof done === 'string' ? done : done(next),
        description: entries.length > 1 ? entries.length + ' lotes criados no estoque.' :
          lot ? 'Lote ' + lot.code + ' · ' + fmt(lot.quantity) + (lot.pending ? ' un. aguardando conferência.' : ' un. em estoque.') : undefined });
    })
      .catch(e => toast({ variant: 'destructive', title: 'Não foi possível concluir', description: e instanceof Error ? e.message : undefined }))
      .finally(() => setBusy(null));
  };
  const openFinish = (card: BoardCard) => { setLoss({ quantity: 0, reasonId: '', notes: '' }); setFinishing(card); };
  const openMove = (card: BoardCard) => { setBadge(''); setMoving(card); };
  const confirmMove = () => {
    if (!moving?.allowed.moveTo || !badge.trim()) return;
    const card = moving, target = moving.allowed.moveTo;
    act(`move-${card.id}`, async () => { const next = await svc.moveCard(card.id, target, badge.trim()); setMoving(null); return next; }, 'Card movido e OS iniciada.');
  };
  const openGroupMove = (ids: string[], target: string) => { setBadge(''); setGroupMoving({ ids, target }); };
  const confirmGroupMove = () => {
    if (!groupMoving || !badge.trim()) return;
    const { ids, target } = groupMoving, name = board?.columns.find(c => c.key === target)?.name ?? target;
    // Deu certo ou não, a seleção é limpa: na recusa, a tela recarrega o quadro e o líder marca de novo.
    act('group-move', async () => {
      try { return await svc.moveCards(ids, target, badge.trim()); } finally { setGroupMoving(null); clearSelection(); }
    }, groupMoveToast(ids.length, name));
  };
  const confirmGroupFinish = () => {
    if (!groupFinishing) return;
    const items = groupFinishing;
    act('group-finish', async () => {
      try { return await svc.finishSteps(items); } finally { setGroupFinishing(null); clearSelection(); }
    }, next => groupFinishToast(next, items.map(i => i.orderId)));
  };
  const openClose = (card: BoardCard) => { setCloseReason(''); setClosing(card); };
  const confirmClose = () => {
    if (!closing || closeReason.trim().length < 3) return;
    const card = closing, reason = closeReason.trim();
    act(`close-${card.id}`, async () => { const next = await svc.closeOrder(card.id, reason); notifySupplyChange(); setClosing(null); return next; }, 'OP encerrada.');
  };
  const confirmFinish = () => {
    if (!finishing?.allowed.finishStepId) return;
    const card = finishing;
    act(`finish-${card.id}`, async () => {
      const next = await svc.finishStep(card.id, card.allowed.finishStepId!, { lossQuantity: Number(loss.quantity) || 0, lossReasonId: loss.reasonId || null, notes: loss.notes.trim() || null });
      setFinishing(null);
      return next;
    }, next => finishToast(next, card.id, card.column));
  };

  if (error && !board) return <DashboardLayout><div className="p-6 text-destructive">{error}</div></DashboardLayout>;
  if (!board) return <DashboardLayout><div className="flex items-center gap-2 p-6"><Loader2 className="h-4 w-4 animate-spin" />Carregando...</div></DashboardLayout>;

  const term = search.trim().toLowerCase();
  const cards = board.cards.filter(c => !term || [String(c.number), c.iappNumber ?? '', c.sku, c.description ?? '', c.salesOrderNumber ?? ''].some(v => v.toLowerCase().includes(term)));

  return (
    <DashboardLayout>
      <div className="space-y-3 p-4 md:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Kanban de OPs</h1>
            <p className="text-sm text-muted-foreground">
              {board.actorWorker && <>Você age como <strong>{board.actorWorker.name}</strong>.{' '}</>}
              O card só passa de fase quando a OS terminou, e quem passa é o líder da fase. Nas colunas de operação, o card entra com o crachá de quem executa. Ao finalizar a última OS, a OP vai sozinha para Concluído.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative w-64"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Buscar OP, SKU, produto ou pedido" value={search} onChange={e => setSearch(e.target.value)} /></div>
            {leaderTerminal && (
              <Button variant="outline" onClick={() => void switchLeader()} title="Encerra a sua sessão neste terminal. Sem uso por 30 minutos, ela também é encerrada.">
                <LogOut className="mr-1 h-4 w-4" />Trocar líder
              </Button>
            )}
          </div>
        </div>
        {!board.actorWorker && user?.role !== 'Administrador' && (
          // Chamados nº 3 e 4: sem vínculo, o quadro não mostra botões; o aviso diz por quê e onde resolver.
          <Alert>
            <AlertDescription>
              Seu usuário não está vinculado a um funcionário, por isso o quadro não mostra botões para você. O administrador faz o vínculo em Engenharia &gt; Funcionários.
            </AlertDescription>
          </Alert>
        )}
        <div className="flex gap-3 overflow-x-auto pb-3">
          {board.columns.map(column => {
            const inColumn = cards.filter(c => c.column === column.key);
            // A busca também vale para a seleção: "Selecionar todas" marca só os cards visíveis.
            const visible = { ...board, cards };
            const group = selection.column === column.key ? groupActions(visible, column.key, selection.ids) : null;
            return (
              <div key={column.key} className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-muted/40 p-2">
                <div className="flex items-center justify-between px-1 text-sm font-semibold"><span>{column.name}</span><Badge variant="secondary">{inColumn.length}</Badge></div>
                {group && group.selected.length > 0 && (
                  <div className="space-y-1 rounded-md border bg-card p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{plural(group.selected.length, 'selecionada', 'selecionadas')}</span>
                      <span className="flex gap-2">
                        <button type="button" className="underline" onClick={() => setSelection({ column: column.key, ids: selectAll(visible, column.key) })}>Selecionar todas</button>
                        <button type="button" className="underline" onClick={clearSelection}>Limpar</button>
                      </span>
                    </div>
                    {group.selected.length >= GROUP_LIMIT && (
                      <p className="text-amber-700 dark:text-amber-300">No máximo {GROUP_LIMIT} por vez{group.overLimit ? ': desmarque algumas.' : '.'}</p>
                    )}
                    {group.moveTo && (
                      <Button size="sm" className="h-8 w-full" disabled={busy !== null} onClick={() => openGroupMove(group.selected, group.moveTo!)}>
                        <IdCard className="mr-1 h-3 w-3" />Passar {group.selected.length} para {board.columns.find(c => c.key === group.moveTo)?.name}
                      </Button>
                    )}
                    {group.finish && (
                      <Button size="sm" variant="secondary" className="h-8 w-full" disabled={busy !== null}
                        onClick={() => setGroupFinishing(group.selected.map(id => ({ orderId: id, stepId: board.cards.find(c => c.id === id)!.allowed.finishStepId! })))}>
                        <Square className="mr-1 h-3 w-3" />Finalizar {group.selected.length}
                      </Button>
                    )}
                  </div>
                )}
                {inColumn.map(card => (
                  <CardView key={card.id} card={card} board={board} busy={busy} act={act} openFinish={openFinish} openMove={openMove} openClose={openClose}
                    selectable={groupable(board, card)} selected={selection.column === card.column && selection.ids.includes(card.id)} onToggle={() => toggle(card)} />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <Dialog open={finishing !== null} onOpenChange={o => !o && setFinishing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Finalizar OS da OP {finishing ? opLabel(finishing) : ''}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Quantidade atual: {finishing ? fmt(finishing.currentQuantity) : ''}. Lance a perda, se houve, e o motivo.</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label htmlFor="loss-qty">Perda (unidades)</Label>
                <Input id="loss-qty" type="number" min={0} value={loss.quantity} onChange={e => setLoss(l => ({ ...l, quantity: Number(e.target.value) }))} /></div>
              <div className="space-y-1"><Label htmlFor="loss-reason">Motivo</Label>
                <select id="loss-reason" className="flex h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm" disabled={!loss.quantity}
                  value={loss.reasonId} onChange={e => setLoss(l => ({ ...l, reasonId: e.target.value }))}>
                  <option value="">Selecione...</option>{board.lossReasons.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select></div>
            </div>
            <div className="space-y-1"><Label htmlFor="step-notes">Observações (seguem com a OP)</Label>
              <Textarea id="step-notes" rows={3} value={loss.notes} onChange={e => setLoss(l => ({ ...l, notes: e.target.value }))} /></div>
            {board.lossReasons.length === 0 && <p className="text-xs text-amber-600">Nenhum motivo de perda cadastrado: cadastre em Engenharia → Motivos de perda.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFinishing(null)}>Cancelar</Button>
            <Button onClick={confirmFinish} disabled={busy !== null || (loss.quantity > 0 && !loss.reasonId)}>{busy?.startsWith('finish') && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Finalizar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={moving !== null} onOpenChange={o => !o && setMoving(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Passar a OP {moving ? opLabel(moving) : ''} para {moving?.allowed.moveTo ? board.columns.find(c => c.key === moving.allowed.moveTo)?.name : ''}</DialogTitle></DialogHeader>
          <form className="space-y-2" onSubmit={e => { e.preventDefault(); confirmMove(); }}>
            <Label htmlFor="move-badge">Crachá de quem vai executar</Label>
            <Input id="move-badge" autoFocus autoComplete="off" placeholder="Bipe ou digite o crachá" value={badge} onChange={e => setBadge(e.target.value)} />
            <p className="text-xs text-muted-foreground">A OS começa no nome dessa pessoa assim que o card entrar na coluna.</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMoving(null)}>Cancelar</Button>
              <Button type="submit" disabled={busy !== null || !badge.trim()}>{busy?.startsWith('move') && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Passar e iniciar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={groupMoving !== null} onOpenChange={o => !o && setGroupMoving(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Passar {plural(groupMoving?.ids.length ?? 0, 'parte', 'partes')} para {groupMoving ? board.columns.find(c => c.key === groupMoving.target)?.name : ''}</DialogTitle></DialogHeader>
          <form className="space-y-2" onSubmit={e => { e.preventDefault(); confirmGroupMove(); }}>
            <Label htmlFor="group-move-badge">Crachá de quem vai executar</Label>
            <Input id="group-move-badge" autoFocus autoComplete="off" placeholder="Bipe ou digite o crachá" value={badge} onChange={e => setBadge(e.target.value)} />
            <p className="text-xs text-muted-foreground">A OS de cada parte começa no nome dessa pessoa. Se alguma parte for recusada, nenhuma passa.</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGroupMoving(null)}>Cancelar</Button>
              <Button type="submit" disabled={busy !== null || !badge.trim()}>{busy === 'group-move' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Passar e iniciar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={groupFinishing !== null} onOpenChange={o => !o && setGroupFinishing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Finalizar a OS de {plural(groupFinishing?.length ?? 0, 'parte', 'partes')}, sem perda?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">A parte que teve perda deve ser finalizada sozinha, com o motivo. Se alguma for recusada, nenhuma é finalizada.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupFinishing(null)}>Cancelar</Button>
            <Button onClick={confirmGroupFinish} disabled={busy !== null}>{busy === 'group-finish' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Finalizar {groupFinishing?.length ?? 0}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closing !== null} onOpenChange={o => !o && setClosing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Encerrar a OP {closing ? opLabel(closing) : ''}?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {closing?.description ?? closing?.sku} · {closing ? fmt(closing.quantity) : ''} un. A OP sai do quadro e não conta mais em nenhum relatório
            nem no &quot;Em OP&quot; do gerador. As partes ainda abertas saem junto; as já concluídas ficam como estão. Fica registrada como encerrada, com o motivo.
          </p>
          <div className="space-y-1"><Label htmlFor="close-reason">Motivo (obrigatório, mínimo de 3 caracteres)</Label>
            <Textarea id="close-reason" rows={2} maxLength={300} value={closeReason} onChange={e => setCloseReason(e.target.value)} /></div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(null)}>Cancelar</Button>
            <Button variant="destructive" onClick={confirmClose} disabled={busy !== null || closeReason.trim().length < 3}>{busy?.startsWith('close') && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Encerrar OP</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
