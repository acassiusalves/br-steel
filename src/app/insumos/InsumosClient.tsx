'use client';

import * as React from 'react';
import { supplyTags, type SupplyTag } from '@/lib/finished/classification';
import { combineStock, useMirror, type StockRow } from './mirror';
import { IncludeSupply, SourceDialog, qty, selectStyle } from './MirrorControls';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { Suspense } from 'react';
import { PlusCircle, Loader2, MoreHorizontal, Pencil, Trash2, Search, Package, AlertTriangle, CheckCircle, BellRing, Boxes, RefreshCw, ArrowRightLeft, Calendar as CalendarIcon, ArrowUp, ArrowDown } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { useSearchParams } from 'next/navigation';
import { fetchAllOperationPages, subscribeOperation, notifyOperationsChanged } from '@/lib/operation-client';
import type { Supply as SupplyInput, SupplyRead as Supply } from '@/types/supply';
import type { InventoryItem } from '@/types/inventory';
import { addSupply, updateSupply, deleteSupply } from '@/services/supply-service';
import { addInventoryMovement, inventoryItem } from '@/services/inventory-service';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';


const CadastroInsumo = ({ supplies, isLoading, onAction }: { 
    supplies: Supply[], 
    isLoading: boolean, 
    onAction: () => void
}) => {
  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [editingSupply, setEditingSupply] = React.useState<Supply | null>(null);
  const [deletingSupply, setDeletingSupply] = React.useState<Supply | null>(null);
  
  const { toast } = useToast();

  const handleOpenForm = (supply: Supply | null = null) => {
    setEditingSupply(supply);
    setIsFormOpen(true);
  }

  const handleCloseForm = () => {
    setEditingSupply(null);
    setIsFormOpen(false);
  }

  const handleSaveSupply = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    
    const formData = new FormData(event.currentTarget);

    const supplyData: Omit<SupplyInput, 'id' | 'estoqueAtual'> = {
        nome: formData.get('nome') as string,
        codigo: formData.get('codigo') as string,
        gtin: formData.get('gtin') as string,
        unidade: formData.get('unidade') as string,
        precoCusto: Number(formData.get('precoCusto')),
        estoqueMinimo: Number(formData.get('min-stock')),
        estoqueMaximo: Number(formData.get('max-stock')),
        tempoEntrega: Number(formData.get('delivery-time')),
    };
    
    try {
        if (editingSupply) {
            await updateSupply(editingSupply.id, supplyData);
            toast({
                title: "Sucesso!",
                description: "O insumo foi atualizado com sucesso."
            });
        } else {
            await addSupply(supplyData);
            toast({
                title: "Sucesso!",
                description: "O insumo foi cadastrado com sucesso."
            });
        }
        handleCloseForm();
        onAction(); // Trigger parent data refresh
    } catch (error: any) {
         toast({
            variant: 'destructive',
            title: 'Erro ao Salvar',
            description: error.message
        });
    } finally {
        setIsSaving(false);
    }
  }

  const handleDeleteSupply = async () => {
    if (!deletingSupply) return;
    try {
        await deleteSupply(deletingSupply.id);
        toast({
            title: 'Insumo Apagado',
            description: `O insumo "${deletingSupply.nome}" foi removido.`
        });
        setDeletingSupply(null); // Fecha o AlertDialog
        onAction(); // Trigger parent data refresh
    } catch(error: any) {
         toast({
            variant: 'destructive',
            title: 'Erro ao Apagar',
            description: error.message
        });
    }
  }
  
  return (
      <div className="space-y-8">
        <div className="flex flex-wrap gap-4 items-center justify-between">
            <div>
                <h2 className="text-3xl font-bold tracking-tight">Cadastro de Insumos</h2>
                <p className="text-muted-foreground">
                    Cadastre e gerencie os insumos utilizados na sua produção.
                </p>
            </div>
            <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link href="/insumos?tab=estoque">Ver estoque</Link></Button>
            <Button onClick={() => handleOpenForm()}>
                <PlusCircle className="mr-2 h-4 w-4" />
                Cadastrar Novo Insumo
            </Button></div>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Insumos Cadastrados</CardTitle>
            <CardDescription>
              Fichas locais. Veja os insumos espelhados do Bling em Estoque de Insumo.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome do Insumo</TableHead>
                  <TableHead>Código (SKU)</TableHead>
                  <TableHead>GTIN/EAN</TableHead>
                  <TableHead>Unidade</TableHead>
                  <TableHead className="text-right">Custo Unitário</TableHead>
                  <TableHead className="text-right">Estoque Mínimo</TableHead>
                  <TableHead className="text-right">Estoque Máximo</TableHead>
                  <TableHead className="text-right">Prazo (dias)</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                    <TableRow>
                        <TableCell colSpan={9} className="h-24 text-center">
                            <Loader2 className="mx-auto h-6 w-6 animate-spin" />
                        </TableCell>
                    </TableRow>
                ) : supplies.length > 0 ? (
                    supplies.map(supply => (
                        <TableRow key={supply.id}>
                            <TableCell className="font-medium">{supply.nome} {supply.stockControl?.source === "bling" && <Badge variant="outline">Bling</Badge>}</TableCell>
                            <TableCell>{supply.codigo}</TableCell>
                            <TableCell>{supply.gtin}</TableCell>
                            <TableCell>{supply.unidade || 'Não informado'}</TableCell>
                            <TableCell className="text-right">{formatCurrency(supply.precoCusto)}</TableCell>
                            <TableCell className="text-right">{supply.estoqueMinimo ?? 'Não informado'}</TableCell>
                            <TableCell className="text-right">{supply.estoqueMaximo ?? 'Não informado'}</TableCell>
                            <TableCell className="text-right">{supply.tempoEntrega ?? 'Não informado'}</TableCell>
                            <TableCell className="text-right">
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" className="h-8 w-8 p-0">
                                            <span className="sr-only">Abrir menu</span>
                                            <MoreHorizontal className="h-4 w-4" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuItem onClick={() => handleOpenForm(supply)}>
                                            <Pencil className="mr-2 h-4 w-4" />
                                            Editar
                                        </DropdownMenuItem>
                                        <DropdownMenuItem disabled={supply.stockControl?.source === 'bling'} onClick={() => setDeletingSupply(supply)} className="text-red-600 focus:text-red-600">
                                            <Trash2 className="mr-2 h-4 w-4" />
                                            Apagar
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </TableCell>
                        </TableRow>
                    ))
                ) : (
                    <TableRow>
                        <TableCell colSpan={9} className="h-24 text-center">
                        Nenhum insumo cadastrado. Comece clicando em "Cadastrar Novo Insumo".
                        </TableCell>
                    </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Dialog para Criar/Editar */}
        <Dialog open={isFormOpen} onOpenChange={(open) => { if(!open) handleCloseForm()}}>
            <DialogContent className="sm:max-w-[480px]" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={() => handleCloseForm()}>
                <form onSubmit={handleSaveSupply}>
                    <DialogHeader>
                        <DialogTitle>{editingSupply ? 'Editar Insumo' : 'Cadastrar Novo Insumo'}</DialogTitle>
                        <DialogDescription>
                            {editingSupply ? 'Altere os detalhes do insumo abaixo.' : 'Preencha os detalhes do insumo para adicioná-lo ao sistema.'}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid grid-cols-4 items-center gap-4">
                            <Label htmlFor="nome" className="text-right">Nome</Label>
                            <Input id="nome" name="nome" required defaultValue={editingSupply?.nome} className="col-span-3" />
                        </div>
                        <div className="grid grid-cols-4 items-center gap-4">
                            <Label htmlFor="codigo" className="text-right">Código (SKU)</Label>
                            <Input id="codigo" name="codigo" readOnly={!!editingSupply?.stockControl} required defaultValue={editingSupply?.codigo} className="col-span-3" />
                        </div>
                         <div className="grid grid-cols-4 items-center gap-4">
                            <Label htmlFor="gtin" className="text-right">GTIN/EAN</Label>
                            <Input id="gtin" name="gtin" defaultValue={editingSupply?.gtin} className="col-span-3" />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="unidade">Unidade</Label>
                                <Input id="unidade" name="unidade" required defaultValue={editingSupply?.unidade} placeholder="Ex: KG, UN, LT" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="precoCusto">Preço de Custo</Label>
                                <Input id="precoCusto" name="precoCusto" type="number" step="0.01" required defaultValue={editingSupply?.precoCusto} placeholder="R$ 0,00" />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                           <div className="space-y-2">
                                <Label htmlFor="min-stock">Estoque Mínimo</Label>
                                <Input id="min-stock" name="min-stock" type="number" required defaultValue={editingSupply?.estoqueMinimo} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="max-stock">Estoque Máximo</Label>
                                <Input id="max-stock" name="max-stock" type="number" required defaultValue={editingSupply?.estoqueMaximo} />
                            </div>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="delivery-time">Tempo de Entrega (dias)</Label>
                            <Input id="delivery-time" name="delivery-time" type="number" required defaultValue={editingSupply?.tempoEntrega} placeholder="Tempo médio para o fornecedor entregar"/>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={handleCloseForm}>Cancelar</Button>
                        <Button type="submit" disabled={isSaving}>
                            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {editingSupply ? 'Salvar Alterações' : 'Salvar Insumo'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>

        {/* AlertDialog para Apagar */}
         <AlertDialog open={!!deletingSupply} onOpenChange={(open) => !open && setDeletingSupply(null)}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
                    <AlertDialogDescription>
                        Esta ação não pode ser desfeita. Isso irá apagar permanentemente o insumo
                        <span className="font-bold"> "{deletingSupply?.nome}"</span> do banco de dados.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction onClick={handleDeleteSupply} className="bg-destructive hover:bg-destructive/90">
                        Apagar
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>

      </div>
  )
}

const formatCurrency = (value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value)) return 'Não informado';
    return new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
    }).format(value);
}

const StockStatusBadge = ({ item }: { item: InventoryItem }) => {
    if (item.status === 'desconhecido') return <Badge variant="outline">{item.estoqueAtual == null ? 'Sem leitura' : 'Sem mínimo'}</Badge>;
    if (item.status === 'esgotado') {
      return (
        <Badge variant="destructive" className="flex items-center gap-1 whitespace-nowrap">
          <AlertTriangle className="w-3 h-3" /> Esgotado
        </Badge>
      );
    }
    if (item.status === 'baixo') {
      return (
        <Badge variant="secondary" className="bg-yellow-400 text-yellow-900 flex items-center gap-1 whitespace-nowrap hover:bg-yellow-400/80">
          <AlertTriangle className="w-3 h-3" /> Estoque Baixo
        </Badge>
      );
    }
    return (
      <Badge variant="default" className="bg-green-600 flex items-center gap-1 whitespace-nowrap hover:bg-green-700">
        <CheckCircle className="w-3 h-3" /> Em Estoque
      </Badge>
    );
};

const EstoqueInsumo = ({ inventory, isLoading, onAction }: { 
    inventory: InventoryItem[], 
    isLoading: boolean,
    onAction: () => void
}) => {
    const { user, inactivePages } = useAuth();
    const admin = user?.role === 'Administrador';
    const canInclude = admin && !inactivePages.includes('/produtos') && !inactivePages.includes('/estoque');
    const mirror = useMirror();
    const [editing, edit] = React.useState<StockRow>();
    const [source, choose] = React.useState('all');
    const [tag, setTag] = React.useState('');
    const matchesTag = (tags: SupplyTag[] = []) =>
        !tag || (tag === 'none' ? !tags.length : tags.some(value => value === tag));
    const [deposit, change] = React.useState('');
    const [status, setStatus] = React.useState('');
    const reload = () => { onAction(); mirror.refresh(); };
    const reset = () => { choose('all'); change(''); setTag(''); setStatus(''); setSearchTerm(''); reload(); };
    const localRows = inventory.filter(i => i.supply.stockControl?.source !== 'bling');
    const codes = new Set(inventory.map(i => i.supply.codigo ?? ''));
    const parents = mirror.items.filter(r => r.parent && matchesTag(r.tags));
    const locations = new Map(mirror.items.filter(r => !r.parent).flatMap(r => r.locations.map(d => [d.id, d.name] as const)));
    const [isSaving, setIsSaving] = React.useState(false);
    const [searchTerm, setSearchTerm] = React.useState('');
    const [isMovementDialogOpen, setIsMovementDialogOpen] = React.useState(false);
    const [movementType, setMovementType] = React.useState<'entrada' | 'saida'>('entrada');
    const { toast } = useToast();
    
    const allRows = React.useMemo(() => combineStock(inventory, mirror.items, null), [inventory, mirror.items]);
    const rows = React.useMemo(() => deposit ? combineStock(inventory, mirror.items, Number(deposit)) : allRows,
      [allRows, inventory, mirror.items, deposit]);
    const term = searchTerm.trim().toLowerCase();
    const matchesFilters = (item: StockRow) => matchesTag(item.remote?.tags) && (!status || status === item.status) &&
      (!term || [item.supply.nome, item.supply.codigo, item.remote?.id].some(v => String(v ?? '').toLowerCase().includes(term)));
    const matched = rows.filter(matchesFilters);
    const localCount = allRows.filter(item => item.source === 'local' && matchesFilters(item)).length;
    const filteredInventory = matched.filter(i => source === 'all' || source === i.source);
    const stats = {
        totalValue: filteredInventory.some(item => item.valorEmEstoque === null) ? null : filteredInventory.reduce((acc, item) => acc + (item.valorEmEstoque ?? 0), 0),
        lowStockCount: filteredInventory.filter(item => item.status === 'baixo').length,
        outOfStockCount: filteredInventory.filter(item => item.status === 'esgotado').length,
    };
    const pending = isLoading || (mirror.loading && !mirror.items.length);
    const handleSaveMovement = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setIsSaving(true);
        const formData = new FormData(event.currentTarget);
        
        const supplyId = formData.get('insumo') as string;
        const quantity = Number(formData.get('quantidade'));
        const unitCost = formData.get('custoUnitario') ? Number(formData.get('custoUnitario')) : undefined;
        const notes = formData.get('observacao') as string;

        if (!supplyId || !quantity) {
            toast({ variant: 'destructive', title: "Dados incompletos", description: "Selecione o insumo e a quantidade." });
            setIsSaving(false);
            return;
        }

        try {
            await addInventoryMovement({
                supplyId,
                type: movementType,
                quantity,
                unitCost,
                notes,
            });

            toast({ title: "Sucesso!", description: `Movimentação de ${movementType} registrada.` });
            setIsMovementDialogOpen(false);
            onAction(); // Re-fetch data after successful movement

        } catch (error: any) {
             toast({
                variant: 'destructive',
                title: 'Erro ao Salvar Movimentação',
                description: error.message
            });
        } finally {
            setIsSaving(false);
        }
    }

    return (
        <div className="space-y-8">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <h2 className="text-3xl font-bold tracking-tight">Estoque de Insumos</h2>
                    <p className="text-muted-foreground">
                        Consulte os saldos do Bling e registre entradas e saídas dos insumos locais.
                    </p>
                </div>
                 <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" disabled={mirror.loading} onClick={reload}><RefreshCw className={mirror.loading ? 'animate-spin' : ''} />Atualizar</Button>
                    {canInclude && <IncludeSupply codes={codes} mirrors={mirror.items} done={reset} />}
                    <Dialog open={isMovementDialogOpen} onOpenChange={setIsMovementDialogOpen}>
                        <DialogTrigger asChild>
                            <Button disabled={!localRows.length || !(admin || user?.role === 'Operador')}><ArrowRightLeft className="mr-2" /> Nova Entrada/Saída</Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-md">
                           <form onSubmit={handleSaveMovement}>
                                <DialogHeader>
                                    <DialogTitle>Registrar Movimentação de Insumo</DialogTitle>
                                    <DialogDescription>
                                        Somente os insumos com controle local podem ser movimentados.
                                    </DialogDescription>
                                </DialogHeader>
                                <div className="space-y-4 py-4">
                                    <div className="space-y-2">
                                        <Label>Tipo de Movimentação</Label>
                                        <RadioGroup 
                                            value={movementType} 
                                            onValueChange={(value: 'entrada' | 'saida') => setMovementType(value)}
                                            className="grid grid-cols-2 gap-4"
                                        >
                                            <div>
                                                <RadioGroupItem value="entrada" id="entrada" className="peer sr-only" />
                                                <Label htmlFor="entrada" className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary">
                                                    <ArrowDown className="mb-3 h-6 w-6 text-green-500"/>
                                                    Entrada
                                                </Label>
                                            </div>
                                            <div>
                                                <RadioGroupItem value="saida" id="saida" className="peer sr-only" />
                                                <Label htmlFor="saida" className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary">
                                                    <ArrowUp className="mb-3 h-6 w-6 text-red-500"/>
                                                    Saída
                                                </Label>
                                            </div>
                                        </RadioGroup>
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="insumo">Insumo</Label>
                                        <Select name="insumo" required>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Selecione um insumo" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {localRows.map(item => (
                                                    <SelectItem key={item.supply.id} value={item.supply.id}>
                                                        {item.supply.nome} ({item.supply.codigo})
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                     <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label htmlFor="quantidade">Quantidade</Label>
                                            <Input id="quantidade" name="quantidade" type="number" step="any" min="0.000001" required placeholder="0"/>
                                        </div>
                                        {movementType === 'entrada' && (
                                            <div className="space-y-2">
                                                <Label htmlFor="custoUnitario">Custo Unitário</Label>
                                                <Input id="custoUnitario" name="custoUnitario" type="number" step="0.01" placeholder="R$ 0,00" />
                                            </div>
                                        )}
                                    </div>
                                     <div className="space-y-2">
                                        <Label htmlFor="observacao">Observação</Label>
                                        <Textarea id="observacao" name="observacao" placeholder="Ex: Compra do fornecedor X, NF 123..."/>
                                    </div>
                                </div>
                                <DialogFooter>
                                    <Button type="button" variant="ghost" onClick={() => setIsMovementDialogOpen(false)}>Cancelar</Button>
                                    <Button type="submit" disabled={isSaving}>
                                      {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                      Salvar Movimentação
                                    </Button>
                                </DialogFooter>
                            </form>
                        </DialogContent>
                    </Dialog>
                </div>
            </div>

            {editing && <SourceDialog row={editing} close={() => edit(undefined)} done={reset} />}
            {mirror.warnings.length > 0 && <div role="status" className="text-sm text-muted-foreground">{mirror.warnings.join(' ')}</div>}
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">Valor Total em Estoque</CardTitle>
                    <Package className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent>
                    {pending ? <Skeleton className="h-8 w-3/4" /> : <div className="text-2xl font-bold">{formatCurrency(stats.totalValue)}</div>}
                    <p className="text-xs text-muted-foreground">{stats.totalValue == null ? 'Há itens sem saldo ou custo informado' : 'Custo dos insumos filtrados'}</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">Itens com Estoque Baixo</CardTitle>
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                    </CardHeader>
                    <CardContent>
                    {pending ? <Skeleton className="h-8 w-1/2" /> : <div className="text-2xl font-bold">{stats.lowStockCount}</div>}
                    <p className="text-xs text-muted-foreground">Insumos abaixo do estoque mínimo</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium">Itens Esgotados</CardTitle>
                    <AlertTriangle className="h-4 w-4 text-red-500" />
                    </CardHeader>
                    <CardContent>
                    {pending ? <Skeleton className="h-8 w-1/2" /> : <div className="text-2xl font-bold">{stats.outOfStockCount}</div>}
                    <p className="text-xs text-muted-foreground">Insumos com estoque zerado ou negativo</p>
                    </CardContent>
                </Card>
            </div>
            
            <Card>
                <CardHeader>
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                            <CardTitle>Visão Geral do Estoque de Insumos</CardTitle>
                            <CardDescription>{filteredInventory.length} {filteredInventory.length === 1 ? 'insumo' : 'insumos'} · Os indicadores usam o saldo físico ou local.</CardDescription>
                        </div>
                        <div className="relative">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <Input 
                                placeholder="Buscar por nome, SKU ou ID..."
                                className="pl-8 w-full md:w-64"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>
                    {!!parents.length && <details className="text-sm text-muted-foreground">
                      <summary className="cursor-pointer">{parents.length} {parents.length === 1 ? 'cadastro pai' : 'cadastros pai'} fora dos totais</summary>
                      <p className="py-1">O estoque é contado nas variações classificadas individualmente.</p>
                      {parents.map(p => <div key={p.id}>{p.sku} · {p.name} · {p.tags?.join(' + ') || 'Sem tag'}</div>)}
                    </details>}
                    <div className="flex flex-wrap items-center gap-2 pt-3">
                      {Object.entries({ all: 'Todos', bling: 'Bling', local: 'Local' }).map(([key, label]) =>
                        <Button key={key} size="sm" variant={source === key ? 'default' : 'outline'} aria-pressed={source === key}
                          onClick={() => { choose(key); if (key === 'local') change(''); }}>
                          {label} ({key === 'all' ? matched.length : key === 'local' ? localCount : matched.filter(i => i.source === key).length})
                        </Button>)}
                      <select aria-label="Tag do insumo" className={selectStyle} value={tag} onChange={e => setTag(e.target.value)}>
                        <option value="">Todas as tags</option>
                        {supplyTags.map(value => <option key={value} value={value}>{value}</option>)}
                        <option value="none">Sem tag</option>
                      </select>
                      <select aria-label="Depósito" className={selectStyle} value={deposit} onChange={e => { change(e.target.value); if (e.target.value) choose('bling'); }}>
                        <option value="">Todos os depósitos</option>
                        {[...locations].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                        {deposit && !locations.has(Number(deposit)) && <option value={deposit}>Depósito indisponível</option>}
                      </select>
                      <select aria-label="Situação do estoque" className={selectStyle} value={status} onChange={e => setStatus(e.target.value)}>
                        <option value="">Todas as situações</option>
                        <option value="em_estoque">Em estoque</option>
                        <option value="baixo">Estoque baixo</option>
                        <option value="esgotado">Esgotado</option>
                        <option value="desconhecido">Sem leitura ou mínimo</option>
                      </select>
                    </div>
                </CardHeader>
                <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Insumo / SKU</TableHead>
                          <TableHead>Origem</TableHead>
                          <TableHead className="text-right">Físico / Local</TableHead>
                          <TableHead className="text-right">Reserva / Livre</TableHead>
                          <TableHead className="text-right">Virtual</TableHead>
                          <TableHead className="text-right">Mínimo</TableHead>
                          <TableHead className="text-right">Valor em estoque</TableHead>
                          <TableHead>Situação</TableHead>
                          {admin && <TableHead className="text-right">Ações</TableHead>}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pending ? <TableRow><TableCell colSpan={admin ? 9 : 8}><Skeleton className="h-10 w-full" /></TableCell></TableRow> :
                         !filteredInventory.length ? <TableRow><TableCell colSpan={admin ? 9 : 8} className="h-24 text-center">Nenhum insumo encontrado.</TableCell></TableRow> :
                         filteredInventory.map(item => {
                          const hold = mirror.holds?.get(item.supply.codigo ?? '');
                          const reserved = hold?.reserved ?? 0, pendingMirror = hold?.pendingMirror ?? 0;
                          const free = !mirror.holds || item.estoqueAtual == null || item.issue ||
                            (deposit && Number(deposit) !== item.local?.stockControl?.deposit)
                            ? null : item.estoqueAtual - reserved - pendingMirror;
                          const date = item.remote?.physicalAsOf ?? item.remote?.asOf;
                          return <TableRow key={(item.local ? 'local-' : '') + item.supply.id}>
                            <TableCell className="font-medium">{item.supply.nome}
                              <div className="text-xs text-muted-foreground">{item.supply.codigo}</div>
                              {!!item.remote?.tags?.length && <div className="mt-1 flex flex-wrap gap-1">
                                {item.remote.tags.map(value => <Badge variant="secondary" key={value}>{value}</Badge>)}
                              </div>}
                              {item.issue && <div className="text-xs text-destructive">{item.issue}</div>}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{item.source === 'bling' ? 'Bling' : 'Local'}</Badge>
                              {item.source === 'bling' && <div className="text-xs text-muted-foreground">{item.location}
                                {date && <div>{new Date(date).toLocaleString('pt-BR')}</div>}</div>}
                            </TableCell>
                            <TableCell className="text-right font-bold">{qty(item.estoqueAtual)} {item.supply.unidade}</TableCell>
                            <TableCell className="text-right">
                              {free == null ? '—' : <>{qty(reserved)} / <strong>{qty(free)}</strong></>}
                              {!!pendingMirror && <div className="text-xs text-amber-700">{qty(pendingMirror)} a conferir</div>}
                            </TableCell>
                            <TableCell className="text-right">{qty(item.virtual)}</TableCell>
                            <TableCell className="text-right">{qty(item.estoqueMinimo)}</TableCell>
                            <TableCell className="text-right">{formatCurrency(item.valorEmEstoque)}</TableCell>
                            <TableCell><StockStatusBadge item={item} /></TableCell>
                            {admin && <TableCell className="text-right">
                              {item.remote || item.local?.stockControl ?
                                <Button variant="outline" size="sm" onClick={() => edit(item)}>Controle</Button>
                                : <span className="text-xs text-muted-foreground">Sem vínculo</span>}
                            </TableCell>}
                          </TableRow>;
                        })}
                      </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    )
}

function InsumosTabView({
  supplies,
  inventory,
  isLoading,
  fetchSupplies,
}: {
  supplies: Supply[];
  inventory: InventoryItem[];
  isLoading: boolean;
  fetchSupplies: () => void;
}) {
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab') || 'cadastro';

  return tab === 'cadastro' ? (
    <CadastroInsumo
      supplies={supplies}
      isLoading={isLoading}
      onAction={fetchSupplies}
    />
  ) : (
    <EstoqueInsumo
      inventory={inventory}
      isLoading={isLoading}
      onAction={fetchSupplies}
    />
  );
}

export default function InsumosClient() {
  const [supplies, setSupplies] = React.useState<Supply[]>([]);
  const [inventory, setInventory] = React.useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const { toast } = useToast();

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const fetchSupplies = notifyOperationsChanged;
  React.useEffect(() => subscribeOperation(
    () => fetchAllOperationPages<Supply>('/api/operations/supplies'),
    rows => {
      const sorted = [...rows].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      setSupplies(sorted);
      setInventory(sorted.map(inventoryItem));
      setLoadError(null); setIsLoading(false);
    }, error => { setSupplies([]); setInventory([]); setLoadError(error.message); setIsLoading(false); }
  ), []);


  return (
    <DashboardLayout>
      <div className="flex-1 min-w-0 p-4 pt-6 md:p-8">
        {loadError && <p role="alert" className="text-destructive">{loadError}</p>}
        <Suspense fallback={<div className="p-4">Carregando…</div>}>
          {!loadError && <InsumosTabView
            supplies={supplies}
            inventory={inventory}
            isLoading={isLoading}
            fetchSupplies={fetchSupplies}
          />}
        </Suspense>
      </div>
    </DashboardLayout>
  );
}
