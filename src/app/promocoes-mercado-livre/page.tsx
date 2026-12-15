import { Suspense } from 'react';
import PromotionsClient from './PromotionsClient';

export default function MercadoLivrePromotionsPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Carregando promoções…</p>}>
      <PromotionsClient />
    </Suspense>
  );
}
