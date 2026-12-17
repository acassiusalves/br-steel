
export interface SupplyControl {
    source: 'bling' | 'local';
    account: string;
    blingId: number;
    deposit: number | null;
    revision: string;
}

export type SupplyCandidates = { version: number; catalog: { id: number; sku: string; name: string; parent: boolean }[] };

export type SupplyLocation = { id: number; name: string; physical: number | null; virtual: number | null };
export type SupplyMirror = {
    semi?: boolean;
    tags: import('@/lib/finished/classification').SupplyTag[];
    parent?: boolean;
    unit?: string;
    inactive?: boolean;
    id: number;
    sku: string;
    name: string;
    account: string;
    physical: number | null;
    virtual: number | null;
    asOf?: string;
    physicalAsOf?: string | null;
    locations: SupplyLocation[];
    cost?: number;
    min?: number;
    max?: number;
    unavailable?: boolean;
};

export interface Supply {
    stockControl?: SupplyControl;
    id: string;
    nome: string;
    codigo: string;
    gtin: string;
    unidade: string;
    precoCusto: number;
    estoqueMinimo: number;
    estoqueMaximo: number;
    tempoEntrega: number; // em dias
    estoqueAtual: number; // Campo para o estoque atual
    createdAt?: string;
    updatedAt?: string;
}

/** Named inventory records may predate fields required by today's write form. */
export type SupplyRead = Pick<Supply, 'id' | 'nome'> & Partial<Omit<Supply, 'id' | 'nome'>>;
