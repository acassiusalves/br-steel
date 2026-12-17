"use client";

import * as React from "react";
import { Classify } from "./Classification";
import {PickingLinks} from './PickingLinks';
import {ProductGrid} from './ProductGrid';
import {ProductsPagination} from './products-pagination'
import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui-v2/popover'
import {useRouter} from 'next/navigation'
import {FileDown,Ellipsis as MoreIcon} from 'lucide-react'
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from '@/components/ui-v2/dropdown-menu';
import { useSearchParams } from "next/navigation";
import { useOperations, combinedCatalog, createIndex, exportRows } from "./operational-catalog";

import {
  AlertCircle,
  Filter, PlusCircle, Rows3, Layers,
  Boxes,
  CheckCircle2,

  FilterX,
  Link2,
  ListChecks,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,

  Trash2,
  TriangleAlert,
  WandSparkles,
} from "lucide-react";

import {
  approveBrSteelSafeProductSkuAssociations,
  getBrSteelProductAssociationsOverview,
  getBrSteelProductsFromSheet,
  replaceBrSteelProductSkuAssociations,
  saveBrSteelProductKitComposition,
} from "@/app/actions";
import DashboardLayout from "@/components/dashboard-layout";
import { Alert, AlertDescription } from "@/components/ui-v2/alert";
import { Badge } from "@/components/ui-v2/badge";
import { Button } from "@/components/ui-v2/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui-v2/dialog";
import { Input } from "@/components/ui-v2/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui-v2/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui-v2/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui-v2/table";
import { Textarea } from "@/components/ui-v2/textarea";
import type { BrSteelProduct, BrSteelProductsSheetResult, ProductQualityStatus } from "@/types/brsteel-product";

type AssociationOverview = Awaited<ReturnType<typeof getBrSteelProductAssociationsOverview>>;
type UnmatchedListingGroup = AssociationOverview["unmatchedListingGroups"][number];
type UnmatchedReviewStatus = UnmatchedListingGroup["reviewStatus"];
type UnmatchedReviewFilter = "all" | UnmatchedReviewStatus;
type KitComponentDraft = {
  id: string;
  parentSku: string;
  quantity: string;
};

const ALL = "all";
const PAGE_SIZE = 50;

const qualityMeta: Record<ProductQualityStatus, { label: string; className: string; icon: React.ElementType }> = {
  complete: {
    label: "Completo",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    icon: CheckCircle2,
  },
  review: {
    label: "Revisar",
    className: "border-amber-200 bg-amber-50 text-amber-700",
    icon: TriangleAlert,
  },
  critical: {
    label: "Crítico",
    className: "border-red-200 bg-red-50 text-red-700",
    icon: AlertCircle,
  },
};

type SortMode = "sku" | "quality" | "type" | "weight" | "group";

const unmatchedReviewFilterLabels: Record<UnmatchedReviewFilter, string> = {
  all: "Todos",
  kit_configured: "Kit configurado",
  safe_match: "Match seguro",
  kit_combo: "Kit/Combo",
  needs_review: "Revisar",
  no_suggestion: "Sem sugestão",
  without_sku: "Sem SKU",
};

const unmatchedReviewStatusClassNames: Record<UnmatchedReviewStatus, string> = {
  kit_configured: "border-teal-200 bg-teal-50 text-teal-700",
  safe_match: "border-emerald-200 bg-emerald-50 text-emerald-700",
  kit_combo: "border-amber-200 bg-amber-50 text-amber-700",
  needs_review: "border-primary/25 bg-accent text-accent-foreground",
  no_suggestion: "border-zinc-200 bg-zinc-50 text-zinc-700",
  without_sku: "border-red-200 bg-red-50 text-red-700",
};

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

const formatNumber = (value: number | null, suffix = "") => {
  if (value === null) return "-";
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value)}${suffix}`;
};

const formatCurrency = (value: number | null) => {
  if (value === null) return "-";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 2,
  }).format(value);
};

const formatPriceRange = (min: number | null, max: number | null) => {
  if (min === null && max === null) return "-";
  if (min === max || max === null) return formatCurrency(min);
  if (min === null) return formatCurrency(max);
  return `${formatCurrency(min)} - ${formatCurrency(max)}`;
};

const formatDimensions = (product: BrSteelProduct) => {
  const dimensions = [product.widthCm, product.heightCm, product.depthCm].map((value) => formatNumber(value));
  return dimensions.every((value) => value === "-") ? "-" : `${dimensions[0]} x ${dimensions[1]} x ${dimensions[2]} cm`;
};

const uniqueOptions = (values: string[]) =>
  Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, "pt-BR"));

const parseSkuList = (value: string) =>
  Array.from(new Set(value.split(/[,\n;\t ]+/).map((sku) => sku.trim()).filter(Boolean)));

const createKitComponentDraftId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const parseKitQuantity = (value: string) => {
  const parsed = Number(value.replace(",", "."));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

function QualityBadge({ status, score }: { status: ProductQualityStatus; score: number }) {
  const meta = qualityMeta[status];
  const Icon = meta.icon;

  return (
    <Badge variant="outline" className={`gap-1 whitespace-nowrap ${meta.className}`}>
      <Icon className="h-3.5 w-3.5" />
      {meta.label} · {score}%
    </Badge>
  );
}

function DetailItem({ label, value }: { label: string; value?: React.ReactNode }) {
  const displayValue = value === null || value === undefined || value === "" ? "-" : value;

  return (
    <div className="min-w-0 rounded-md border border-zinc-200 bg-white px-3 py-2">
      <p className="text-xs font-medium uppercase text-muted-foreground">{label}</p>
      <div className="mt-1 break-words text-sm font-medium text-zinc-900">{displayValue}</div>
    </div>
  );
}

export default function ProdutosClient() {
  const params = useSearchParams();
  const [area, setArea] = React.useState(params.get("aba") || "catalogo");
const router=useRouter()
const edit=(sku:string)=>router.push('/produtos/'+(sku?'sku~'+encodeURIComponent(sku):'novo')+'?'+params)
  const [selected, select] = React.useState(new Set<string>());
  const [category, setCategory] = React.useState(params.get("classe") || "");
  const [tagNotice, setTagNotice] = React.useState("");
  const [situation, setScope] = React.useState(params.get("situacao"));
  const [from, setFrom] = React.useState(params.get("de") || "");
  const [to, setTo] = React.useState(params.get("ate") || "");
  const [revision, refresh] = React.useState(0);
  const { info, error: stockError } = useOperations(from, to, revision);
  const classified = () => {
    select(new Set());
    setCurrentPage(1);
    setTagNotice("Classificação salva no BR Steel.");
    refresh(n => n + 1);
  };
  const scope = situation ?? (info?.preview ? "bling" : ALL);
  const index = React.useMemo(() => createIndex(info), [info]);
  const [sheetResult, setSheetResult] = React.useState<BrSteelProductsSheetResult | null>(null);
  const [associationOverview, setAssociationOverview] = React.useState<AssociationOverview | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isAssociationsLoading, setIsAssociationsLoading] = React.useState(true);
  const [isSavingAssociations, setIsSavingAssociations] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [associationError, setAssociationError] = React.useState<string | null>(null);
  const [associationNotice, setAssociationNotice] = React.useState<string | null>(null);
  const [searchTerm, setSearchTerm] = React.useState(params.get("q") || "");
  const [productTypeFilter, setProductTypeFilter] = React.useState(params.get("tipo") || ALL);
  const [sourceSheetFilter, setSourceSheetFilter] = React.useState(params.get("abaFicha") || ALL);
  const [installationFilter, setInstallationFilter] = React.useState(params.get("instalacao") || ALL);
  const [materialFilter, setMaterialFilter] = React.useState(params.get("material") || ALL);
  const [qualityFilter, setQualityFilter] = React.useState(params.get("qualidade") || ALL);
  const [sortMode, setSortMode] = React.useState<SortMode>((params.get("ordem") as SortMode) || "sku");
  const [currentPage, setCurrentPage] = React.useState(1);
  const [unmatchedSearchTerm, setUnmatchedSearchTerm] = React.useState("");
  const [unmatchedFilter, setUnmatchedFilter] = React.useState<UnmatchedReviewFilter>("all");
  const [unmatchedVisibleCount, setUnmatchedVisibleCount] = React.useState(8);
  const [selectedProduct, setSelectedProduct] = React.useState<BrSteelProduct | null>(null);
  const [associationProduct, setAssociationProduct] = React.useState<BrSteelProduct | null>(null);
  const [associationText, setAssociationText] = React.useState("");
  const [parentPickerGroup, setParentPickerGroup] = React.useState<UnmatchedListingGroup | null>(null);
  const [parentPickerSku, setParentPickerSku] = React.useState("");
  const [kitGroup, setKitGroup] = React.useState<UnmatchedListingGroup | null>(null);
  const [kitComponents, setKitComponents] = React.useState<KitComponentDraft[]>([]);
  const [isSavingKitComposition, setIsSavingKitComposition] = React.useState(false);
  const [isApprovingSafeAssociations, setIsApprovingSafeAssociations] = React.useState(false);

  const products = React.useMemo(() => combinedCatalog(sheetResult?.products ?? [], info), [sheetResult, info]);
  React.useEffect(() => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({q: searchTerm, classe: category, tipo: productTypeFilter, abaFicha: sourceSheetFilter,
      instalacao: installationFilter, material: materialFilter, qualidade: qualityFilter, situacao: scope,
      aba: area, de: from, ate: to, ordem: sortMode})) {
      if (value && (value !== ALL || (key === "situacao" && situation))) query.set(key, value);
    }
    window.history.replaceState(null, "", "?"+query);
  }, [searchTerm, productTypeFilter, sourceSheetFilter, installationFilter, materialFilter, qualityFilter, scope, situation, category, area, from, to, sortMode]);

  const loadProducts = React.useCallback(async (refreshing = false) => {
    if (refreshing) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const result = await getBrSteelProductsFromSheet();
      setSheetResult(result);
    } catch (loadError: any) {
      setError(loadError?.message || "Não foi possível carregar a planilha de produtos.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  const loadAssociationOverview = React.useCallback(async () => {
    setIsAssociationsLoading(true);
    setAssociationError(null);

    try {
      const result = await getBrSteelProductAssociationsOverview();
      setAssociationOverview(result);
    } catch (loadError: any) {
      setAssociationError(loadError?.message || "Não foi possível carregar vínculos com anúncios ML.");
    } finally {
      setIsAssociationsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  React.useEffect(() => {
    loadAssociationOverview();
  }, [loadAssociationOverview]);

  React.useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, productTypeFilter, sourceSheetFilter, installationFilter, materialFilter, qualityFilter, sortMode, scope, category]);

  React.useEffect(() => {
    setUnmatchedVisibleCount(8);
  }, [unmatchedFilter, unmatchedSearchTerm]);

  const filterOptions = React.useMemo(
    () => ({
      sourceSheets: sheetResult?.sourceSheets ?? [],
      productTypes: uniqueOptions(products.filter(p=>p.sourceSheets.length).map((product) => product.productType)),
      installations: uniqueOptions(products.map((product) => product.installationType)),
      materials: uniqueOptions(products.map((product) => product.material)),
    }),
    [products, sheetResult?.sourceSheets]
  );

  const associationStatsBySku = React.useMemo(() => {
    return new Map((associationOverview?.productStats ?? []).map((stat) => [stat.parentSku, stat]));
  }, [associationOverview]);

  const productsBySku = React.useMemo(() => {
    return new Map(products.filter(p=>p.sourceSheets.length).map((product) => [product.sku, product]));
  }, [products]);

  const unmatchedListingGroups = React.useMemo(() => associationOverview?.unmatchedListingGroups ?? [], [associationOverview]);
  const unmatchedReviewCounts = React.useMemo(() => {
    const counts: Record<UnmatchedReviewFilter, number> = {
      all: unmatchedListingGroups.length,
      kit_configured: 0,
      safe_match: 0,
      kit_combo: 0,
      needs_review: 0,
      no_suggestion: 0,
      without_sku: 0,
    };

    for (const group of unmatchedListingGroups) {
      counts[group.reviewStatus] += 1;
    }

    return counts;
  }, [unmatchedListingGroups]);
  const filteredUnmatchedListingGroups = React.useMemo(() => {
    const normalizedSearch = normalize(unmatchedSearchTerm.trim());

    return unmatchedListingGroups.filter((group) => {
      const matchesFilter = unmatchedFilter === "all" || group.reviewStatus === unmatchedFilter;
      if (!matchesFilter) return false;
      if (!normalizedSearch) return true;

      const searchable = [
        group.sellerSku,
        group.sampleTitle,
        ...group.itemIds,
        ...group.suggestions.flatMap((suggestion) => [suggestion.parentSku, suggestion.productType, suggestion.productName]),
        ...(group.kitComposition?.components.flatMap((component) => [
          component.parentSku,
          component.productType,
          component.productName,
        ]) ?? []),
      ]
        .filter(Boolean)
        .join(" ");

      return normalize(searchable).includes(normalizedSearch);
    });
  }, [unmatchedFilter, unmatchedListingGroups, unmatchedSearchTerm]);
  const visibleUnmatchedListingGroups = filteredUnmatchedListingGroups.slice(0, unmatchedVisibleCount);

const inScope=React.useCallback((product:BrSteelProduct,scope:string)=>{
const ref=index.get(product.sku),stat=associationStatsBySku.get(product.sku)
      if (category && (ref?.classification ?? "unknown") !== category) return false;
      if (scope === "conflito" && !ref?.conflict && !ref?.b?.ambiguous) return false;
      if (scope === "sem-sku" && !ref?.b?.unkeyed) return false;
      if (scope === "fabrica" && !ref?.b?.factory) return false;
      if (scope === "inativo" && ref?.b?.status !== "Inativo") return false;
      if (scope === "excluido" && ref?.b?.status !== "Excluído") return false;
      if (scope === "local" && ref?.p?.owner !== "local") return false;
      if (scope === "bling" && !ref?.b?.active) return false;
      if (scope === "pendente" && ref?.b?.active) return false;
      if (scope === "planilha" && product.sourceSheets.length) return false;
      if (scope === "sem-custo" && (!info?.admin || ref?.cost != null)) return false;
      if (scope === "sem-ficha" && (!info?.admin || ref?.sheet?.length)) return false;
      if (scope === "baixo" && !ref?.low) return false;
      if (scope === "kit" && !stat?.kitListings && ref?.b?.format !== "E") return false;
return true
},[index,associationStatsBySku,info?.admin,category])
const chips=React.useMemo(()=>[[ALL,"Todos"],["bling","Ativos"],["local","Estoque local"],["kit","Kits"],...(info?.preview?[["fabrica","Linha oficial"],["inativo","Inativos"],["sem-sku","Sem SKU"]]:[["baixo","Abaixo do mínimo"]])].map(([id,label])=>({id,label,count:products.filter(p=>inScope(p,id)).length})),[products,inScope,info?.preview])
  const filteredProducts = React.useMemo(() => {
    const normalizedSearch = normalize(searchTerm.trim());

    const filtered = products.filter((product) => {
      const ref = index.get(product.sku);
      const stat = associationStatsBySku.get(product.sku);
      const haystack = normalize([product.searchText, ref?.b?.id, ref?.p?.name, ref?.b?.name, ref?.b?.gtin, ref?.p?.gtin, ref?.p?.group, ...(stat?.associatedSkus ?? []), ...(stat?.listingSkus ?? []), ...(stat?.kitSkus ?? [])].join(" "));
      const matchesSearch = !normalizedSearch || normalizedSearch.split(/\s+/).every(word => haystack.includes(word));
      if(!inScope(product,scope)) return false;
      const matchesSourceSheet = sourceSheetFilter === ALL || product.sourceSheets.includes(sourceSheetFilter);
      const matchesType = productTypeFilter === ALL || product.productType === productTypeFilter;
      const matchesInstallation = installationFilter === ALL || product.installationType === installationFilter;
      const matchesMaterial = materialFilter === ALL || product.material === materialFilter;
      const matchesQuality = qualityFilter === ALL || product.qualityStatus === qualityFilter;

      return matchesSearch && matchesSourceSheet && matchesType && matchesInstallation && matchesMaterial && matchesQuality;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === "group") {
        const group = (row: BrSteelProduct) => index.get(row.sku)?.p?.group || row.productType;
        return group(a).localeCompare(group(b), "pt-BR") || a.sku.localeCompare(b.sku);
      }
      if (sortMode === "quality") return a.completenessScore - b.completenessScore;
      if (sortMode === "type") return a.productType.localeCompare(b.productType, "pt-BR");
      if (sortMode === "weight") return (b.grossWeightKg ?? 0) - (a.grossWeightKg ?? 0);
      return a.sku.localeCompare(b.sku, "pt-BR");
    });
  }, [inScope,installationFilter, materialFilter, productTypeFilter, products, qualityFilter, searchTerm, sortMode, sourceSheetFilter, index, scope, associationStatsBySku]);

  const chosen = filteredProducts.filter(p => selected.has(p.id));
  const exportable = chosen.length ? chosen : filteredProducts;
  const paginatedProducts = filteredProducts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const hasActiveFilters = !!category || scope !== ALL || from || to ||
    searchTerm ||
    productTypeFilter !== ALL ||
    sourceSheetFilter !== ALL ||
    installationFilter !== ALL ||
    materialFilter !== ALL ||
    qualityFilter !== ALL;

  const clearFilters = () => {
    setCategory(""); setScope(ALL); setFrom(""); setTo("");
    setSearchTerm("");
    setProductTypeFilter(ALL);
    setSourceSheetFilter(ALL);
    setInstallationFilter(ALL);
    setMaterialFilter(ALL);
    setQualityFilter(ALL);
  };

  const refreshAll = () => {
    refresh(n => n + 1);
    void loadProducts(true);
    void loadAssociationOverview();
  };

  const openAssociationDialog = (product: BrSteelProduct, childSkuToAdd?: string | null) => {
    const stat = associationStatsBySku.get(product.sku);
    const associatedSkus = new Set(stat?.associatedSkus ?? []);
    if (childSkuToAdd) {
      associatedSkus.add(childSkuToAdd);
    }

    setAssociationProduct(product);
    setAssociationText(Array.from(associatedSkus).join("\n"));
    setAssociationError(null);
    setAssociationNotice(null);
  };

  const openAssociationFromSuggestion = (group: UnmatchedListingGroup, parentSku: string) => {
    const product = productsBySku.get(parentSku);
    if (!product || !group.sellerSku) return;

    openAssociationDialog(product, group.sellerSku);
  };

  const openParentPicker = (group: UnmatchedListingGroup) => {
    setParentPickerGroup(group);
    setParentPickerSku(group.suggestions[0]?.parentSku ?? "");
    setAssociationError(null);
  };

  const preparePickedAssociation = () => {
    if (!parentPickerGroup || !parentPickerSku) return;
    const product = productsBySku.get(parentPickerSku);
    if (!product || !parentPickerGroup.sellerSku) return;

    setParentPickerGroup(null);
    openAssociationDialog(product, parentPickerGroup.sellerSku);
  };

  const openKitDialog = (group: UnmatchedListingGroup) => {
    const savedComponents = group.kitComposition?.components ?? [];
    const drafts = savedComponents.length
      ? savedComponents.map((component) => ({
          id: createKitComponentDraftId(),
          parentSku: component.parentSku,
          quantity: String(component.quantity),
        }))
      : group.suggestions
          .filter((suggestion) => productsBySku.has(suggestion.parentSku))
          .map((suggestion) => ({
            id: createKitComponentDraftId(),
            parentSku: suggestion.parentSku,
            quantity: String(suggestion.suggestedQuantity || 1),
          }));

    setKitGroup(group);
    setKitComponents(drafts.length > 0 ? drafts : [{ id: createKitComponentDraftId(), parentSku: "", quantity: "1" }]);
    setAssociationError(null);
    setAssociationNotice(null);
  };

  const addKitComponent = () => {
    setKitComponents((components) => [
      ...components,
      { id: createKitComponentDraftId(), parentSku: "", quantity: "1" },
    ]);
  };

  const updateKitComponent = (id: string, patch: Partial<Omit<KitComponentDraft, "id">>) => {
    setKitComponents((components) =>
      components.map((component) => (component.id === id ? { ...component, ...patch } : component))
    );
  };

  const removeKitComponent = (id: string) => {
    setKitComponents((components) => {
      if (components.length <= 1) return components;
      return components.filter((component) => component.id !== id);
    });
  };

  const approveSafeAssociations = async () => {
    setIsApprovingSafeAssociations(true);
    setAssociationError(null);
    setAssociationNotice(null);

    try {
      const result = await approveBrSteelSafeProductSkuAssociations();
      await loadAssociationOverview();

      const conflictText = result.conflicts.length
        ? ` ${result.conflicts.length} conflito(s) foram ignorados.`
        : "";
      const skippedText = result.skipped ? ` ${result.skipped} item(ns) inválido(s) ignorado(s).` : "";

      setAssociationNotice(
        `${result.saved} match(es) seguro(s) aprovado(s) de ${result.attempted} candidato(s).${conflictText}${skippedText}`
      );
    } catch (approveError: any) {
      setAssociationError(approveError?.message || "Não foi possível aprovar os matches seguros.");
    } finally {
      setIsApprovingSafeAssociations(false);
    }
  };

  const saveAssociations = async () => {
    if (!associationProduct) return;

    setIsSavingAssociations(true);
    setAssociationError(null);
    setAssociationNotice(null);

    try {
      const result = await replaceBrSteelProductSkuAssociations({
        parentSku: associationProduct.sku,
        childSkus: parseSkuList(associationText),
      });

      await loadAssociationOverview();

      const conflictText = result.conflicts.length
        ? ` ${result.conflicts.length} conflito(s) foram ignorados.`
        : "";
      const skippedText = result.skipped ? ` ${result.skipped} item(ns) inválido(s) ignorado(s).` : "";

      setAssociationNotice(`${result.saved} SKU(s) salvo(s), ${result.removed} removido(s).${conflictText}${skippedText}`);
      if (result.conflicts.length === 0) {
        setAssociationProduct(null);
      }
    } catch (saveError: any) {
      setAssociationError(saveError?.message || "Não foi possível salvar as associações.");
    } finally {
      setIsSavingAssociations(false);
    }
  };

  const kitComponentPayload = kitComponents
    .map((component) => {
      const quantity = parseKitQuantity(component.quantity);
      return component.parentSku && quantity ? { parentSku: component.parentSku, quantity } : null;
    })
    .filter((component): component is { parentSku: string; quantity: number } => component !== null);
  const canSaveKitComposition =
    Boolean(kitGroup?.sellerSku) &&
    kitComponents.length > 0 &&
    kitComponentPayload.length === kitComponents.length;

  const saveKitComposition = async () => {
    if (!kitGroup?.sellerSku || !canSaveKitComposition) return;

    setIsSavingKitComposition(true);
    setAssociationError(null);
    setAssociationNotice(null);

    try {
      const result = await saveBrSteelProductKitComposition({
        kitSku: kitGroup.sellerSku,
        components: kitComponentPayload,
      });

      await loadAssociationOverview();
      setAssociationNotice(
        `Kit ${kitGroup.sellerSku} configurado com ${result.components.length} componente(s).`
      );
      setKitGroup(null);
    } catch (saveError: any) {
      setAssociationError(saveError?.message || "Não foi possível salvar a composição do kit.");
    } finally {
      setIsSavingKitComposition(false);
    }
  };

  const unmatchedDescription =
    unmatchedFilter === "all"
      ? `${unmatchedReviewCounts.all} SKU(s) únicos em ${associationOverview?.unlinkedListings ?? 0} anúncio(s) sem vínculo.`
      : `${filteredUnmatchedListingGroups.length} de ${unmatchedReviewCounts.all} SKU(s) únicos em ${unmatchedReviewFilterLabels[unmatchedFilter].toLowerCase()}.`;
  const associationDialogStat = associationProduct ? associationStatsBySku.get(associationProduct.sku) : null;
  const associationDialogSkus = parseSkuList(associationText);

  return (
    <DashboardLayout contentClassName="ops-shell text-foreground">
      <div className={`flex min-w-0 flex-col gap-6 ${chosen.length?'pb-40 md:pb-28':''}`}>
<header className="ops-header"><div>
<h1 className="ops-title">Produtos</h1><p className="text-muted-foreground">{products.length.toLocaleString('pt-BR')} produtos</p></div>
<div className="flex flex-wrap items-center gap-2">
            {info?.admin&&info?.ledger&&<PickingLinks/>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline"><MoreIcon/>Mais ações</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={refreshAll} disabled={isLoading || isRefreshing || isAssociationsLoading}><RefreshCw className="mr-2 size-4"/>Atualizar</DropdownMenuItem>
                <DropdownMenuItem onSelect={()=>setArea("pendencias")}>Pendências e vínculos ({unmatchedListingGroups.length})</DropdownMenuItem>
                <DropdownMenuItem disabled={!exportable.length} onSelect={()=>exportRows(exportable,index,!!info?.admin)}>Exportar CSV ({exportable.length})</DropdownMenuItem>
              </DropdownMenuContent>
</DropdownMenu>
<Button variant="outline" onClick={()=>{setArea('catalogo');clearFilters();setScope('bling')}} className="text-primary" title="Exibir os produtos ativos do espelho local"><FileDown/>Grade do Bling</Button>
{info?.admin && <Button onClick={()=>edit("")} disabled={!info.ledger}><PlusCircle/>Novo produto</Button>}
</div></header>
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {associationError && !associationProduct && !kitGroup && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{associationError}</AlertDescription>
          </Alert>
        )}

        {associationNotice && !associationProduct && !kitGroup && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>{associationNotice}</AlertDescription>
          </Alert>
        )}

        {(stockError || info?.warnings.some(w=>!info.preview||!w.startsWith("Cópia local"))) ? <Alert><AlertDescription>{stockError || info?.warnings.join(" ")}</AlertDescription></Alert> : null}
        {area==="pendencias" && <Button variant="outline" onClick={()=>setArea("catalogo")}>Voltar aos produtos</Button>}
        {area === "pendencias" ? <>
        <div className="flex flex-wrap gap-2">
          {[["conflito","Conflitos"],["pendente","Sem Bling ativo"],["planilha","Sem planilha"],["kit","Kits"],...(info?.admin ? [["sem-custo","Sem custo"],["sem-ficha","Sem ficha"]] : [])].map(([value,label])=>
            <Button key={value} variant="outline" onClick={()=>{clearFilters(); setScope(value); setArea("catalogo")}}>{label}</Button>)}
        </div>
        <Card>
          <CardHeader className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <ListChecks className="h-5 w-5" />
                  Anúncios sem produto mãe
                </CardTitle>
                <CardDescription>
                  {unmatchedDescription}
                </CardDescription>
              </div>
              <div className="relative w-full lg:w-[360px]">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={unmatchedSearchTerm}
                  onChange={(event) => setUnmatchedSearchTerm(event.target.value)}
                  placeholder="Buscar SKU, anúncio ou sugestão..."
                  className="pl-8"
                />
              </div>
            </div>
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap gap-2">
                {(Object.keys(unmatchedReviewFilterLabels) as UnmatchedReviewFilter[]).map((filter) => (
                  <Button
                    key={filter}
                    type="button"
                    variant={unmatchedFilter === filter ? "default" : "outline"}
                    size="sm"
                    onClick={() => setUnmatchedFilter(filter)}
                  >
                    {unmatchedReviewFilterLabels[filter]}
                    <Badge
                      variant={unmatchedFilter === filter ? "secondary" : "outline"}
                      className="ml-2 rounded-sm px-1.5 py-0 text-[10px]"
                    >
                      {unmatchedReviewCounts[filter]}
                    </Badge>
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                onClick={approveSafeAssociations}
                disabled={isAssociationsLoading || isApprovingSafeAssociations || unmatchedReviewCounts.safe_match === 0}
              >
                {isApprovingSafeAssociations ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <WandSparkles className="mr-2 h-4 w-4" />
                )}
                Aprovar matches seguros ({unmatchedReviewCounts.safe_match})
              </Button>
            </div>
          </CardHeader>

          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU do anúncio</TableHead>
                  <TableHead className="whitespace-nowrap">Anúncios</TableHead>
                  <TableHead>Movimento</TableHead>
                  <TableHead>Sugestão</TableHead>
                  <TableHead className="text-right">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isAssociationsLoading ? (
                  Array.from({ length: 4 }).map((_, index) => (
                    <TableRow key={index}>
                      <TableCell><Skeleton className="h-12 w-64" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-36" /></TableCell>
                      <TableCell><Skeleton className="h-8 w-52" /></TableCell>
                      <TableCell><Skeleton className="ml-auto h-8 w-32" /></TableCell>
                    </TableRow>
                  ))
                ) : visibleUnmatchedListingGroups.length > 0 ? (
                  visibleUnmatchedListingGroups.map((group) => {
                    const topSuggestion = group.suggestions[0] ?? null;
                    const canAssociate = Boolean(group.sellerSku) && !isLoading;
                    const isKitGroup =
                      group.reviewStatus === "kit_combo" || group.reviewStatus === "kit_configured";

                    return (
                      <TableRow key={group.key}>
                        <TableCell className="min-w-[280px]">
                          <div className="flex gap-3">
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-zinc-50 text-zinc-500">
                              {group.thumbnail ? (
                                <img src={group.thumbnail} alt={group.sampleTitle || group.sellerSku || "Anúncio"} className="h-full w-full object-contain" />
                              ) : (
                                <Package className="h-5 w-5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-mono text-sm font-semibold text-zinc-900">{group.sellerSku || "Sem SKU"}</div>
                              <div className="mt-1 max-w-[420px] break-words text-xs text-muted-foreground">
                                {group.sampleTitle || "Sem título"}
                              </div>
                              {group.itemIds.length > 0 ? (
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {group.itemIds.slice(0, 2).map((itemId) => (
                                    <Badge key={itemId} variant="outline" className="font-mono text-[10px]">
                                      {itemId}
                                    </Badge>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-sm font-medium">{formatNumber(group.totalListings)}</div>
                          <div className="text-xs text-muted-foreground">{formatNumber(group.activeListings)} ativo(s)</div>
                        </TableCell>
                        <TableCell className="min-w-[160px]">
                          <div className="text-sm font-medium">{formatNumber(group.totalSold)} vendido(s)</div>
                          <div className="text-xs text-muted-foreground">{formatPriceRange(group.priceMin, group.priceMax)}</div>
                        </TableCell>
                        <TableCell className="min-w-[260px]">
                          <Badge variant="outline" className={`mb-2 ${unmatchedReviewStatusClassNames[group.reviewStatus]}`}>
                            {unmatchedReviewFilterLabels[group.reviewStatus]}
                          </Badge>
                          {group.suggestions.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {group.suggestions.map((suggestion) => (
                                <Badge key={suggestion.parentSku} variant="secondary" className="gap-1">
                                  <WandSparkles className="h-3 w-3" />
                                  {suggestion.suggestedQuantity > 1 ? `${suggestion.suggestedQuantity}x ` : ""}
                                  {suggestion.parentSku} · {suggestion.score}%
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">Sem sugestão por SKU</span>
                          )}
                          {group.kitComposition ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {group.kitComposition.components.slice(0, 3).map((component) => (
                                <Badge key={component.parentSku} variant="outline" className="gap-1 border-teal-200 bg-teal-50 text-teal-700">
                                  <Boxes className="h-3 w-3" />
                                  {component.quantity}x {component.parentSku}
                                </Badge>
                              ))}
                              {group.kitComposition.components.length > 3 ? (
                                <Badge variant="outline" className="border-teal-200 bg-teal-50 text-teal-700">
                                  +{group.kitComposition.components.length - 3}
                                </Badge>
                              ) : null}
                            </div>
                          ) : null}
                          {topSuggestion ? (
                            <p className="mt-1 text-xs text-muted-foreground">{topSuggestion.reason}</p>
                          ) : null}
                          <p className="mt-1 text-xs text-muted-foreground">{group.reviewReason}</p>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end gap-2">
                            {isKitGroup ? (
                              <Button
                                variant={group.kitComposition ? "outline" : "default"}
                                size="sm"
                                disabled={!canAssociate}
                                onClick={() => openKitDialog(group)}
                              >
                                <Boxes className="mr-2 h-4 w-4" />
                                {group.kitComposition ? "Editar kit" : "Configurar kit"}
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!canAssociate || !topSuggestion}
                                onClick={() => topSuggestion && openAssociationFromSuggestion(group, topSuggestion.parentSku)}
                              >
                                <WandSparkles className="mr-2 h-4 w-4" />
                                {topSuggestion ? `Usar ${topSuggestion.parentSku}` : "Sem sugestão"}
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!canAssociate}
                              onClick={() => openParentPicker(group)}
                            >
                              Escolher produto
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center">
                      Nenhum anúncio sem produto mãe encontrado.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>

            {!isAssociationsLoading && filteredUnmatchedListingGroups.length > visibleUnmatchedListingGroups.length ? (
              <div className="mt-4 flex justify-center border-t pt-4">
                <Button
                  variant="outline"
                  onClick={() => setUnmatchedVisibleCount((count) => count + 8)}
                >
                  Ver mais
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>

        </> : (
        <section className="space-y-4">
<div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm font-medium">Classificação
          <select className="h-9 rounded-md border bg-card px-3 font-normal" value={category}
            onChange={(e) => {setCategory(e.target.value); select(new Set()); setTagNotice("");}}>
            <option value="">Todos os itens</option>
            <option value="product">Produtos</option>
            <option value="semi">Semiacabados</option>
            <option value="supply">Insumos</option>
            <option value="unknown">Sem classificação</option>
          </select>
        </label>
        {info?.admin && info.ledger && <Classify info={info} done={classified} />}
        {tagNotice && <span role="status" className="text-sm text-emerald-800">{tagNotice}</span>}
      </div>
      <div role="group" aria-label="Categoria" className="flex flex-wrap gap-2">
        {chips.map((chip) => {
          const active = chip.id === scope;
          return (
            <Button key={chip.id ?? 'todas'} variant={active ? 'default' : 'outline'} size="sm" aria-pressed={active}
              onClick={() => setScope(chip.id)}>
              {chip.label}
              <span className={"tabular-nums text-xs "+(active?"opacity-90":"text-muted-foreground")}>{chip.count}</span>
            </Button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} className="pl-9"
            placeholder="Buscar por nome, SKU, SKU filho, EAN ou título…" aria-label="Buscar produtos" />
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">
              <Filter />Filtros
</Button></PopoverTrigger>
<PopoverContent align="end" collisionPadding={8} className="max-h-[var(--radix-popover-content-available-height)] w-[min(92vw,560px)] space-y-4 overflow-y-auto">
<div className="grid gap-2 sm:grid-cols-2">
              <Select value={sourceSheetFilter} onValueChange={setSourceSheetFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Aba" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todas as abas</SelectItem>
                  {filterOptions.sourceSheets.map((sheet) => (
                    <SelectItem key={sheet.gid} value={sheet.name}>
                      {sheet.name} ({sheet.products})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={productTypeFilter} onValueChange={setProductTypeFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Tipo" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos os tipos</SelectItem>
                  {filterOptions.productTypes.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={installationFilter} onValueChange={setInstallationFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Instalação" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todas instalações</SelectItem>
                  {filterOptions.installations.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={qualityFilter} onValueChange={setQualityFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Qualidade" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos status</SelectItem>
                  <SelectItem value="complete">Completo</SelectItem>
                  <SelectItem value="review">Revisar</SelectItem>
                  <SelectItem value="critical">Crítico</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sortMode} onValueChange={(value) => setSortMode(value as SortMode)}>
                <SelectTrigger>
                  <SelectValue placeholder="Ordenar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sku">SKU A-Z</SelectItem>
                  <SelectItem value="quality">Qualidade menor</SelectItem>
                  <SelectItem value="type">Tipo A-Z</SelectItem>
                  <SelectItem value="group">Agrupar por variação</SelectItem>
                  <SelectItem value="weight">Peso maior</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-xs">Situação<select className="h-10 rounded-md border bg-background px-3 text-sm" value={scope} onChange={e=>setScope(e.target.value)}>
                <option value="all">Todas</option>{info?.preview&&<><option value="fabrica">Linha oficial</option><option value="inativo">Inativos</option><option value="excluido">Excluídos</option><option value="sem-sku">Sem SKU</option></>}<option value="bling">Bling ativo</option><option value="local">Estoque local</option><option value="baixo">Abaixo do mínimo</option><option value="conflito">Conflito</option><option value="pendente">Sem Bling ativo</option><option value="planilha">Sem planilha</option><option value="kit">Kits</option>
                {info?.admin && <><option value="sem-custo">Sem custo</option><option value="sem-ficha">Sem ficha</option></>}
              </select></label>
              <label className="grid gap-1 text-xs">Vendas de<Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
              <label className="grid gap-1 text-xs">Até<Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
              <Select value={materialFilter} onValueChange={setMaterialFilter}>
                <SelectTrigger className="w-full md:w-[340px]">
                  <SelectValue placeholder="Material" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos os materiais</SelectItem>
                  {filterOptions.materials.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
{hasActiveFilters && <Button variant="outline" onClick={clearFilters}><FilterX/>Limpar filtros</Button>}
          </PopoverContent>
        </Popover>

        <div role="group" aria-label="Visão da lista" className="inline-flex items-center gap-1 rounded-md border bg-muted/30 p-1">
          <Button variant={sortMode!=="group" ? 'default' : 'ghost'} size="sm" className="h-7 text-xs"
            aria-pressed={sortMode!=="group"} onClick={() => setSortMode("sku")}>
            <Rows3 />Lista
          </Button>
          <Button variant={sortMode==="group" ? 'default' : 'ghost'} size="sm" className="h-7 text-xs"
            aria-pressed={sortMode==="group"} onClick={() => setSortMode("group")}>
            <Layers />Agrupado
          </Button>
        </div>
      </div>
    </div>
{!!chosen.length && <div className="fixed z-40 inset-x-2 md:left-[4.5rem] mx-auto bottom-5 w-fit max-w-[calc(100%-1rem)] md:max-w-[calc(100%-5rem)] bg-card p-3 shadow-lg border rounded-lg flex flex-wrap items-center gap-3 text-sm">
<b>{chosen.length} selecionado(s)</b>
{info?.admin && info.ledger && <Classify info={info} selection={chosen.map(p => p.sku)} done={classified} />}
<Button variant="link" onClick={()=>select(new Set(filteredProducts.map(p=>p.id)))}>Selecionar todos ({filteredProducts.length})</Button>
<Button variant="outline" onClick={()=>exportRows(chosen,index,!!info?.admin)}>Exportar CSV</Button>
<Button variant="ghost" onClick={()=>select(new Set())}>Limpar seleção</Button></div>}
<div className="space-y-4">
            {isLoading && !info ? <Skeleton className="h-48"/> : <>
              <ProductGrid rows={paginatedProducts} info={info} index={index} grouped={sortMode==="group"} stats={associationStatsBySku}
                selected={selected} setSelected={select} edit={edit} details={setSelectedProduct} associate={openAssociationDialog}/>
              <ProductsPagination total={filteredProducts.length} page={currentPage} from={filteredProducts.length?(currentPage-1)*PAGE_SIZE+1:0} to={Math.min(filteredProducts.length,currentPage*PAGE_SIZE)} unit="produtos" totalPages={Math.ceil(filteredProducts.length/PAGE_SIZE)} onChange={setCurrentPage}/>
{info?.preview&&<p className="text-xs text-muted-foreground">Cópia local do Bling · Consulta sem sincronização</p>}
            </>}
          </div>
        </section>
        )}
        <Dialog open={!!parentPickerGroup} onOpenChange={(open) => !open && setParentPickerGroup(null)}>
          <DialogContent className="sm:max-w-xl">
            {parentPickerGroup && (
              <>
                <DialogHeader>
                  <DialogTitle>Escolher produto mãe</DialogTitle>
                  <DialogDescription>
                    SKU do anúncio {parentPickerGroup.sellerSku || "Sem SKU"}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="rounded-md border bg-zinc-50 p-3">
                    <p className="text-sm font-medium">{parentPickerGroup.sampleTitle || "Sem título"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatNumber(parentPickerGroup.totalListings)} anúncio(s) · {formatNumber(parentPickerGroup.totalSold)} vendido(s)
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm font-medium">Produto mãe</p>
                    <Select value={parentPickerSku} onValueChange={setParentPickerSku}>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione um produto" />
                      </SelectTrigger>
                      <SelectContent>
                        {products.filter(p=>p.sourceSheets.length).map((product) => (
                          <SelectItem key={product.sku} value={product.sku}>
                            {product.sku} · {product.productType || "Produto BR Steel"}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setParentPickerGroup(null)}>
                    Cancelar
                  </Button>
                  <Button onClick={preparePickedAssociation} disabled={!parentPickerSku || !parentPickerGroup.sellerSku}>
                    <Link2 className="mr-2 h-4 w-4" />
                    Preparar vínculo
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={!!kitGroup} onOpenChange={(open) => !open && setKitGroup(null)}>
          <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
            {kitGroup && (
              <>
                <DialogHeader>
                  <DialogTitle className="flex flex-wrap items-center gap-2">
                    <Boxes className="h-5 w-5" />
                    Configurar kit
                  </DialogTitle>
                  <DialogDescription>
                    SKU do anúncio {kitGroup.sellerSku || "Sem SKU"} · {formatNumber(kitGroup.totalListings)} anúncio(s)
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="rounded-md border bg-zinc-50 p-3">
                    <p className="text-sm font-medium">{kitGroup.sampleTitle || "Sem título"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatNumber(kitGroup.totalSold)} vendido(s) · {formatPriceRange(kitGroup.priceMin, kitGroup.priceMax)}
                    </p>
                  </div>

                  {associationError && (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>{associationError}</AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-medium">Componentes</p>
                      <Button type="button" variant="outline" size="sm" onClick={addKitComponent}>
                        <Plus className="mr-2 h-4 w-4" />
                        Adicionar
                      </Button>
                    </div>

                    {kitComponents.map((component) => {
                      const selectedComponentProduct = productsBySku.get(component.parentSku);

                      return (
                        <div key={component.id} className="grid gap-2 rounded-md border p-3 md:grid-cols-[minmax(0,1fr)_120px_40px] md:items-end">
                          <div className="space-y-2">
                            <p className="text-xs font-medium uppercase text-muted-foreground">Produto mãe</p>
                            <Select
                              value={component.parentSku}
                              onValueChange={(value) => updateKitComponent(component.id, { parentSku: value })}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Selecione um produto" />
                              </SelectTrigger>
                              <SelectContent>
                                {products.filter(p=>p.sourceSheets.length).map((product) => (
                                  <SelectItem key={product.sku} value={product.sku}>
                                    {product.sku} · {product.productType || "Produto BR Steel"}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {selectedComponentProduct ? (
                              <p className="truncate text-xs text-muted-foreground">
                                {selectedComponentProduct.material || "Material não informado"}
                              </p>
                            ) : null}
                          </div>

                          <div className="space-y-2">
                            <p className="text-xs font-medium uppercase text-muted-foreground">Qtd.</p>
                            <Input
                              type="number"
                              min={1}
                              step={1}
                              value={component.quantity}
                              onChange={(event) => updateKitComponent(component.id, { quantity: event.target.value })}
                            />
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeKitComponent(component.id)}
                            disabled={kitComponents.length <= 1}
                            title="Remover componente"
                            aria-label="Remover componente"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="rounded-md border bg-zinc-50 p-3">
                    <p className="text-xs font-medium uppercase text-muted-foreground">Prévia</p>
                    {kitComponentPayload.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {kitComponentPayload.map((component, index) => (
                          <Badge key={`${component.parentSku}-${index}`} variant="secondary" className="font-mono">
                            {component.quantity}x {component.parentSku}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">Nenhum componente válido informado.</p>
                    )}
                  </div>
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setKitGroup(null)} disabled={isSavingKitComposition}>
                    Cancelar
                  </Button>
                  <Button onClick={saveKitComposition} disabled={isSavingKitComposition || !canSaveKitComposition}>
                    {isSavingKitComposition ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Boxes className="mr-2 h-4 w-4" />}
                    Salvar kit
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={!!associationProduct} onOpenChange={(open) => !open && setAssociationProduct(null)}>
          <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
            {associationProduct && (
              <>
                <DialogHeader>
                  <DialogTitle className="flex flex-wrap items-center gap-2">
                    <Link2 className="h-5 w-5" />
                    Associar SKUs de anúncios
                  </DialogTitle>
                  <DialogDescription>
                    Produto mãe {associationProduct.sku} · {associationProduct.productType || "Produto BR Steel"}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <DetailItem label="Anúncios vinculados" value={associationDialogStat?.totalListings ?? 0} />
                    <DetailItem label="Match exato" value={associationDialogStat?.exactListings ?? 0} />
                    <DetailItem label="SKUs associados" value={associationDialogStat?.associatedSkus.length ?? 0} />
                  </div>

                  {associationError && (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>{associationError}</AlertDescription>
                    </Alert>
                  )}

                  {associationNotice && (
                    <Alert>
                      <CheckCircle2 className="h-4 w-4" />
                      <AlertDescription>{associationNotice}</AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-2">
                    <p className="text-sm font-medium">SKUs filhos associados</p>
                    <Textarea
                      value={associationText}
                      onChange={(event) => setAssociationText(event.target.value)}
                      rows={8}
                      placeholder="Cole SKUs de anúncios, separados por linha, vírgula ou ponto e vírgula."
                    />
                    <p className="text-xs text-muted-foreground">
                      O SKU do próprio produto mãe já é reconhecido automaticamente por match exato; informe aqui apenas SKUs alternativos dos anúncios.
                    </p>
                  </div>

                  <div className="rounded-md border bg-zinc-50 p-3">
                    <p className="text-xs font-medium uppercase text-muted-foreground">Prévia</p>
                    {associationDialogSkus.length > 0 ? (
                      <div className="mt-2 flex max-h-32 flex-wrap gap-2 overflow-y-auto">
                        {associationDialogSkus.map((sku) => (
                          <Badge key={sku} variant="secondary" className="font-mono">
                            {sku}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">Nenhum SKU filho informado.</p>
                    )}
                  </div>
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setAssociationProduct(null)} disabled={isSavingAssociations}>
                    Cancelar
                  </Button>
                  <Button onClick={saveAssociations} disabled={isSavingAssociations}>
                    {isSavingAssociations ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}
                    Salvar associações
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={!!selectedProduct} onOpenChange={(open) => !open && setSelectedProduct(null)}>
          <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-4xl">
            {selectedProduct && (
              <>
                <DialogHeader>
                  <DialogTitle className="flex flex-wrap items-center gap-2">
                    {selectedProduct.sku}
                    <QualityBadge status={selectedProduct.qualityStatus} score={selectedProduct.completenessScore} />
                  </DialogTitle>
                  <DialogDescription>{selectedProduct.productType || "Produto BR Steel"}</DialogDescription>
                </DialogHeader>

                <Tabs defaultValue="geral" className="w-full">
                  <TabsList className="grid w-full grid-cols-4">
                    <TabsTrigger value="geral">Geral</TabsTrigger>
                    <TabsTrigger value="tecnico">Técnico</TabsTrigger>
                    <TabsTrigger value="fiscal">Fiscal</TabsTrigger>
                    <TabsTrigger value="seo">SEO</TabsTrigger>
                  </TabsList>

                  <TabsContent value="geral" className="mt-4">
                    <div className="grid gap-3 md:grid-cols-2">
                      <DetailItem label="GTIN" value={selectedProduct.gtin} />
                      <DetailItem label="Abas" value={selectedProduct.sourceSheets.join(", ")} />
                      <DetailItem label="Marca" value={selectedProduct.brand} />
                      <DetailItem label="Tipo do Produto" value={selectedProduct.productType} />
                      <DetailItem label="Condição" value={selectedProduct.condition} />
                      <DetailItem label="Cor" value={selectedProduct.color} />
                      <DetailItem label="Instalação" value={selectedProduct.installationType} />
                      <DetailItem label="Público-alvo" value={selectedProduct.targetAudience} />
                      <DetailItem label="Dor resolvida" value={selectedProduct.problemSolved} />
                    </div>
                  </TabsContent>

                  <TabsContent value="tecnico" className="mt-4">
                    <div className="grid gap-3 md:grid-cols-3">
                      <DetailItem label="Material" value={selectedProduct.material} />
                      <DetailItem label="Acabamento" value={selectedProduct.finish} />
                      <DetailItem label="Anti-corrosão" value={selectedProduct.antiCorrosion} />
                      <DetailItem label="Dimensões" value={formatDimensions(selectedProduct)} />
                      <DetailItem label="Peso líquido" value={formatNumber(selectedProduct.netWeightKg, " kg")} />
                      <DetailItem label="Peso bruto" value={formatNumber(selectedProduct.grossWeightKg, " kg")} />
                      <DetailItem label="Espessura grelha" value={formatNumber(selectedProduct.grillThicknessMm, " mm")} />
                      <DetailItem label="Espessura corpo" value={formatNumber(selectedProduct.bodyThicknessMm, " mm")} />
                      <DetailItem label="Itens por caixa" value={formatNumber(selectedProduct.itemsPerBox)} />
                    </div>
                  </TabsContent>

                  <TabsContent value="fiscal" className="mt-4">
                    <div className="grid gap-3 md:grid-cols-2">
                      <DetailItem label="NCM" value={selectedProduct.ncm} />
                      <DetailItem label="CEST" value={selectedProduct.cest} />
                      <DetailItem label="Origem (CST)" value={selectedProduct.originCst} />
                      <DetailItem label="Unidade comercial" value={selectedProduct.commercialUnit} />
                      <DetailItem label="Tipo produção" value={selectedProduct.productionType} />
                      <DetailItem label="Tipo do item" value={selectedProduct.itemType} />
                      <DetailItem label="Fabricante" value={selectedProduct.manufacturer} />
                      <DetailItem label="País de origem" value={selectedProduct.countryOfOrigin} />
                      <DetailItem label="Garantia" value={`${formatNumber(selectedProduct.warrantyMonths)} meses`} />
                      <DetailItem label="Tipo de garantia" value={selectedProduct.warrantyType} />
                    </div>
                  </TabsContent>

                  <TabsContent value="seo" className="mt-4 space-y-4">
                    <DetailItem label="Palavras-chave SEO" value={selectedProduct.seoKeywords} />
                    <div className="rounded-md border border-zinc-200 bg-white px-3 py-2">
                      <p className="text-xs font-medium uppercase text-muted-foreground">Campos faltantes</p>
                      {selectedProduct.missingFields.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {selectedProduct.missingFields.map((field) => (
                            <Badge key={field} variant="secondary">
                              {field}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-sm font-medium text-emerald-700">Cadastro completo nos campos essenciais.</p>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}
