'use client';
import DashboardLayout from '@/components/dashboard-layout';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useOperations, createIndex } from '../operational-catalog';
import { ProductEditor } from '../ProductEditor';
import { Suspense } from 'react';
function Edit() {
  const { id } = useParams<{ id: string }>(),
    params = useSearchParams(),
    router = useRouter();
  const { info, error } = useOperations('', '', 0);
  const sku = id === 'novo' ? '' : decodeURIComponent(id).replace(/^sku~/, '');
  const ref = createIndex(info).get(sku);
  const close = () => router.push('/produtos?' + params);
  if (ref?.classification === 'supply')
    return <p>Item classificado como insumo. <button className="text-primary underline" onClick={close}>Voltar aos produtos</button></p>;
  if (error || !info || !info.admin || (sku && (!ref || ref.conflict || ref.b?.ambiguous || ref.b?.unkeyed)))
    return (
      <div>
        {error || (!info ? 'Carregando…' : 'Produto indisponível para edição.')}{' '}
        <button onClick={close}>Voltar aos produtos</button>
      </div>
    );
  return <ProductEditor key={sku} data={info} initial={sku} close={close} refresh={() => router.refresh()} />;
}
export default function Page() {
  return (
    <DashboardLayout contentClassName="ops-shell text-foreground">
      <Suspense>
        <Edit />
      </Suspense>
    </DashboardLayout>
  );
}
