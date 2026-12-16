
'use client';

import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import * as React from 'react';
import {
  Calendar as CalendarIcon,
  Filter,
  Loader2,
  RefreshCw,
  ChevronsLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Columns,
  TrendingUp,
  TrendingDown,
  Wifi,
  WifiOff,
} from "lucide-react";
import { format, subDays, startOfMonth, endOfMonth, startOfYesterday, endOfYesterday, startOfWeek, endOfWeek, startOfYear, endOfYear, subMonths, formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import { fetchOperation, subscribeOperation, notifyOperationsChanged } from '@/lib/operation-client';
import type { OperationResult } from '@/types/operations';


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

import type { ProductionDemand } from '@/server/operations/production-demand';
import { DemandSparkline } from '@/components/producao/DemandSparkline';
import { SkuHistorySheet } from '@/components/producao/SkuHistorySheet';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator as DropdownMenuSeparatorColumn,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';


type ColumnVisibility = {
    [key: string]: boolean;
}

export default function ProducaoClient() {
  const { user, permissions, inactivePages } = useAuth();
  const canPlanOrders = user && ['Administrador', 'Operador'].includes(user.role)
    && ['/estoque', '/vendas'].every(path => !inactivePages.includes(path)
      && (user.role === 'Administrador' || permissions[path]?.includes(user.role)));
  const [demand, setDemand] = React.useState<ProductionDemand[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [updatingSku, setUpdatingSku] = React.useState<string | null>(null);
  const [openSku, setOpenSku] = React.useState<Pick<ProductionDemand, 'sku' | 'description' | 'stockMin' | 'stockMax'> | null>(null);
  const [date, setDate] = React.useState<DateRange | undefined>(() => ({ from: startOfMonth(new Date()), to: new Date() }));
  const { toast } = useToast();

  // Progress states
  const [loadingProgress, setLoadingProgress] = React.useState(0);
  const [loadingStatus, setLoadingStatus] = React.useState('');

  const [productionQueueFilter, setProductionQueueFilter] = React.useState(false);

  const [columnVisibility, setColumnVisibility] = React.useState<ColumnVisibility>({
    sku: true,
    description: true,
    stockMin: true,
    stockMax: true,
    stockLevel: true,
    orderCount: true,
    totalQuantitySold: true,
    weeklyAverage: true,
    trend: true,
    corte: true,
    dobra: true,
    actions: true,
  });

  // Pagination State
  const [currentPage, setCurrentPage] = React.useState(1);
  const [rowsPerPage, setRowsPerPage] = React.useState(10);

  const [metadata, setMetadata] = React.useState<OperationResult<ProductionDemand[]> | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setDemand([]); setMetadata(null);
    if (!date?.from || !date?.to) { setIsLoading(false); return; }
    setIsLoading(true); setLoadingProgress(0); setLoadingStatus('Consultando demanda autorizada...');
    const params = new URLSearchParams({ from: format(date.from, 'yyyy-MM-dd'), to: format(date.to, 'yyyy-MM-dd') });
    return subscribeOperation(() => fetchOperation<ProductionDemand[]>(`/api/operations/production-demand?${params}`), result => {
      setDemand(result.data); setMetadata(result); setLoadError(null); setIsLoading(false); setLoadingProgress(100);
    }, error => { setDemand([]); setMetadata(null); setLoadError(error.message); setIsLoading(false); });
  }, [date]);

  // Memoized display demand - evita recálculos desnecessários
  const displayDemand = React.useMemo(() => {
    let filtered = [...demand];

    if (productionQueueFilter) {
      filtered = filtered
        .filter(item => {
          const stock = item.stockLevel;
          const min = item.stockMin;
          const max = item.stockMax;

          if (stock == null || min === undefined || max === undefined) return false;

          // Regras de inclusão:
          // 1. Estoque atual < Estoque Mínimo
          const needsProduction = stock < min;
          // 2. Estoque atual NÃO está acima do máximo
          const isNotOverstocked = stock <= max;

          return needsProduction && isNotOverstocked;
        })
        .sort((a, b) => {
          const aStock = a.stockLevel ?? 0;
          const bStock = b.stockLevel ?? 0;
          const aMin = a.stockMin ?? 0;
          const bMin = b.stockMin ?? 0;

          // Calcular déficit (quanto falta para o mínimo)
          const aDeficit = aMin - aStock; // maior = mais urgente
          const bDeficit = bMin - bStock;

          // PRIORIDADE 1: Estoque = 0 + maior quantidade total vendida
          const aIsZero = aStock === 0;
          const bIsZero = bStock === 0;

          if (aIsZero && bIsZero) {
            return b.totalQuantitySold - a.totalQuantitySold;
          }
          if (aIsZero && !bIsZero) return -1;
          if (!aIsZero && bIsZero) return 1;

          // PRIORIDADE 2: Maior déficit
          if (aDeficit !== bDeficit) {
            return bDeficit - aDeficit;
          }

          // Mesmo déficit: desempata por quantidade total vendida
          return b.totalQuantitySold - a.totalQuantitySold;
        });
    }

    return filtered.sort((a, b) => Number(a.stockLevel == null) - Number(b.stockLevel == null));
  }, [demand, productionQueueFilter]);

  // Reset página quando filtro muda
  React.useEffect(() => {
    setCurrentPage(1);
  }, [productionQueueFilter]);


  const handleFilter = () => {
    if (!date) {
        toast({
            variant: "destructive",
            title: "Período não selecionado",
            description: "Por favor, escolha um período para filtrar.",
        });
        return;
    }
    notifyOperationsChanged();
  };
  
    const setDatePreset = (preset: 'today' | 'yesterday' | 'last7' | 'last30' | 'last3Months' | 'thisMonth' | 'lastMonth') => {
      const today = new Date();
      switch (preset) {
          case 'today':
              setDate({ from: today, to: today });
              break;
          case 'yesterday':
              const yesterday = subDays(today, 1);
              setDate({ from: yesterday, to: yesterday });
              break;
          case 'last7':
              setDate({ from: subDays(today, 6), to: today });
              break;
          case 'last30':
              setDate({ from: subDays(today, 29), to: today });
              break;
          case 'last3Months':
              setDate({ from: subMonths(today, 3), to: today });
              break;
          case 'thisMonth':
              setDate({ from: startOfMonth(today), to: endOfMonth(today) });
              break;
          case 'lastMonth':
              const lastMonthStart = startOfMonth(subMonths(today, 1));
              const lastMonthEnd = endOfMonth(subMonths(today, 1));
              setDate({ from: lastMonthStart, to: lastMonthEnd });
              break;
      }
  }

  const handleUpdateStock = async (sku: string) => {
    setUpdatingSku(sku);
    try {
        const result = await fetchOperation<{ stockLevel: number | null; stockMin?: number; stockMax?: number }>('/api/operations/production-demand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sku }) });
        const stockData = result.data;
        notifyOperationsChanged();
        if (stockData) {
            setDemand(prevDemand => 
                prevDemand.map(item => 
                    item.sku === sku 
                        ? { ...item, ...stockData, stockSource: result.source, stockAsOf: result.asOf }
                        : item
                )
            );
            toast({
                title: "Estoque Atualizado!",
                description: `Consulta para ${sku}: ${result.source}. ${result.warnings.join(' ')}`,
            });
        }
    } catch (error: any) {
        setDemand([]); setMetadata(null); setLoadError(error.message);
        toast({
            variant: "destructive",
            title: "Erro ao Atualizar",
            description: error.message,
        });
    } finally {
        setUpdatingSku(null);
    }
  };

  const toggleColumn = (column: string) => {
      setColumnVisibility(prev => ({
          ...prev,
          [column]: !prev[column]
      }));
  }

  // Pagination Logic
  const totalPages = Math.max(1, Math.ceil(displayDemand.length / rowsPerPage));
  const paginatedDemand = displayDemand.slice(
    (currentPage - 1) * rowsPerPage,
    currentPage * rowsPerPage
  );


  return (
    <DashboardLayout>
      <div className="flex-1 space-y-8 p-4 pt-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
                <h2 className="text-3xl font-bold tracking-tight">Análise para Produção</h2>
                <p className="text-muted-foreground">
                    Demanda de produtos baseada em vendas com Nota Fiscal emitida no período.
                </p>
                {loadError && <p role="alert" className="text-destructive">{loadError}</p>}
                {metadata && <p className="text-xs text-muted-foreground">Fonte: {metadata.source} · Consulta: {new Date(metadata.asOf).toLocaleString('pt-BR')} {metadata.warnings.join(' ')}</p>}
                <p className="text-xs text-muted-foreground">Atualização a cada 10 segundos enquanto a página está visível.</p>
            </div>
             <div className="flex flex-wrap items-center gap-2">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      id="date"
                      variant={"outline"}
                      className={cn(
                        "w-full sm:w-[280px] justify-start text-left font-normal",
                        !date && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {date?.from ? (
                        date.to ? (
                          <>
                            {format(date.from, "dd/MM/yy")} -{" "}
                            {format(date.to, "dd/MM/yy")}
                          </>
                        ) : (
                          format(date.from, "dd/MM/yy")
                        )
                      ) : (
                        <span>Escolha um período</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 flex" align="end">
                    <div className="flex flex-col space-y-1 p-2 border-r">
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('today')}>Hoje</Button>
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('yesterday')}>Ontem</Button>
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('last7')}>Últimos 7 dias</Button>
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('last30')}>Últimos 30 dias</Button>
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('last3Months')}>Últimos 3 meses</Button>
                        <Separator />
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('thisMonth')}>Este mês</Button>
                        <Button variant="ghost" className="justify-start text-left font-normal h-8 px-2" onClick={() => setDatePreset('lastMonth')}>Mês passado</Button>
                    </div>
                    <Calendar
                      initialFocus
                      mode="range"
                      defaultMonth={date?.from}
                      selected={date}
                      onSelect={setDate}
                      numberOfMonths={2}
                      locale={ptBR}
                    />
                  </PopoverContent>
                </Popover>
                <Button onClick={handleFilter} disabled={isLoading} variant="outline" className="w-full sm:w-auto">
                    {isLoading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                    <Filter className="mr-2 h-4 w-4" />
                    )}
                    {isLoading ? 'Carregando...' : 'Filtrar'}
                </Button>
            </div>
        </div>
        <Card>
          <CardHeader>
            <div className="flex justify-between items-center">
                <div>
                    <CardTitle>Demanda por SKU</CardTitle>
                    {canPlanOrders && date?.from && date.to && (
                      <Link className="text-sm font-medium text-primary hover:underline"
                        href={`/pedidos?demanda=1&from=${format(date.from, 'yyyy-MM-dd')}&to=${format(date.to, 'yyyy-MM-dd')}`}>
                        Ver pedidos pendentes por SKU físico
                      </Link>
                    )}
                    <CardDescription>
                      A lista abaixo mostra a quantidade de pedidos únicos (com nota fiscal emitida) para cada produto no período selecionado.
                    </CardDescription>
                </div>
                 <div className="flex items-center gap-4">
                    <div className="flex items-center space-x-2">
                        <Label htmlFor="production-queue-filter" className="font-semibold text-sm">
                            Fila de Produção
                        </Label>
                        <Switch
                            id="production-queue-filter"
                            checked={productionQueueFilter}
                            onCheckedChange={setProductionQueueFilter}
                            aria-label="Filtro de Fila de Produção"
                        />
                    </div>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" className="ml-auto">
                            <Columns className="mr-2 h-4 w-4" />
                            Exibir Colunas
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Alternar Colunas</DropdownMenuLabel>
                          <DropdownMenuSeparatorColumn />
                          {Object.keys(columnVisibility).map((key) => {
                              const name = {
                                  sku: "SKU",
                                  description: "Descrição",
                                  stockMin: "Estoque Mínimo",
                                  stockMax: "Estoque Máximo",
                                  stockLevel: "Estoque Atual",
                                  orderCount: "Qtd. Pedidos",
                                  totalQuantitySold: "Qtd. Vendida",
                                  weeklyAverage: "Média Semanal",
                                  trend: "Tendência",
                                  corte: "Corte",
                                  dobra: "Dobra",
                                  actions: "Ações",
                              }[key] || key;
                              
                              return (
                                <DropdownMenuCheckboxItem
                                  key={key}
                                  className="capitalize"
                                  checked={columnVisibility[key]}
                                  onCheckedChange={() => toggleColumn(key)}
                                >
                                  {name}
                                </DropdownMenuCheckboxItem>
                              )
                          })}
                        </DropdownMenuContent>
                    </DropdownMenu>
                 </div>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  {columnVisibility.sku && <TableHead>SKU</TableHead>}
                  {columnVisibility.description && <TableHead>Descrição do Produto</TableHead>}
                  {columnVisibility.stockMin && <TableHead className="text-right">Estoque Mínimo</TableHead>}
                  {columnVisibility.stockMax && <TableHead className="text-right">Estoque Máximo</TableHead>}
                  {columnVisibility.stockLevel && <TableHead className="text-right">Estoque Atual</TableHead>}
                  {columnVisibility.orderCount && <TableHead className="text-right">Qtd. de Pedidos (com NF)</TableHead>}
                  {columnVisibility.totalQuantitySold && <TableHead className="text-right">Qtd. Total Vendida</TableHead>}
                  {columnVisibility.weeklyAverage && <TableHead className="text-right">Média Semanal (Unidades)</TableHead>}
                  {columnVisibility.trend && <TableHead className="text-center">Tendência</TableHead>}
                  {columnVisibility.corte && <TableHead className="text-right">Corte</TableHead>}
                  {columnVisibility.dobra && <TableHead className="text-right">Dobra</TableHead>}
                  {columnVisibility.actions && <TableHead className="text-center">Ações</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={Object.values(columnVisibility).filter(Boolean).length} className="h-32 text-center">
                      <div className="flex flex-col items-center justify-center gap-3 px-4">
                        <Loader2 className="h-6 w-6 animate-spin text-primary" />
                        <div className="w-full max-w-xs space-y-2">
                          <Progress value={loadingProgress} className="h-2" />
                          <p className="text-sm text-muted-foreground">
                            {loadingStatus} ({loadingProgress}%)
                          </p>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : paginatedDemand.length > 0 ? (
                  paginatedDemand.map((item) => (
                    <TableRow key={item.sku}>
                      {columnVisibility.sku && <TableCell className="font-medium">{item.sku}</TableCell>}
                      {columnVisibility.description && <TableCell>{item.description}</TableCell>}
                      {columnVisibility.stockMin && <TableCell className="text-right font-bold">{item.stockMin ?? 'Não informado'}</TableCell>}
                      {columnVisibility.stockMax && <TableCell className="text-right font-bold">{item.stockMax ?? 'Não informado'}</TableCell>}
                      {columnVisibility.stockLevel && <TableCell className="text-right font-bold">{item.stockLevel ?? 'Não informado'}<span className="block text-xs font-normal text-muted-foreground">{item.stockSource}{item.stockAsOf ? ` · ${new Date(item.stockAsOf).toLocaleString('pt-BR')}` : ''}</span></TableCell>}
                      {columnVisibility.orderCount && <TableCell className="text-right font-bold">{item.orderCount}</TableCell>}
                      {columnVisibility.totalQuantitySold && <TableCell className="text-right font-bold">{item.totalQuantitySold}</TableCell>}
                      {columnVisibility.weeklyAverage && (
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {item.weeklyAverage.toFixed(1)}
                            {/* Prioridade: Crítico (vermelho) > Alta demanda (verde) */}
                            {item.stockLevel == null ? null : item.stockMin != null && item.stockLevel < (item.stockMin * 0.5) ? (
                              // Crítico: estoque atual < 50% do mínimo
                              <TrendingDown className="h-4 w-4 text-red-500" />
                            ) : item.weeklyAverage > item.stockLevel ? (
                              // Alta demanda: média semanal > estoque atual
                              <TrendingUp className="h-4 w-4 text-green-500" />
                            ) : null}
                          </div>
                        </TableCell>
                      )}
                      {columnVisibility.trend && (
                        <TableCell className="text-center text-primary">
                          <button
                            type="button"
                            onClick={() => setOpenSku({ sku: item.sku, description: item.description, stockMin: item.stockMin, stockMax: item.stockMax })}
                            aria-label={`Ver histórico de ${item.sku}`}
                            className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                          >
                            <DemandSparkline history={item.history ?? []} />
                          </button>
                        </TableCell>
                      )}
                      {columnVisibility.corte && <TableCell className="text-right">{item.corte}</TableCell>}
                      {columnVisibility.dobra && <TableCell className="text-right">{item.dobra}</TableCell>}
                      {columnVisibility.actions && (
                          <TableCell className="text-center">
                              <Button 
                                  variant="outline" 
                                  size="sm"
                                  onClick={() => handleUpdateStock(item.sku)}
                                  disabled={updatingSku === item.sku}
                              >
                                  {updatingSku === item.sku ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                      <RefreshCw className="h-4 w-4" />
                                  )}
                              </Button>
                          </TableCell>
                      )}
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={Object.values(columnVisibility).filter(Boolean).length} className="h-24 text-center">
                      Nenhum item vendido com nota fiscal encontrada para o período.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
           <CardFooter className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">
              Total de {displayDemand.length} produtos.
            </div>
            <div className="flex items-center space-x-6 lg:space-x-8">
              <div className="flex items-center space-x-2">
                <p className="text-sm font-medium">Itens por página</p>
                <Select
                  value={`${rowsPerPage}`}
                  onValueChange={(value) => {
                    setRowsPerPage(Number(value))
                    setCurrentPage(1)
                  }}
                >
                  <SelectTrigger className="h-8 w-[70px]">
                    <SelectValue placeholder={rowsPerPage} />
                  </SelectTrigger>
                  <SelectContent side="top">
                    {[10, 20, 30, 40, 50].map((pageSize) => (
                      <SelectItem key={pageSize} value={`${pageSize}`}>
                        {pageSize}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex w-[100px] items-center justify-center text-sm font-medium">
                Página {currentPage} de {totalPages}
              </div>
              <div className="flex items-center space-x-2">
                <Button
                  variant="outline"
                  className="hidden h-8 w-8 p-0 lg:flex"
                  onClick={() => setCurrentPage(1)}
                  disabled={currentPage === 1}
                >
                  <span className="sr-only">Go to first page</span>
                  <ChevronsLeft className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  className="h-8 w-8 p-0"
                  onClick={() => setCurrentPage(currentPage - 1)}
                  disabled={currentPage === 1}
                >
                  <span className="sr-only">Go to previous page</span>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  className="h-8 w-8 p-0"
                  onClick={() => setCurrentPage(currentPage + 1)}
                  disabled={currentPage === totalPages}
                >
                  <span className="sr-only">Go to next page</span>
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  className="hidden h-8 w-8 p-0 lg:flex"
                  onClick={() => setCurrentPage(totalPages)}
                  disabled={currentPage === totalPages}
                >
                  <span className="sr-only">Go to last page</span>
                  <ChevronsRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardFooter>
        </Card>
      </div>
      <SkuHistorySheet
        sku={openSku?.sku ?? null}
        description={openSku?.description}
        stockMin={openSku?.stockMin}
        stockMax={openSku?.stockMax}
        onOpenChange={open => { if (!open) setOpenSku(null); }}
      />
    </DashboardLayout>
  );
}
